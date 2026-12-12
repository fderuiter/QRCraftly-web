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
    fn penalty_with_mask(&self, mask: u8) -> u32 {
        self.score(1u8 << mask)
    }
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
        None => {
            let mut best = 0u8;
            let mut lowest = u32::MAX;
            for candidate in 0..8u8 {
                m.format(ecc, candidate);
                let penalty = m.penalty_with_mask(candidate);
                if penalty < lowest {
                    lowest = penalty;
                    best = candidate;
                }
            }
            best
        }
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
            }
        }
    }
}
