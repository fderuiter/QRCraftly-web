/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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

//! Codewords and the module matrix: padding, Reed-Solomon blocks and their
//! interleaving, function patterns, data placement, masking and the format and
//! version information.
//!
//! Layout and mask scoring follow the `qrcode` package the encoder replaced, so
//! the same segments and mask give the same matrix bit for bit, and the same
//! automatic mask choice.

use crate::segment::{BitBuffer, Segment, StructuredAppend};
use crate::tables::{
    alignment_coords, data_codewords, ec_blocks, ec_codewords, symbol_size, total_codewords, Ecc,
    MAX_SIZE,
};
pub use crate::tables::{format_bits, version_bits};
use alloc::vec;
use alloc::vec::Vec;
use qrcraftly_core::reed_solomon;

/// Data codewords followed by error correction codewords, interleaved by block.
pub fn codewords(
    header: Option<&StructuredAppend>,
    segments: &[Segment<'_>],
    version: u8,
    ecc: Ecc,
) -> Vec<u8> {
    let data_len = data_codewords(version, ecc);
    let capacity_bits = data_len * 8;
    let mut bits = BitBuffer::with_capacity(data_len);
    if let Some(header) = header {
        header.write(&mut bits);
    }
    for segment in segments {
        segment.write(version, &mut bits);
    }
    // Terminator, then zero bits to a byte boundary, then alternating pad bytes.
    if bits.len + 4 <= capacity_bits {
        bits.put(0, 4);
    }
    while !bits.len.is_multiple_of(8) {
        bits.put_bit(false);
    }
    let mut pad = 0xEC;
    while bits.bytes.len() < data_len {
        bits.bytes.push(pad);
        pad ^= 0xEC ^ 0x11;
    }
    let data = bits.bytes;

    let total = total_codewords(version);
    let blocks = ec_blocks(version, ecc);
    let ec_per_block = ec_codewords(version, ecc) / blocks;
    let long_blocks = total % blocks;
    let short_blocks = blocks - long_blocks;
    let short_data = data_len / blocks;

    let mut generator = [0u8; reed_solomon::MAX_DEGREE + 1];
    reed_solomon::generator(ec_per_block, &mut generator);
    let generator = &generator[..=ec_per_block];

    let mut ec = vec![0u8; blocks * ec_per_block];
    let mut starts = [0usize; 82];
    let mut offset = 0;
    for b in 0..blocks {
        let len = short_data + usize::from(b >= short_blocks);
        starts[b] = offset;
        reed_solomon::encode(
            &data[offset..offset + len],
            generator,
            &mut ec[b * ec_per_block..(b + 1) * ec_per_block],
        );
        offset += len;
    }
    starts[blocks] = offset;

    let mut out = Vec::with_capacity(total);
    for i in 0..=short_data {
        for b in 0..blocks {
            if starts[b] + i < starts[b + 1] {
                out.push(data[starts[b] + i]);
            }
        }
    }
    for i in 0..ec_per_block {
        for b in 0..blocks {
            out.push(ec[b * ec_per_block + i]);
        }
    }
    out
}

/// All 8 QR mask patterns are periodic with row period 12 and column period 6
/// (LCM of the individual row/column periods across masks 0..=7). Bit `m` of
/// `MASK_TABLE[row % 12][col % 6]` is 1 iff mask `m` flips `(row, col)`.
const fn build_mask_table() -> [[u8; 6]; 12] {
    let mut table = [[0u8; 6]; 12];
    let mut r = 0usize;
    while r < 12 {
        let mut c = 0usize;
        while c < 6 {
            let mut bits = 0u8;
            if (r + c).is_multiple_of(2) {
                bits |= 1 << 0;
            }
            if r.is_multiple_of(2) {
                bits |= 1 << 1;
            }
            if c.is_multiple_of(3) {
                bits |= 1 << 2;
            }
            if (r + c).is_multiple_of(3) {
                bits |= 1 << 3;
            }
            if (r / 2 + c / 3).is_multiple_of(2) {
                bits |= 1 << 4;
            }
            if (r * c) % 2 + (r * c) % 3 == 0 {
                bits |= 1 << 5;
            }
            if ((r * c) % 2 + (r * c) % 3).is_multiple_of(2) {
                bits |= 1 << 6;
            }
            if ((r * c) % 3 + (r + c) % 2).is_multiple_of(2) {
                bits |= 1 << 7;
            }
            table[r][c] = bits;
            c += 1;
        }
        r += 1;
    }
    table
}

const MASK_TABLE: [[u8; 6]; 12] = build_mask_table();

/// A square of modules (1 dark, 0 light) and which of them are function patterns.
pub struct Matrix {
    pub size: usize,
    pub modules: Vec<u8>,
    reserved: Vec<u8>,
}

impl Matrix {
    fn new(size: usize) -> Matrix {
        Matrix {
            size,
            modules: vec![0; size * size],
            reserved: vec![0; size * size],
        }
    }

    pub fn get(&self, row: usize, col: usize) -> u8 {
        self.modules[row * self.size + col]
    }

    fn set_function(&mut self, row: usize, col: usize, dark: bool) {
        let i = row * self.size + col;
        self.modules[i] = u8::from(dark);
        self.reserved[i] = 1;
    }

    fn finders(&mut self) {
        let size = self.size as isize;
        for (row, col) in [(0, 0), (size - 7, 0), (0, size - 7)] {
            for r in -1..=7isize {
                for c in -1..=7isize {
                    let (y, x) = (row + r, col + c);
                    if y < 0 || y >= size || x < 0 || x >= size {
                        continue;
                    }
                    let dark = ((0..=6).contains(&r) && (c == 0 || c == 6))
                        || ((0..=6).contains(&c) && (r == 0 || r == 6))
                        || ((2..=4).contains(&r) && (2..=4).contains(&c));
                    self.set_function(y as usize, x as usize, dark);
                }
            }
        }
    }

    fn timing(&mut self) {
        for i in 8..self.size - 8 {
            self.set_function(i, 6, i % 2 == 0);
            self.set_function(6, i, i % 2 == 0);
        }
    }

    fn alignments(&mut self, version: u8) {
        let mut coords = [0usize; 7];
        let n = alignment_coords(version, &mut coords);
        for i in 0..n {
            for j in 0..n {
                if (i == 0 && j == 0) || (i == 0 && j == n - 1) || (i == n - 1 && j == 0) {
                    continue;
                }
                let (row, col) = (coords[i], coords[j]);
                for r in -2..=2isize {
                    for c in -2..=2isize {
                        let dark = r.abs() == 2 || c.abs() == 2 || (r == 0 && c == 0);
                        self.set_function(
                            (row as isize + r) as usize,
                            (col as isize + c) as usize,
                            dark,
                        );
                    }
                }
            }
        }
    }

    fn format(&mut self, ecc: Ecc, mask: u8) {
        let size = self.size;
        let bits = format_bits(ecc, mask);
        for i in 0..15 {
            let dark = (bits >> i) & 1 == 1;
            match i {
                0..=5 => self.set_function(i, 8, dark),
                6..=7 => self.set_function(i + 1, 8, dark),
                _ => self.set_function(size - 15 + i, 8, dark),
            }
            match i {
                0..=7 => self.set_function(8, size - i - 1, dark),
                8 => self.set_function(8, 15 - i, dark),
                _ => self.set_function(8, 15 - i - 1, dark),
            }
        }
        // The dark module.
        self.set_function(size - 8, 8, true);
    }

    fn version_info(&mut self, version: u8) {
        let bits = version_bits(version);
        for i in 0..18 {
            let dark = (bits >> i) & 1 == 1;
            let (a, b) = (i / 3, i % 3 + self.size - 11);
            self.set_function(a, b, dark);
            self.set_function(b, a, dark);
        }
    }

    /// Places codewords in the two-column zigzag, skipping function modules.
    fn data(&mut self, data: &[u8]) {
        let size = self.size;
        let mut bit = 0usize;
        let total_bits = data.len() * 8;
        let mut col = size - 1;
        let mut upward = true;
        while col > 0 {
            if col == 6 {
                col -= 1;
            }
            for step in 0..size {
                let row = if upward { size - 1 - step } else { step };
                for c in 0..2 {
                    let x = col - c;
                    let i = row * size + x;
                    if self.reserved[i] == 1 {
                        continue;
                    }
                    let dark = bit < total_bits && (data[bit / 8] >> (7 - bit % 8)) & 1 == 1;
                    self.modules[i] = u8::from(dark);
                    bit += 1;
                }
            }
            upward = !upward;
            if col < 2 {
                break;
            }
            col -= 2;
        }
    }

    fn apply_mask(&mut self, mask: u8) {
        let size = self.size;
        let bit = 1u8 << mask;
        let mut r12 = 0usize;
        for row in 0..size {
            let mask_row = &MASK_TABLE[r12];
            let row_start = row * size;
            let row_modules = &mut self.modules[row_start..row_start + size];
            let row_reserved = &self.reserved[row_start..row_start + size];
            let mut c6 = 0usize;
            for col in 0..size {
                if row_reserved[col] == 0 && (mask_row[c6] & bit) != 0 {
                    row_modules[col] ^= 1;
                }
                c6 += 1;
                if c6 == 6 {
                    c6 = 0;
                }
            }
            r12 += 1;
            if r12 == 12 {
                r12 = 0;
            }
        }
    }

    /// Scores all four ISO/IEC 18004 penalty rules in a single sequential
    /// row-major pass. When `mask_bit` is non-zero (i.e. `1u8 << candidate`),
    /// unreserved modules are flipped on the fly using `MASK_TABLE`.
    fn score(&self, mask_bit: u8) -> u32 {
        let size = self.size;
        debug_assert!(size <= MAX_SIZE);

        let mut points = 0u32;
        let mut blocks = 0u32;
        let mut finders = 0u32;
        let mut dark = 0usize;

        let mut col_last = [2u8; MAX_SIZE];
        let mut col_run = [0u8; MAX_SIZE];
        let mut col_bits = [0u16; MAX_SIZE];

        let mut r12 = 0usize;
        for row in 0..size {
            let mask_row = &MASK_TABLE[r12];
            let row_start = row * size;
            let row_modules = &self.modules[row_start..row_start + size];
            let row_reserved = &self.reserved[row_start..row_start + size];

            let mut last_row = 2u8;
            let mut run_row = 0u8;
            let mut row_bits = 0u16;
            let mut prev_top_left = 0u8;
            let mut c6 = 0usize;

            for col in 0..size {
                let flip = u8::from(row_reserved[col] == 0 && (mask_row[c6] & mask_bit) != 0);
                let m = row_modules[col] ^ flip;
                c6 += 1;
                if c6 == 6 {
                    c6 = 0;
                }

                // Rule 4: count dark modules.
                dark += m as usize;

                // Rule 2: 2x2 blocks of one colour.
                let prev_top = col_last[col];
                if row > 0 && col > 0 && m == last_row && m == prev_top && m == prev_top_left {
                    blocks += 1;
                }
                prev_top_left = prev_top;

                // Rule 1 (row): runs of five or more same-colour modules.
                if m == last_row {
                    run_row += 1;
                } else {
                    if run_row >= 5 {
                        points += run_row as u32 - 2;
                    }
                    last_row = m;
                    run_row = 1;
                }

                // Rule 1 (column): runs of five or more same-colour modules.
                if m == prev_top {
                    col_run[col] += 1;
                } else {
                    if col_run[col] >= 5 {
                        points += col_run[col] as u32 - 2;
                    }
                    col_last[col] = m;
                    col_run[col] = 1;
                }

                // Rule 3: finder-like 1:1:3:1:1 patterns with four light modules on one side.
                row_bits = ((row_bits << 1) & 0x7FF) | m as u16;
                if col >= 10 && (row_bits == 0x5D0 || row_bits == 0x05D) {
                    finders += 1;
                }
                let cb = ((col_bits[col] << 1) & 0x7FF) | m as u16;
                col_bits[col] = cb;
                if row >= 10 && (cb == 0x5D0 || cb == 0x05D) {
                    finders += 1;
                }
            }

            if run_row >= 5 {
                points += run_row as u32 - 2;
            }

            r12 += 1;
            if r12 == 12 {
                r12 = 0;
            }
        }

        for &run in &col_run[..size] {
            if run >= 5 {
                points += run as u32 - 2;
            }
        }

        points += blocks * 3;
        points += finders * 40;

        let total = size * size;
        let step = (dark * 20).div_ceil(total);
        points += step.abs_diff(10) as u32 * 10;

        points
    }

    /// The four penalty rules, scored as the `qrcode` package scores them.
    pub fn penalty(&self) -> u32 {
        self.score(0)
    }

    /// Scores the matrix as if `mask` (0..=7) were applied to unreserved modules.
    #[cfg(test)]
    fn penalty_with_mask(&self, mask: u8) -> u32 {
        self.score(1u8 << mask)
    }

    /// Scores all eight ISO/IEC 18004 mask patterns (`0..=7`) simultaneously in a
    /// single row-major bit-sliced pass.
    ///
    /// Bit `k` of each cell's `u8` lane vector holds the module value (0 or 1)
    /// under mask `k`, including the per-mask format-information bits for `ecc`.
    fn score_all_masks(&self, ecc: Ecc) -> [u32; 8] {
        let size = self.size;
        debug_assert!(size <= MAX_SIZE);

        // Precompute the 15 format-information bits across all 8 masks:
        // bit `k` of `fmt_lanes[i]` is bit `i` of `format_bits(ecc, k)`.
        let mut fmt_lanes = [0u8; 15];
        for mask in 0..8u8 {
            let bits = format_bits(ecc, mask);
            let lane = 1u8 << mask;
            for (i, slot) in fmt_lanes.iter_mut().enumerate() {
                if (bits >> i) & 1 != 0 {
                    *slot |= lane;
                }
            }
        }

        // 16-row ring buffer of 8-lane module values (indexed by `row & 15`).
        // Holds both the immediately preceding row (for Rule 1 col & Rule 2) and
        // the 11-row window for vertical Rule 3 without per-cell bit-shifting.
        let mut col_hist = [[0u8; MAX_SIZE]; 16];
        // 3-bit saturating bit-sliced column run counters (states 0..=5 for runs 1..=6+).
        let mut col_b0 = [0u8; MAX_SIZE];
        let mut col_b1 = [0u8; MAX_SIZE];
        let mut col_b2 = [0u8; MAX_SIZE];

        let mut dark = [0u32; 8];
        let mut pen1 = [0u32; 8];
        let mut pen3 = [0u32; 8];
        let mut finders = [0u32; 8];

        let mut r12 = 0usize;
        for row in 0..size {
            let cur_idx = row & 15;
            let prev_idx = row.wrapping_sub(1) & 15;

            // Project this row into 8-lane bit-sliced vectors.
            {
                let mask_row = &MASK_TABLE[r12];
                let row_start = row * size;
                let row_modules = &self.modules[row_start..row_start + size];
                let row_reserved = &self.reserved[row_start..row_start + size];
                let cur_row = &mut col_hist[cur_idx][..size];

                let mut c6 = 0usize;
                for col in 0..size {
                    let base = 0u8.wrapping_sub(row_modules[col]);
                    let unreserved = 0u8.wrapping_sub(row_reserved[col] ^ 1);
                    cur_row[col] = base ^ (mask_row[c6] & unreserved);
                    c6 += 1;
                    if c6 == 6 {
                        c6 = 0;
                    }
                }

                // Inject per-mask format-information bits at the exact coordinates
                // written by `Matrix::format` (leaving timing (6,8)/(8,6) and dark
                // module (size-8, 8) untouched).
                if row < 6 {
                    cur_row[8] = fmt_lanes[row];
                } else if row == 7 {
                    cur_row[8] = fmt_lanes[6];
                } else if row == 8 {
                    cur_row[8] = fmt_lanes[7];
                    cur_row[7] = fmt_lanes[8];
                    for (i, &lane) in fmt_lanes.iter().enumerate().take(8) {
                        cur_row[size - 1 - i] = lane;
                    }
                    for (i, &lane) in fmt_lanes.iter().enumerate().skip(9) {
                        cur_row[14 - i] = lane;
                    }
                } else if row >= size - 7 {
                    cur_row[8] = fmt_lanes[row - (size - 15)];
                }
            }

            let cur_row = &col_hist[cur_idx][..size];
            let prev_row = &col_hist[prev_idx][..size];
            let row_gt_0 = if row == 0 { 0u8 } else { 0xFFu8 };

            let mut last_row = 0u8;
            let mut prev_top_left = 0u8;
            let mut col_gt_0 = 0u8;
            // 3-bit saturating bit-sliced row run counter (states 0..=5 for runs 1..=6+).
            let (mut rb0, mut rb1, mut rb2) = (0u8, 0u8, 0u8);

            // Per-row 8-lane SWAR byte accumulators (each lane <= size <= 177 < 255).
            let mut acc_dark = 0u64;
            let mut acc_hit1_row = 0u64;
            let mut acc_hit1_col = 0u64;
            let mut acc_s3 = 0u64;
            let mut acc_c3 = 0u64;

            for col in 0..size {
                let v = cur_row[col];
                let prev_top = prev_row[col];

                // Rule 4: dark module count.
                acc_dark += scatter_u8_to_u64(v);

                let diff_row = v ^ last_row;
                let diff_col = v ^ prev_top;

                // Rule 2: 2x2 same-colour blocks (weight 3).
                let block = !(diff_row | diff_col | (v ^ prev_top_left)) & row_gt_0 & col_gt_0;
                prev_top_left = prev_top;
                last_row = v;

                // Rule 1 (row): incremental saturating 3-bit counter.
                let same_row = !diff_row & col_gt_0;
                let rb1_and_rb0 = rb1 & rb0;
                let not_rb2 = !rb2;
                let row_hit3 = same_row & not_rb2 & rb1_and_rb0;
                let row_hit1 = same_row & rb2;
                rb2 = same_row & (rb2 | rb1_and_rb0);
                rb1 = same_row & not_rb2 & (rb1 ^ rb0);
                rb0 = same_row & (rb2 | !rb0);

                // Rule 1 (column): incremental saturating 3-bit counter.
                let same_col = !diff_col & row_gt_0;
                let cb0 = col_b0[col];
                let cb1 = col_b1[col];
                let cb2 = col_b2[col];
                let cb1_and_cb0 = cb1 & cb0;
                let not_cb2 = !cb2;
                let col_hit3 = same_col & not_cb2 & cb1_and_cb0;
                let col_hit1 = same_col & cb2;
                let ncb2 = same_col & (cb2 | cb1_and_cb0);
                col_b2[col] = ncb2;
                col_b1[col] = same_col & not_cb2 & (cb1 ^ cb0);
                col_b0[col] = same_col & (ncb2 | !cb0);

                // Compress three weight-3 signals (row_hit3, col_hit3, block) via 1-bit full adder.
                let ab = row_hit3 ^ col_hit3;
                let s3 = ab ^ block;
                let c3 = (row_hit3 & col_hit3) | (block & ab);

                acc_s3 += scatter_u8_to_u64(s3);
                acc_c3 += scatter_u8_to_u64(c3);
                acc_hit1_row += scatter_u8_to_u64(row_hit1);
                acc_hit1_col += scatter_u8_to_u64(col_hit1);

                col_gt_0 = 0xFF;
            }

            // Rule 3 (row): 11-bit finder-like patterns 0x5D0 and 0x05D.
            let mut acc_finders_row = 0u64;
            for col in 10..size {
                let hit = finder_match(
                    cur_row[col - 10],
                    cur_row[col - 9],
                    cur_row[col - 8],
                    cur_row[col - 7],
                    cur_row[col - 6],
                    cur_row[col - 5],
                    cur_row[col - 4],
                    cur_row[col - 3],
                    cur_row[col - 2],
                    cur_row[col - 1],
                    cur_row[col],
                );
                if hit != 0 {
                    acc_finders_row += scatter_u8_to_u64(hit);
                }
            }

            // Rule 3 (column): 11-bit finder-like patterns 0x5D0 and 0x05D.
            let mut acc_finders_col = 0u64;
            if row >= 10 {
                let h0 = &col_hist[(row - 10) & 15][..size];
                let h1 = &col_hist[(row - 9) & 15][..size];
                let h2 = &col_hist[(row - 8) & 15][..size];
                let h3 = &col_hist[(row - 7) & 15][..size];
                let h4 = &col_hist[(row - 6) & 15][..size];
                let h5 = &col_hist[(row - 5) & 15][..size];
                let h6 = &col_hist[(row - 4) & 15][..size];
                let h7 = &col_hist[(row - 3) & 15][..size];
                let h8 = &col_hist[(row - 2) & 15][..size];
                let h9 = &col_hist[(row - 1) & 15][..size];
                for col in 0..size {
                    let hit = finder_match(
                        h0[col],
                        h1[col],
                        h2[col],
                        h3[col],
                        h4[col],
                        h5[col],
                        h6[col],
                        h7[col],
                        h8[col],
                        h9[col],
                        cur_row[col],
                    );
                    if hit != 0 {
                        acc_finders_col += scatter_u8_to_u64(hit);
                    }
                }
            }

            // Flush per-row SWAR byte accumulators into per-lane u32 totals.
            for k in 0..8 {
                let shift = k * 8;
                dark[k] += ((acc_dark >> shift) & 0xFF) as u32;
                pen1[k] += ((acc_hit1_row >> shift) & 0xFF) as u32
                    + ((acc_hit1_col >> shift) & 0xFF) as u32;
                pen3[k] +=
                    ((acc_s3 >> shift) & 0xFF) as u32 + 2 * (((acc_c3 >> shift) & 0xFF) as u32);
                finders[k] += ((acc_finders_row >> shift) & 0xFF) as u32
                    + ((acc_finders_col >> shift) & 0xFF) as u32;
            }

            r12 += 1;
            if r12 == 12 {
                r12 = 0;
            }
        }

        let total = size * size;
        let mut scores = [0u32; 8];
        for k in 0..8 {
            let step = (dark[k] as usize * 20).div_ceil(total);
            let rule4 = step.abs_diff(10) as u32 * 10;
            scores[k] = pen1[k] + pen3[k] * 3 + finders[k] * 40 + rule4;
        }
        scores
    }
}

/// Expands bit `k` of `v` into bit 0 of byte `k` in a `u64` SWAR word (0x00 or 0x01 per lane).
#[inline(always)]
fn scatter_u8_to_u64(v: u8) -> u64 {
    let x = (v as u64).wrapping_mul(0x0101_0101_0101_0101) & 0x8040_2010_0804_0201;
    ((x.wrapping_add(0x7F7F_7F7F_7F7F_7F7F)) >> 7) & 0x0101_0101_0101_0101
}

/// Evaluates ISO/IEC 18004 Rule 3 patterns `0x5D0` (`10111010000`) and `0x05D` (`00001011101`)
/// across all 8 bit-sliced lanes simultaneously.
#[inline(always)]
#[allow(clippy::too_many_arguments)]
fn finder_match(
    b0: u8,
    b1: u8,
    b2: u8,
    b3: u8,
    b4: u8,
    b5: u8,
    b6: u8,
    b7: u8,
    b8: u8,
    b9: u8,
    b10: u8,
) -> u8 {
    let mid = b4 & !b5 & b6;
    let p_5d0 = mid & b0 & b2 & b3 & !(b1 | b7 | b8 | b9 | b10);
    let p_05d = mid & b7 & b8 & b10 & !(b0 | b1 | b2 | b3 | b9);
    p_5d0 | p_05d
}

/// Selects the lowest-index mask (`0..=7`) with the minimum total penalty.
fn select_best_mask(scores: [u32; 8]) -> u8 {
    let mut best = 0u8;
    let mut lowest = u32::MAX;
    for (candidate, &penalty) in scores.iter().enumerate() {
        if penalty < lowest {
            lowest = penalty;
            best = candidate as u8;
        }
    }
    best
}

/// Builds the symbol. `mask` picks a mask (0 to 7); `None` scores all eight
/// and keeps the first with the lowest penalty. Returns the matrix and the mask.
pub fn build(version: u8, ecc: Ecc, mask: Option<u8>, codewords: &[u8]) -> (Matrix, u8) {
    let mut m = Matrix::new(symbol_size(version));
    m.finders();
    m.timing();
    m.alignments(version);
    // Reserve the format areas before placing data; the bits are rewritten below.
    m.format(ecc, 0);
    if version >= 7 {
        m.version_info(version);
    }
    m.data(codewords);

    let mask = match mask {
        Some(mask) => mask,
        None => select_best_mask(m.score_all_masks(ecc)),
    };
    m.apply_mask(mask);
    m.format(ecc, mask);
    (m, mask)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::segment::Mode;

    #[test]
    fn specification_example_codewords() {
        // ISO/IEC 18004 Annex I: "01234567" as 1-M.
        let seg = Segment::new(Mode::Numeric, b"01234567", 0).unwrap();
        let words = codewords(None, &[seg], 1, Ecc::M);
        assert_eq!(
            words,
            [
                0x10, 0x20, 0x0C, 0x56, 0x61, 0x80, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11,
                0xEC, 0x11, 0xA5, 0x24, 0xD4, 0xC1, 0xED, 0x36, 0xC7, 0x87, 0x2C, 0x55
            ]
        );
    }

    #[test]
    fn interleaves_blocks_of_two_lengths() {
        // 5-Q has two blocks of 15 and two of 16 data codewords.
        let data: Vec<u8> = (0..62u8).collect();
        let seg = Segment::new(Mode::Byte, &data, 0).unwrap();
        let words = codewords(None, &[seg], 5, Ecc::Q);
        assert_eq!(words.len(), total_codewords(5));
        // The first column holds the first codeword of each block.
        let mut bits = BitBuffer::with_capacity(62);
        seg.write(5, &mut bits);
        assert_eq!(words[0], bits.bytes[0]);
        assert_eq!(words[1], bits.bytes[15]);
        assert_eq!(words[2], bits.bytes[30]);
        assert_eq!(words[3], bits.bytes[46]);
    }

    #[test]
    fn every_module_is_placed_exactly_once() {
        for version in [1u8, 2, 6, 7, 14, 40] {
            let words: Vec<u8> = alloc::vec![0xFF; total_codewords(version)];
            let (m, _) = build(version, Ecc::L, Some(0), &words);
            let data_modules = m.reserved.iter().filter(|&&r| r == 0).count();
            assert_eq!(data_modules / 8, total_codewords(version), "v{version}");
            assert!(data_modules - total_codewords(version) * 8 < 8);
        }
    }

    /// Reference 4-sweep penalty scorer (ISO/IEC 18004) for parity testing.
    fn reference_penalty(m: &Matrix) -> u32 {
        let size = m.size;
        let mut points = 0u32;

        // Rule 1
        for a in 0..size {
            let (mut run_row, mut run_col) = (0u32, 0u32);
            let (mut last_row, mut last_col) = (2u8, 2u8);
            for b in 0..size {
                let v = m.get(a, b);
                if v == last_row {
                    run_row += 1;
                } else {
                    if run_row >= 5 {
                        points += 3 + run_row - 5;
                    }
                    last_row = v;
                    run_row = 1;
                }
                let v = m.get(b, a);
                if v == last_col {
                    run_col += 1;
                } else {
                    if run_col >= 5 {
                        points += 3 + run_col - 5;
                    }
                    last_col = v;
                    run_col = 1;
                }
            }
            if run_row >= 5 {
                points += 3 + run_row - 5;
            }
            if run_col >= 5 {
                points += 3 + run_col - 5;
            }
        }

        // Rule 2
        let mut blocks = 0u32;
        for row in 0..size - 1 {
            for col in 0..size - 1 {
                let sum = m.get(row, col)
                    + m.get(row, col + 1)
                    + m.get(row + 1, col)
                    + m.get(row + 1, col + 1);
                if sum == 0 || sum == 4 {
                    blocks += 1;
                }
            }
        }
        points += blocks * 3;

        // Rule 3
        let mut finders = 0u32;
        for a in 0..size {
            let (mut row_bits, mut col_bits) = (0u32, 0u32);
            for b in 0..size {
                row_bits = ((row_bits << 1) & 0x7FF) | m.get(a, b) as u32;
                col_bits = ((col_bits << 1) & 0x7FF) | m.get(b, a) as u32;
                if b >= 10 {
                    if row_bits == 0x5D0 || row_bits == 0x05D {
                        finders += 1;
                    }
                    if col_bits == 0x5D0 || col_bits == 0x05D {
                        finders += 1;
                    }
                }
            }
        }
        points += finders * 40;

        // Rule 4
        let total = m.modules.len();
        let dark: usize = m.modules.iter().map(|&v| v as usize).sum();
        let step = (dark * 20).div_ceil(total);
        points += step.abs_diff(10) as u32 * 10;

        points
    }

    fn reference_apply_mask(m: &mut Matrix, mask: u8) {
        let size = m.size;
        for row in 0..size {
            for col in 0..size {
                let i = row * size + col;
                if m.reserved[i] == 0 && crate::tables::mask_bit(mask, row, col) {
                    m.modules[i] ^= 1;
                }
            }
        }
    }

    #[test]
    fn mask_table_matches_core_mask_bit() {
        for mask in 0..8u8 {
            let bit = 1u8 << mask;
            for row in 0..MAX_SIZE {
                for col in 0..MAX_SIZE {
                    let from_table = (MASK_TABLE[row % 12][col % 6] & bit) != 0;
                    let from_core = crate::tables::mask_bit(mask, row, col);
                    assert_eq!(from_table, from_core, "mask {mask} ({row}, {col})");
                }
            }
        }
    }

    #[test]
    fn fused_penalty_and_mask_selection_match_reference() {
        let mut seed = 0x9E37_79B9u32;
        for version in [1u8, 7, 10, 27, 40] {
            let word_count = total_codewords(version);
            let words: Vec<u8> = (0..word_count)
                .map(|_| {
                    seed ^= seed << 13;
                    seed ^= seed >> 17;
                    seed ^= seed << 5;
                    (seed >> 16) as u8
                })
                .collect();

            for ecc in Ecc::ALL {
                let mut base = Matrix::new(symbol_size(version));
                base.finders();
                base.timing();
                base.alignments(version);
                base.format(ecc, 0);
                if version >= 7 {
                    base.version_info(version);
                }
                base.data(&words);

                let mut ref_best = 0u8;
                let mut ref_lowest = u32::MAX;

                for mask in 0..8u8 {
                    base.format(ecc, mask);
                    let fused_on_the_fly = base.penalty_with_mask(mask);

                    let mut ref_m = Matrix {
                        size: base.size,
                        modules: base.modules.clone(),
                        reserved: base.reserved.clone(),
                    };
                    reference_apply_mask(&mut ref_m, mask);
                    let ref_score = reference_penalty(&ref_m);
                    let fused_masked = ref_m.penalty();

                    assert_eq!(
                        fused_on_the_fly, ref_score,
                        "on-the-fly v{version} {ecc:?} mask {mask}"
                    );
                    assert_eq!(
                        fused_masked, ref_score,
                        "penalty() v{version} {ecc:?} mask {mask}"
                    );

                    // Also verify apply_mask matches reference_apply_mask bit for bit.
                    let mut fast_m = Matrix {
                        size: base.size,
                        modules: base.modules.clone(),
                        reserved: base.reserved.clone(),
                    };
                    fast_m.apply_mask(mask);
                    assert_eq!(
                        fast_m.modules, ref_m.modules,
                        "apply_mask v{version} {ecc:?} mask {mask}"
                    );

                    if ref_score < ref_lowest {
                        ref_lowest = ref_score;
                        ref_best = mask;
                    }
                }

                let (built, chosen) = build(version, ecc, None, &words);
                assert_eq!(chosen, ref_best, "auto mask v{version} {ecc:?}");
                assert_eq!(
                    built.penalty(),
                    ref_lowest,
                    "built penalty v{version} {ecc:?}"
                );

                // Verify all 8 per-mask scores from score_all_masks match reference_penalty.
                let bit_sliced = base.score_all_masks(ecc);
                for mask in 0..8u8 {
                    base.format(ecc, mask);
                    let expected = base.penalty_with_mask(mask);
                    assert_eq!(
                        bit_sliced[mask as usize], expected,
                        "score_all_masks v{version} {ecc:?} mask {mask}"
                    );
                }
            }
        }
    }

    #[test]
    fn score_all_masks_matches_reference_across_all_40_versions() {
        let mut seed = 0xD1B5_4A32u32;
        for version in 1..=40u8 {
            let word_count = total_codewords(version);
            let words: Vec<u8> = (0..word_count)
                .map(|_| {
                    seed ^= seed << 13;
                    seed ^= seed >> 17;
                    seed ^= seed << 5;
                    (seed >> 16) as u8
                })
                .collect();
            let ecc = Ecc::ALL[(version as usize) % Ecc::ALL.len()];

            let mut base = Matrix::new(symbol_size(version));
            base.finders();
            base.timing();
            base.alignments(version);
            base.format(ecc, 0);
            if version >= 7 {
                base.version_info(version);
            }
            base.data(&words);

            let scores = base.score_all_masks(ecc);
            let mut ref_best = 0u8;
            let mut ref_lowest = u32::MAX;
            for mask in 0..8u8 {
                base.format(ecc, mask);
                let mut ref_m = Matrix {
                    size: base.size,
                    modules: base.modules.clone(),
                    reserved: base.reserved.clone(),
                };
                reference_apply_mask(&mut ref_m, mask);
                let expected = reference_penalty(&ref_m);
                assert_eq!(
                    scores[mask as usize], expected,
                    "v{version} {ecc:?} mask {mask}"
                );
                if expected < ref_lowest {
                    ref_lowest = expected;
                    ref_best = mask;
                }
            }

            let (_, chosen) = build(version, ecc, None, &words);
            assert_eq!(chosen, ref_best, "auto mask v{version} {ecc:?}");
        }
    }

    #[test]
    fn format_info_lane_projection_matches_explicit_format_writes() {
        // An all-reserved matrix isolates format-information cells so every
        // score difference between masks comes solely from format_bits(ecc, mask).
        for version in [1u8, 7, 40] {
            let size = symbol_size(version);
            for ecc in Ecc::ALL {
                let mut m = Matrix::new(size);
                m.finders();
                m.timing();
                m.alignments(version);
                m.format(ecc, 0);
                if version >= 7 {
                    m.version_info(version);
                }
                // Mark every module as reserved so mask flipping does not alter data cells.
                m.reserved.fill(1);

                let scores = m.score_all_masks(ecc);
                let mut distinct = false;
                for mask in 0..8u8 {
                    m.format(ecc, mask);
                    let expected = reference_penalty(&m);
                    assert_eq!(
                        scores[mask as usize], expected,
                        "format-only v{version} {ecc:?} mask {mask}"
                    );
                    if scores[mask as usize] != scores[0] {
                        distinct = true;
                    }
                }
                assert!(
                    distinct,
                    "expected format bits to produce distinct scores across masks for v{version} {ecc:?}"
                );
            }
        }
    }

    #[test]
    fn mask_selection_breaks_ties_in_favor_of_lowest_mask_index() {
        assert_eq!(
            select_best_mask([500, 400, 400, 500, 400, 600, 700, 800]),
            1
        );
        assert_eq!(
            select_best_mask([300, 300, 300, 300, 300, 300, 300, 300]),
            0
        );
        assert_eq!(
            select_best_mask([900, 800, 700, 600, 500, 500, 500, 500]),
            4
        );
    }
}
