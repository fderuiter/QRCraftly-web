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

use crate::gf2::{solve_gf2, xor_slice, GF2Equation};
use crate::soliton::{build_robust_soliton_cdf, get_neighbors_for_seq};
use alloc::collections::VecDeque;
use alloc::vec::Vec;
use qrcraftly_core::crc32;

const MAX_ELIMINATION_UNKNOWNS: usize = 4096;
/// Maximum source blocks accepted by the LT fountain decoder (matching `LARGE_BLOCK_COUNT` / `MAX_BCUR_FRAGMENTS`).
pub const MAX_SOURCE_BLOCKS: usize = 1 << 16;
/// Maximum unresolved multi-degree equations retained while peeling stalls (matching `MAX_PENDING_PARTS`).
pub const MAX_PENDING_EQUATIONS: usize = 4096;
/// Hard ceiling on distinct sequence numbers tracked for deduplication (`2 * MAX_SOURCE_BLOCKS`).
pub const MAX_RECEIVED_SEQ_NUMBERS: usize = 1 << 17;

/// Computes the sequence-tracking cap for a session of `k` source blocks (`2 * k`, clamped to `[4096, 131_072]`).
pub fn max_received_seq_numbers(k: usize) -> usize {
    k.saturating_mul(2)
        .clamp(MAX_PENDING_EQUATIONS, MAX_RECEIVED_SEQ_NUMBERS)
}

const MAX_SEQ_BITSET_BITS: usize = 1 << 18;

/// Compact sequence-number deduplication set backed by a bitset for in-range
/// sequence numbers and a sorted overflow vector for out-of-range values.
pub struct ReceivedSeqSet {
    bit_limit: usize,
    bits: Vec<u64>,
    overflow: Vec<usize>,
    count: usize,
}

impl ReceivedSeqSet {
    pub fn new(k: usize) -> Self {
        let bit_limit = k
            .saturating_add(max_received_seq_numbers(k))
            .min(MAX_SEQ_BITSET_BITS);
        Self {
            bit_limit,
            bits: Vec::new(),
            overflow: Vec::new(),
            count: 0,
        }
    }

    pub fn contains(&self, seq: usize) -> bool {
        if seq < self.bit_limit {
            let word = seq / 64;
            self.bits
                .get(word)
                .is_some_and(|&w| (w & (1u64 << (seq % 64))) != 0)
        } else {
            self.overflow.binary_search(&seq).is_ok()
        }
    }

    pub fn insert(&mut self, seq: usize) -> bool {
        if seq < self.bit_limit {
            let word = seq / 64;
            if word >= self.bits.len() {
                self.bits.resize(word + 1, 0);
            }
            let mask = 1u64 << (seq % 64);
            if (self.bits[word] & mask) == 0 {
                self.bits[word] |= mask;
                self.count += 1;
                return true;
            }
            false
        } else {
            match self.overflow.binary_search(&seq) {
                Ok(_) => false,
                Err(pos) => {
                    self.overflow.insert(pos, seq);
                    self.count += 1;
                    true
                }
            }
        }
    }

    pub fn len(&self) -> usize {
        self.count
    }

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }

    pub fn clear(&mut self) {
        self.bits.clear();
        self.overflow.clear();
        self.count = 0;
    }
}

pub struct PendingEquation {
    pub neighbors: Vec<usize>,
    pub data: Vec<u8>,
    pub independent: bool,
}

pub struct FountainDecoder {
    pub k: usize,
    pub message_length: usize,
    pub checksum: u32,
    pub block_size: usize,

    pub cdf: Vec<f64>,
    pub solved_blocks: Vec<Option<Vec<u8>>>,
    pub solved_count: usize,
    pub pending: Vec<Option<PendingEquation>>,
    pub pending_count: usize,
    pub independent_count: usize,
    pub block_to_equations: Vec<Vec<usize>>,
    pub received_seq_numbers: ReceivedSeqSet,
    pub droplets: usize,
    pub equations_since_elimination: usize,
    pub elimination_runs: usize,
}

