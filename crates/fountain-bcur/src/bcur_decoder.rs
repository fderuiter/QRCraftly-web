/*
    QRCraftly
    Copyright (C) 2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

use crate::bytewords::decode_bytewords_minimal;
use crate::cbor::{cbor_decode, CborValue};
use crate::gf2::xor_slice;
use crate::xoshiro::FragmentChooser;
use alloc::collections::VecDeque;
use alloc::string::String;
use alloc::vec::Vec;
use qrcraftly_core::crc32;

pub const MAX_BCUR_FRAGMENTS: usize = 1 << 16;
pub const MAX_RECEIVE_MESSAGE_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_PENDING_PARTS: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BcUrContentKind {
    File = 0,
    Text = 1,
    Cbor = 2,
}

#[derive(Debug, Clone)]
pub struct BcUrResult {
    pub ur_type: String,
    pub cbor: Vec<u8>,
    pub content_kind: BcUrContentKind,
}

#[derive(Debug, Clone)]
pub enum BcUrIngestStatus {
    Rejected,
    Progress { received: usize, total: usize },
    Complete(BcUrResult),
    Failed(String),
}

struct PendingEq {
    indexes: Vec<usize>,
    data: Vec<u8>,
}

pub struct BcUrDecoder {
    pub ur_type: String,
    pub seq_len: usize,
    pub message_len: usize,
    pub checksum: u32,
    pub fragment_length: usize,
    pub chooser: Option<FragmentChooser>,
    pub solved: Vec<Option<Vec<u8>>>,
    pub solved_count: usize,
    pending: Vec<Option<PendingEq>>,
    free_slots: Vec<usize>,
    pending_count: usize,
    fragment_to_equations: Vec<Vec<usize>>,
    ripple_queue: VecDeque<(usize, Vec<u8>)>,
    pub done: Option<BcUrResult>,
}

impl Default for BcUrDecoder {
    fn default() -> Self {
        Self::new()
    }
}

impl BcUrDecoder {
    pub fn new() -> Self {
        Self {
            ur_type: String::new(),
            seq_len: 0,
            message_len: 0,
            checksum: 0,
            fragment_length: 0,
            chooser: None,
            solved: Vec::new(),
            solved_count: 0,
            pending: Vec::new(),
            free_slots: Vec::new(),
            pending_count: 0,
            fragment_to_equations: Vec::new(),
            ripple_queue: VecDeque::new(),
            done: None,
        }
    }

    pub fn reset(&mut self) {
        self.ur_type.clear();
        self.seq_len = 0;
        self.message_len = 0;
        self.checksum = 0;
        self.fragment_length = 0;
        self.chooser = None;
        self.solved.clear();
        self.solved_count = 0;
        self.pending.clear();
        self.free_slots.clear();
        self.pending_count = 0;
        self.fragment_to_equations.clear();
        self.ripple_queue.clear();
        self.done = None;
    }

    pub fn progress(&self) -> f64 {
        if self.done.is_some() {
            1.0
        } else if self.seq_len == 0 {
            0.0
        } else {
            (self.solved_count as f64) / (self.seq_len as f64)
        }
    }

    pub fn ingest_str(&mut self, text: &str) -> BcUrIngestStatus {
        if let Some(ref res) = self.done {
            return BcUrIngestStatus::Complete(res.clone());
        }

        let parsed = match parse_ur(text) {
            Some(p) => p,
            None => return BcUrIngestStatus::Rejected,
        };

        if !self.ur_type.is_empty() && parsed.ur_type != self.ur_type {
            return BcUrIngestStatus::Rejected;
        }

        if parsed.seq.is_none() {
            let cbor = match decode_bytewords_minimal(parsed.body.as_bytes()) {
                Some(bytes) if !bytes.is_empty() => bytes,
                _ => return BcUrIngestStatus::Rejected,
            };
            if cbor.len() > MAX_RECEIVE_MESSAGE_BYTES {
                return BcUrIngestStatus::Rejected;
            }
            self.ur_type = parsed.ur_type;
            return self.finish(cbor, None);
        }

        let seq = parsed.seq.unwrap();
        let part = match decode_ur_part(&parsed.body) {
            Some(p) => p,
            None => return BcUrIngestStatus::Rejected,
        };

        if part.seq_num != seq.seq_num || part.seq_len != seq.seq_len {
            return BcUrIngestStatus::Rejected;
        }

        if self.chooser.is_none()
            && (part.seq_len > MAX_BCUR_FRAGMENTS || part.message_len > MAX_RECEIVE_MESSAGE_BYTES)
        {
            return BcUrIngestStatus::Failed(String::from("too-large"));
        }

        if !self.accepts(&part) {
            return BcUrIngestStatus::Rejected;
        }

        if self.chooser.is_none() {
            self.begin(&parsed.ur_type, &part);
        }

        let chooser = self.chooser.as_ref().unwrap();
        let indexes = chooser.indexes_for(part.seq_num, part.checksum);
        self.absorb(indexes, part.data);

        if self.solved_count == self.seq_len {
            let mut message = alloc::vec![0u8; self.seq_len * self.fragment_length];
            for (idx, frag_opt) in self.solved.iter().enumerate() {
                if let Some(frag) = frag_opt {
                    let start = idx * self.fragment_length;
                    let end = (start + frag.len()).min(message.len());
                    message[start..end].copy_from_slice(&frag[..end - start]);
                }
            }
            message.truncate(self.message_len.min(message.len()));
            return self.finish(message, Some(self.checksum));
        }

        BcUrIngestStatus::Progress {
            received: self.solved_count,
            total: self.seq_len,
        }
    }

    fn accepts(&self, part: &BcUrPart) -> bool {
        if self.chooser.is_some() {
            part.seq_len == self.seq_len
                && part.message_len == self.message_len
                && part.checksum == self.checksum
                && part.data.len() == self.fragment_length
        } else {
            // The sender splits the message into seq_len equal fragments of
            // ceil(message_len / seq_len) bytes, so a first part fixes both numbers.
            part.seq_len == part.message_len.div_ceil(part.data.len())
                && part.data.len() == part.message_len.div_ceil(part.seq_len)
        }
    }

    fn begin(&mut self, ur_type: &str, part: &BcUrPart) {
        self.ur_type = String::from(ur_type);
        self.seq_len = part.seq_len;
        self.message_len = part.message_len;
        self.checksum = part.checksum;
        self.fragment_length = part.data.len();
        self.chooser = Some(FragmentChooser::new(part.seq_len));
        self.solved = alloc::vec![None; part.seq_len];
        self.solved_count = 0;
        self.pending.clear();
        self.free_slots.clear();
        self.pending_count = 0;
        self.fragment_to_equations = alloc::vec![Vec::new(); part.seq_len];
        self.ripple_queue.clear();
    }

    fn insert_pending_slot(&mut self, eq: PendingEq) -> usize {
        let slot_id = if let Some(id) = self.free_slots.pop() {
            id
        } else {
            let id = self.pending.len();
            self.pending.push(None);
            id
        };
        for &idx in &eq.indexes {
            self.fragment_to_equations[idx].push(slot_id);
        }
        self.pending[slot_id] = Some(eq);
        self.pending_count += 1;
        slot_id
    }

    fn remove_pending_slot(&mut self, slot_id: usize) -> Option<PendingEq> {
        let eq = self.pending[slot_id].take()?;
        self.pending_count -= 1;
        for &idx in &eq.indexes {
            let list = &mut self.fragment_to_equations[idx];
            if let Some(pos) = list.iter().position(|&id| id == slot_id) {
                list.swap_remove(pos);
            }
        }
        self.free_slots.push(slot_id);
        Some(eq)
    }

    fn shortest_posting_list(&self, indexes: &[usize]) -> &[usize] {
        let mut best: Option<&[usize]> = None;
        for &idx in indexes {
            let list = self.fragment_to_equations[idx].as_slice();
            if list.is_empty() {
                return list;
            }
            if best.is_none_or(|b| list.len() < b.len()) {
                best = Some(list);
            }
        }
        best.unwrap_or(&[])
    }

    fn sort_unique_indexes(&self, indexes: Vec<usize>) -> Vec<usize> {
        if indexes.len() <= 1 {
            return indexes;
        }
        if indexes.len() <= 64 {
            let mut sorted = Vec::with_capacity(indexes.len());
            for idx in indexes {
                if idx < self.seq_len {
                    if let Err(pos) = sorted.binary_search(&idx) {
                        sorted.insert(pos, idx);
                    }
                }
            }
            sorted
        } else {
            let mut bits = alloc::vec![0u64; self.seq_len.div_ceil(64)];
            let mut count = 0usize;
            for idx in indexes {
                if idx < self.seq_len {
                    let word = idx / 64;
                    let mask = 1u64 << (idx % 64);
                    if (bits[word] & mask) == 0 {
                        bits[word] |= mask;
                        count += 1;
                    }
                }
            }
            let mut sorted = Vec::with_capacity(count);
            for (w, &word_val) in bits.iter().enumerate() {
                let mut rem = word_val;
                while rem != 0 {
                    let bit = rem.trailing_zeros() as usize;
                    sorted.push(w * 64 + bit);
                    rem &= rem - 1;
                }
            }
            sorted
        }
    }

    fn absorb(&mut self, indexes: Vec<usize>, data: Vec<u8>) {
        let sorted_indexes = self.sort_unique_indexes(indexes);
        let mut queue = VecDeque::with_capacity(1);
        queue.push_back(PendingEq {
            indexes: sorted_indexes,
            data,
        });

        while let Some(part) = queue.pop_front() {
            let reduced = self.reduce(part);
            if reduced.indexes.is_empty() {
                continue;
            }
            if reduced.indexes.len() == 1 {
                let index = reduced.indexes[0];
                self.ripple_queue.push_back((index, reduced.data));
                self.process_ripple();
            } else if self.pending_count < MAX_PENDING_PARTS && !self.is_duplicate(&reduced) {
                let mut matched_slots = Vec::new();
                for &slot_id in self.shortest_posting_list(&reduced.indexes) {
                    if let Some(ref other) = self.pending[slot_id] {
                        if is_strict_subset(&reduced.indexes, &other.indexes) {
                            matched_slots.push(slot_id);
                        }
                    }
                }
                for slot_id in matched_slots {
                    if let Some(mut other) = self.remove_pending_slot(slot_id) {
                        xor_slice(&mut other.data, &reduced.data);
                        subtract_sorted_in_place(&mut other.indexes, &reduced.indexes);
                        queue.push_back(other);
                    }
                }
                self.insert_pending_slot(reduced);
            }
        }
        self.process_ripple();
    }

    fn is_duplicate(&self, eq: &PendingEq) -> bool {
        for &slot_id in self.shortest_posting_list(&eq.indexes) {
            if let Some(ref other) = self.pending[slot_id] {
                if other.indexes == eq.indexes {
                    return true;
                }
            }
        }
        false
    }

    fn reduce(&self, mut part: PendingEq) -> PendingEq {
        let mut write = 0;
        for read in 0..part.indexes.len() {
            let idx = part.indexes[read];
            if let Some(ref known) = self.solved[idx] {
                xor_slice(&mut part.data, known);
            } else {
                part.indexes[write] = idx;
                write += 1;
            }
        }
        part.indexes.truncate(write);

        if part.indexes.len() <= 2 || self.pending_count == 0 {
            return part;
        }

        // For larger degree equations, maintain a compact bitset of `part.indexes`
        // so subset checks fail in O(1) on the first non-member instead of scanning `part.indexes`.
        let mut part_bits = if part.indexes.len() > 16 {
            let mut bits = alloc::vec![0u64; self.seq_len.div_ceil(64)];
            for &idx in &part.indexes {
                bits[idx / 64] |= 1u64 << (idx % 64);
            }
            Some(bits)
        } else {
            None
        };

        let mut visited_words = alloc::vec![0u64; self.pending.len().div_ceil(64)];

        let mut changed = true;
        while changed && part.indexes.len() > 2 {
            changed = false;
            let part_len = part.indexes.len();
            let part_first = part.indexes[0];
            let part_last = part.indexes[part_len - 1];

            // Every pending equation has degree >= 2, so any strict subset of
            // `part.indexes` must appear in at least one posting list other than
            // the single longest one.
            let mut skip_pos = 0;
            let mut max_len = 0;
            let mut total_postings = 0usize;
            for (i, &idx) in part.indexes.iter().enumerate() {
                let len = self.fragment_to_equations[idx].len();
                total_postings += len;
                if len > max_len {
                    max_len = len;
                    skip_pos = i;
                }
            }
            total_postings -= max_len;

            let matches_subset = |other: &PendingEq| -> bool {
                let other_len = other.indexes.len();
                if other_len >= part_len {
                    return false;
                }
                if other.indexes[0] < part_first || other.indexes[other_len - 1] > part_last {
                    return false;
                }
                if let Some(ref bits) = part_bits {
                    other
                        .indexes
                        .iter()
                        .all(|&idx| (bits[idx / 64] & (1u64 << (idx % 64))) != 0)
                } else {
                    is_strict_subset(&other.indexes, &part.indexes)
                }
            };

            let mut found_slot: Option<usize> = None;
            if total_postings <= self.pending.len() {
                visited_words.fill(0);
                'outer: for (i, &idx) in part.indexes.iter().enumerate() {
                    if i == skip_pos {
                        continue;
                    }
                    for &slot_id in &self.fragment_to_equations[idx] {
                        let w = slot_id / 64;
                        let m = 1u64 << (slot_id % 64);
                        if (visited_words[w] & m) != 0 {
                            continue;
                        }
                        visited_words[w] |= m;
                        if let Some(ref other) = self.pending[slot_id] {
                            if matches_subset(other) {
                                found_slot = Some(slot_id);
                                break 'outer;
                            }
                        }
                    }
                }
            } else {
                for (slot_id, slot) in self.pending.iter().enumerate() {
                    if let Some(ref other) = slot {
                        if matches_subset(other) {
                            found_slot = Some(slot_id);
                            break;
                        }
                    }
                }
            }

            if let Some(slot_id) = found_slot {
                let other = self.pending[slot_id].as_ref().unwrap();
                xor_slice(&mut part.data, &other.data);
                if let Some(ref mut bits) = part_bits {
                    for &idx in &other.indexes {
                        bits[idx / 64] &= !(1u64 << (idx % 64));
                    }
                }
                subtract_sorted_in_place(&mut part.indexes, &other.indexes);
                changed = true;
            }
        }

        part
    }

    fn process_ripple(&mut self) {
        while let Some((index, data)) = self.ripple_queue.pop_front() {
            if self.solved[index].is_some() {
                continue;
            }
            self.solved[index] = Some(data);
            self.solved_count += 1;

            let eq_ids = core::mem::take(&mut self.fragment_to_equations[index]);
            for slot_id in eq_ids {
                let Some(eq) = self.pending[slot_id].as_mut() else {
                    continue;
                };
                let solved_data = self.solved[index].as_deref().unwrap();
                xor_slice(&mut eq.data, solved_data);
                if let Ok(pos) = eq.indexes.binary_search(&index) {
                    eq.indexes.remove(pos);
                }
                if eq.indexes.len() <= 1 {
                    if let Some(removed) = self.remove_pending_slot(slot_id) {
                        if removed.indexes.len() == 1 {
                            self.ripple_queue
                                .push_back((removed.indexes[0], removed.data));
                        }
                    }
                }
            }
        }
    }

    fn finish(&mut self, cbor: Vec<u8>, expected_checksum: Option<u32>) -> BcUrIngestStatus {
        if let Some(chk) = expected_checksum {
            if crc32::checksum(&cbor) != chk {
                self.reset();
                return BcUrIngestStatus::Failed(String::from("checksum mismatch"));
            }
        }

        let kind = classify(&self.ur_type, &cbor);
        let res = BcUrResult {
            ur_type: self.ur_type.clone(),
            cbor: cbor.clone(),
            content_kind: kind,
        };
        self.done = Some(res.clone());
        self.pending.clear();
        self.free_slots.clear();
        self.pending_count = 0;
        self.fragment_to_equations.clear();
        self.ripple_queue.clear();
        BcUrIngestStatus::Complete(res)
    }
}

fn is_strict_subset(sub: &[usize], sup: &[usize]) -> bool {
    if sub.len() >= sup.len() {
        return false;
    }
    let mut i = 0;
    let mut j = 0;
    while i < sub.len() && j < sup.len() {
        if sub[i] == sup[j] {
            i += 1;
            j += 1;
        } else if sub[i] > sup[j] {
            j += 1;
        } else {
            return false;
        }
    }
    i == sub.len()
}

fn subtract_sorted_in_place(target: &mut Vec<usize>, remove: &[usize]) {
    let mut write = 0;
    let mut i = 0;
    let mut j = 0;
    while i < target.len() && j < remove.len() {
        if target[i] < remove[j] {
            target[write] = target[i];
            write += 1;
            i += 1;
        } else if target[i] == remove[j] {
            i += 1;
            j += 1;
        } else {
            j += 1;
        }
    }
    while i < target.len() {
        target[write] = target[i];
        write += 1;
        i += 1;
    }
    target.truncate(write);
}

pub struct ParsedUr {
    pub ur_type: String,
    pub seq: Option<ParsedSeq>,
    pub body: String,
}

pub struct ParsedSeq {
    pub seq_num: usize,
    pub seq_len: usize,
}

pub fn parse_ur(text: &str) -> Option<ParsedUr> {
    let lower = text.trim().to_ascii_lowercase();
    if !lower.starts_with("ur:") {
        return None;
    }
    let rest = &lower[3..];
    let segments: Vec<&str> = rest.split('/').collect();
    if segments.len() < 2 || segments.len() > 3 {
        return None;
    }

    let ur_type = segments[0];
    let body = segments[segments.len() - 1];

    if !is_type_valid(ur_type) || !is_body_valid(body) {
        return None;
    }

    if segments.len() == 2 {
        Some(ParsedUr {
            ur_type: String::from(ur_type),
            seq: None,
            body: String::from(body),
        })
    } else {
        let seq_str = segments[1];
        let seq_parts: Vec<&str> = seq_str.split('-').collect();
        if seq_parts.len() != 2 {
            return None;
        }
        let seq_num: usize = seq_parts[0].parse().ok()?;
        let seq_len: usize = seq_parts[1].parse().ok()?;
        Some(ParsedUr {
            ur_type: String::from(ur_type),
            seq: Some(ParsedSeq { seq_num, seq_len }),
            body: String::from(body),
        })
    }
}

fn is_type_valid(type_str: &str) -> bool {
    !type_str.is_empty()
        && type_str
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn is_body_valid(body_str: &str) -> bool {
    !body_str.is_empty() && body_str.chars().all(|c| c.is_ascii_lowercase())
}

pub struct BcUrPart {
    pub seq_num: usize,
    pub seq_len: usize,
    pub message_len: usize,
    pub checksum: u32,
    pub data: Vec<u8>,
}

pub fn decode_ur_part(body: &str) -> Option<BcUrPart> {
    let bytes = decode_bytewords_minimal(body.as_bytes())?;
    let val = cbor_decode(&bytes)?;

    if let CborValue::Array(items) = val {
        if items.len() != 5 {
            return None;
        }
        // usize is 32 bits on wasm32: a value that does not fit is malformed, never truncated.
        let seq_num = uint::<u32>(&items[0])? as usize;
        let seq_len = uint::<usize>(&items[1])?;
        let message_len = uint::<usize>(&items[2])?;
        let checksum = uint::<u32>(&items[3])?;
        let data = match &items[4] {
            CborValue::Bytes(b) => b.clone(),
            _ => return None,
        };

        if data.is_empty() || seq_num < 1 || seq_len < 1 || message_len < 1 {
            return None;
        }

        Some(BcUrPart {
            seq_num,
            seq_len,
            message_len,
            checksum,
            data,
        })
    } else {
        None
    }
}

/// Reads a CBOR unsigned integer that fits `T`.
fn uint<T: TryFrom<u64>>(value: &CborValue) -> Option<T> {
    match value {
        CborValue::Uint(u) => T::try_from(*u).ok(),
        _ => None,
    }
}

fn classify(ur_type: &str, cbor: &[u8]) -> BcUrContentKind {
    if let Some(val) = cbor_decode(cbor) {
        if ur_type == "bytes" {
            if let CborValue::Bytes(_) = val {
                return BcUrContentKind::File;
            }
        }
        if let CborValue::Text(_) = val {
            return BcUrContentKind::Text;
        }
    }
    BcUrContentKind::Cbor
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sorted_slice_helpers() {
        assert!(is_strict_subset(&[1, 3], &[0, 1, 2, 3, 4]));
        assert!(!is_strict_subset(&[1, 3], &[1, 3]));
        assert!(!is_strict_subset(&[1, 5], &[0, 1, 2, 3, 4]));
        assert!(!is_strict_subset(&[0, 3], &[1, 2, 3]));

        let mut target = alloc::vec![0, 1, 2, 3, 4, 5];
        subtract_sorted_in_place(&mut target, &[1, 3, 5]);
        assert_eq!(target, alloc::vec![0, 2, 4]);
    }

    #[test]
    fn test_indexed_peeling_subset_superset_and_slot_reuse() {
        let mut decoder = BcUrDecoder::new();
        let part = BcUrPart {
            seq_num: 1,
            seq_len: 5,
            message_len: 20,
            checksum: 0,
            data: alloc::vec![0u8; 4],
        };
        decoder.begin("bytes", &part);

        let frags: [Vec<u8>; 5] = [
            alloc::vec![0x11, 0x22, 0x33, 0x44],
            alloc::vec![0x55, 0x66, 0x77, 0x88],
            alloc::vec![0x99, 0xaa, 0xbb, 0xcc],
            alloc::vec![0xdd, 0xee, 0xff, 0x01],
            alloc::vec![0x02, 0x03, 0x04, 0x05],
        ];
        let xor_frags = |idxs: &[usize]| -> Vec<u8> {
            let mut out = alloc::vec![0u8; 4];
            for &i in idxs {
                xor_slice(&mut out, &frags[i]);
            }
            out
        };

        // Insert a 3-fragment equation [0, 1, 2], then a duplicate, then a strict subset [1, 2]
        // which must peel [0, 1, 2] down to [0] and ripple!
        decoder.absorb(alloc::vec![2, 0, 1], xor_frags(&[0, 1, 2]));
        assert_eq!(decoder.pending_count, 1);
        decoder.absorb(alloc::vec![1, 2, 0], xor_frags(&[0, 1, 2]));
        assert_eq!(decoder.pending_count, 1);

        // Superset reduction: [1, 2] is a strict subset of pending [0, 1, 2] -> solves [0]
        decoder.absorb(alloc::vec![2, 1], xor_frags(&[1, 2]));
        assert_eq!(decoder.solved[0].as_deref(), Some(frags[0].as_slice()));
        assert_eq!(decoder.solved_count, 1);
        assert_eq!(decoder.pending_count, 1);

        // Subset reduction in reduce(): [1, 2, 3] reduced by pending [1, 2] -> solves [3]
        decoder.absorb(alloc::vec![3, 1, 2], xor_frags(&[1, 2, 3]));
        assert_eq!(decoder.solved[3].as_deref(), Some(frags[3].as_slice()));
        assert_eq!(decoder.solved_count, 2);

        // Ripple solves [1] and [2] when [1] arrives
        decoder.absorb(alloc::vec![1], frags[1].clone());
        assert_eq!(decoder.solved_count, 4);
        assert_eq!(decoder.pending_count, 0);
        assert!(decoder.fragment_to_equations.iter().all(|l| l.is_empty()));

        // Slot reuse: inserting a new pending equation reuses a freed slot
        let slots_before = decoder.pending.len();
        decoder.absorb(alloc::vec![4], frags[4].clone());
        assert_eq!(decoder.solved_count, 5);
        assert_eq!(decoder.pending.len(), slots_before);
        for (i, expected) in frags.iter().enumerate() {
            assert_eq!(decoder.solved[i].as_deref(), Some(expected.as_slice()));
        }
    }
}