impl FountainDecoder {
    pub fn try_new(
        k: usize,
        message_length: usize,
        checksum: u32,
        block_size: usize,
    ) -> Option<Self> {
        if k == 0 || k > MAX_SOURCE_BLOCKS || block_size == 0 {
            return None;
        }
        let cdf = build_robust_soliton_cdf(k, 0.1, 0.05);
        Some(Self {
            k,
            message_length,
            checksum,
            block_size,
            cdf,
            solved_blocks: alloc::vec![None; k],
            solved_count: 0,
            pending: Vec::new(),
            pending_count: 0,
            independent_count: 0,
            block_to_equations: alloc::vec![Vec::new(); k],
            received_seq_numbers: ReceivedSeqSet::new(k),
            droplets: 0,
            equations_since_elimination: 0,
            elimination_runs: 0,
        })
    }

    pub fn new(k: usize, message_length: usize, checksum: u32, block_size: usize) -> Self {
        Self::try_new(k, message_length, checksum, block_size)
            .expect("FountainDecoder parameters out of bounds")
    }

    pub fn is_complete(&self) -> bool {
        self.solved_count >= self.k
    }

    pub fn progress(&self) -> u32 {
        (self.solved_count * 100).checked_div(self.k).unwrap_or(0) as u32
    }

    pub fn rank(&self) -> usize {
        (self.solved_count + self.independent_count).min(self.k)
    }

    fn add_pending_equation(&mut self, neighbors: Vec<usize>, data: Vec<u8>, independent: bool) {
        if self.pending_count >= MAX_PENDING_EQUATIONS {
            return;
        }
        let id = self.pending.len();
        for &idx in &neighbors {
            self.block_to_equations[idx].push(id);
        }
        self.pending.push(Some(PendingEquation {
            neighbors,
            data,
            independent,
        }));
        self.pending_count += 1;
        if independent {
            self.independent_count += 1;
        }
    }

    fn remove_pending_equation(&mut self, id: usize) -> Option<PendingEquation> {
        let eq = self.pending[id].take()?;
        self.pending_count -= 1;
        if eq.independent {
            self.independent_count -= 1;
        }
        Some(eq)
    }

    pub fn ingest_droplet(&mut self, seq: usize, data: &[u8]) -> bool {
        if self.is_complete() || self.received_seq_numbers.contains(seq) {
            return false;
        }
        if self.received_seq_numbers.len() < max_received_seq_numbers(self.k) {
            self.received_seq_numbers.insert(seq);
        }
        self.droplets += 1;

        let (_deg, indices) = get_neighbors_for_seq(seq, self.k, Some(&self.cdf));
        self.ingest_equation(&indices, data)
    }

    pub fn ingest_equation(&mut self, indices: &[usize], data: &[u8]) -> bool {
        if self.is_complete() {
            return false;
        }

        let mut payload = alloc::vec![0u8; self.block_size];
        let copy_len = data.len().min(self.block_size);
        payload[..copy_len].copy_from_slice(&data[..copy_len]);

        let mut remaining: Vec<usize> = Vec::with_capacity(indices.len());
        for &idx in indices {
            if idx >= self.k {
                return false;
            }
            if let Some(ref solved) = self.solved_blocks[idx] {
                xor_slice(&mut payload, solved);
            } else if remaining.last().is_none_or(|&last| last < idx) {
                remaining.push(idx);
            } else {
                match remaining.binary_search(&idx) {
                    Ok(pos) => {
                        remaining.remove(pos);
                    }
                    Err(pos) => {
                        remaining.insert(pos, idx);
                    }
                }
            }
        }

        if remaining.is_empty() {
            return false;
        }

        let before = self.solved_count;
        if remaining.len() == 1 {
            let first = remaining[0];
            let mut queue = VecDeque::with_capacity(1);
            queue.push_back((first, payload));
            self.ripple(queue);
        } else if self.pending_count < MAX_PENDING_EQUATIONS {
            self.add_pending_equation(remaining, payload, false);
            self.equations_since_elimination += 1;
        }

        if !self.is_complete() {
            self.maybe_eliminate();
        }

        self.solved_count > before
    }

    fn ripple(&mut self, mut queue: VecDeque<(usize, Vec<u8>)>) {
        while let Some((index, block_data)) = queue.pop_front() {
            if self.solved_blocks[index].is_some() {
                continue;
            }

            let eq_ids = core::mem::take(&mut self.block_to_equations[index]);
            for id in eq_ids {
                let Some(eq) = self.pending[id].as_mut() else {
                    continue;
                };
                xor_slice(&mut eq.data, &block_data);
                if let Ok(pos) = eq.neighbors.binary_search(&index) {
                    eq.neighbors.remove(pos);
                }
                let deg = eq.neighbors.len();
                if deg <= 1 {
                    if let Some(eq) = self.remove_pending_equation(id) {
                        if deg == 1 {
                            queue.push_back((eq.neighbors[0], eq.data));
                        }
                    }
                }
            }

            self.solved_blocks[index] = Some(block_data);
            self.solved_count += 1;
        }
    }

    fn maybe_eliminate(&mut self) {
        let unknown_count = self.k - self.solved_count;
        if unknown_count > MAX_ELIMINATION_UNKNOWNS || self.pending_count < unknown_count {
            return;
        }

        let threshold = 1.max(unknown_count.div_ceil(16));
        if self.equations_since_elimination < threshold {
            return;
        }

        self.equations_since_elimination = 0;
        self.elimination_runs += 1;

        let mut unknowns = Vec::with_capacity(unknown_count);
        for i in 0..self.k {
            if self.solved_blocks[i].is_none() {
                unknowns.push(i);
            }
        }

        let pending_eqs = core::mem::take(&mut self.pending);
        self.pending_count = 0;
        self.independent_count = 0;
        for list in &mut self.block_to_equations {
            list.clear();
        }

        let gf2_equations: Vec<GF2Equation> = pending_eqs
            .into_iter()
            .flatten()
            .map(|eq| GF2Equation {
                columns: eq.neighbors,
                data: eq.data,
            })
            .collect();

        let sol = solve_gf2(gf2_equations, &unknowns, self.block_size);

        for eq in sol.residual {
            self.add_pending_equation(eq.columns, eq.data, true);
        }

        let mut queue = VecDeque::with_capacity(sol.solved.len());
        for (idx, data) in sol.solved {
            queue.push_back((idx, data));
        }

        self.ripple(queue);
    }

    pub fn finalize(&self) -> Option<Vec<u8>> {
        if !self.is_complete() {
            return None;
        }

        let mut full = alloc::vec![0u8; self.k * self.block_size];
        for i in 0..self.k {
            let block = self.solved_blocks[i].as_ref()?;
            full[i * self.block_size..(i + 1) * self.block_size].copy_from_slice(block);
        }

        if self.message_length > full.len() {
            return None;
        }

        full.truncate(self.message_length);
        if crc32::checksum(&full) != self.checksum {
            return None;
        }

        Some(full)
    }

    pub fn reset(&mut self) {
        self.solved_blocks.fill(None);
        self.solved_count = 0;
        self.pending.clear();
        self.pending_count = 0;
        self.independent_count = 0;
        for list in &mut self.block_to_equations {
            list.clear();
        }
        self.received_seq_numbers.clear();
        self.droplets = 0;
        self.equations_since_elimination = 0;
        self.elimination_runs = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn try_new_enforces_block_and_symbol_bounds() {
        assert!(FountainDecoder::try_new(0, 8, 0, 8).is_none());
        assert!(FountainDecoder::try_new(MAX_SOURCE_BLOCKS + 1, 8, 0, 8).is_none());
        assert!(FountainDecoder::try_new(4, 32, 0, 0).is_none());
        assert!(FountainDecoder::try_new(1, 8, 0, 8).is_some());
        assert!(FountainDecoder::try_new(MAX_SOURCE_BLOCKS, 8, 0, 8).is_some());
    }

    #[test]
    fn pending_equations_capped_at_max_while_degree_one_still_ripples() {
        let k = MAX_PENDING_EQUATIONS + 1;
        let block_size = 8;
        let mut decoder = FountainDecoder::new(k, k * block_size, 0, block_size);
        let payload = [0x5au8; 8];

        for i in 0..5000 {
            let a = i % (k - 1);
            let b = (a + 1 + (i / (k - 1))) % k;
            if a != b {
                decoder.ingest_equation(&[a, b], &payload);
            }
        }
        assert_eq!(decoder.pending_count, MAX_PENDING_EQUATIONS);
        assert_eq!(decoder.solved_count, 0);

        // Degree-1 droplet still resolves and ripples into stored pending equations.
        let resolved = decoder.ingest_equation(&[0], &payload);
        assert!(resolved);
        assert!(decoder.solved_count >= 2);
        assert!(decoder.pending_count < MAX_PENDING_EQUATIONS);
    }

    #[test]
    fn received_seq_numbers_capped_for_unbounded_stream() {
        let k = 4;
        let block_size = 8;
        let mut decoder = FountainDecoder::new(k, k * block_size, 0, block_size);
        let cap = max_received_seq_numbers(k);
        let payload = [0u8; 8];

        // Feed > cap unique repair droplets while keeping block 0 unsolved via a custom stream
        // (start at seq = k + 1; even if solved, we test directly against a high-k decoder so it doesn't complete).
        let k_large = 5000;
        let mut large_decoder = FountainDecoder::new(k_large, k_large * block_size, 0, block_size);
        let large_cap = max_received_seq_numbers(k_large);
        assert_eq!(large_cap, 2 * k_large);
        for seq in (k_large + 1)..=(k_large + large_cap + 500) {
            large_decoder.ingest_droplet(seq, &payload);
            if large_decoder.is_complete() {
                break;
            }
        }
        assert!(large_decoder.received_seq_numbers.len() <= large_cap);

        // Also check the small-k floor is MAX_PENDING_EQUATIONS (4096)
        assert_eq!(cap, MAX_PENDING_EQUATIONS);
        // Verify decoder stays valid when ingesting a droplet
        decoder.ingest_droplet(1, &payload);
        assert_eq!(decoder.solved_count, 1);
    }

    #[test]
    fn received_seq_set_handles_in_range_and_overflow_sequences() {
        let mut set = ReceivedSeqSet::new(16);
        assert!(set.is_empty());
        assert!(set.insert(1));
        assert!(!set.insert(1));
        assert!(set.contains(1));
        assert!(set.insert(1_000_000));
        assert!(!set.insert(1_000_000));
        assert!(set.contains(1_000_000));
        assert!(set.insert(500_000));
        assert!(set.contains(500_000));
        assert!(!set.contains(750_000));
        assert_eq!(set.len(), 3);
        set.clear();
        assert!(set.is_empty());
        assert!(!set.contains(1));
        assert!(!set.contains(1_000_000));
    }

    #[test]
    fn finalize_truncates_in_place_and_validates_checksum() {
        let k = 3;
        let block_size = 8;
        let message = b"hello truncated payload"; // 23 bytes < 24 (k * block_size)
        let checksum = crc32::checksum(message);
        let mut decoder = FountainDecoder::new(k, message.len(), checksum, block_size);

        for i in 0..k {
            let start = i * block_size;
            let end = (start + block_size).min(message.len());
            let mut block = alloc::vec![0u8; block_size];
            block[..end - start].copy_from_slice(&message[start..end]);
            decoder.ingest_droplet(i + 1, &block);
        }

        assert!(decoder.is_complete());
        assert_eq!(decoder.finalize().as_deref(), Some(message.as_slice()));

        // Mismatched checksum must return None.
        let mut bad_crc = FountainDecoder::new(k, message.len(), checksum ^ 1, block_size);
        for i in 0..k {
            let start = i * block_size;
            let end = (start + block_size).min(message.len());
            let mut block = alloc::vec![0u8; block_size];
            block[..end - start].copy_from_slice(&message[start..end]);
            bad_crc.ingest_droplet(i + 1, &block);
        }
        assert!(bad_crc.finalize().is_none());

        // message_length exceeding k * block_size must return None.
        let mut oversized = FountainDecoder::new(k, k * block_size + 1, checksum, block_size);
        for i in 0..k {
            oversized.ingest_droplet(i + 1, &[0u8; 8]);
        }
        assert!(oversized.finalize().is_none());
    }
}
