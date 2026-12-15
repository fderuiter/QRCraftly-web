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

//! Greyscale frames and their binarisation.
//!
//! The main binariser thresholds each 8 x 8 block against the average of the
//! block levels around it, so shadows, gradients and glare across a frame do
//! not swallow a code. Small frames, and the fallback pass, use one global
//! threshold taken from the valley of the brightness histogram.

use alloc::vec;
use alloc::vec::Vec;

/// One byte of brightness per pixel, row by row (0 black, 255 white).
pub struct Luma {
    pub width: usize,
    pub height: usize,
    pub data: Vec<u8>,
}

/// Borrowed view of greyscale pixels, row by row (0 black, 255 white).
#[derive(Clone, Copy)]
pub struct LumaView<'a> {
    pub width: usize,
    pub height: usize,
    pub data: &'a [u8],
}

impl<'a> LumaView<'a> {
    pub fn new(width: usize, height: usize, data: &'a [u8]) -> Self {
        LumaView {
            width,
            height,
            data,
        }
    }

    pub fn get(&self, x: usize, y: usize) -> u8 {
        self.data[y * self.width + x]
    }

    /// Half the width and height, each pixel the average of a 2 x 2 square.
    pub fn half(&self) -> Luma {
        let (w, h) = (self.width / 2, self.height / 2);
        let mut data = Vec::with_capacity(w * h);
        for y in 0..h {
            let a = &self.data[2 * y * self.width..];
            let b = &self.data[(2 * y + 1) * self.width..];
            for x in 0..w {
                let sum =
                    a[2 * x] as u32 + a[2 * x + 1] as u32 + b[2 * x] as u32 + b[2 * x + 1] as u32;
                data.push(((sum + 2) / 4) as u8);
            }
        }
        Luma {
            width: w,
            height: h,
            data,
        }
    }
}

impl Luma {
    /// Converts RGBA pixels with integer weights (BT.601), so every engine gets the same bytes.
    pub fn from_rgba(width: usize, height: usize, rgba: &[u8]) -> Luma {
        let data = rgba
            .chunks_exact(4)
            .map(|p| {
                ((306 * p[0] as u32 + 601 * p[1] as u32 + 117 * p[2] as u32 + 512) >> 10) as u8
            })
            .collect();
        Luma {
            width,
            height,
            data,
        }
    }

    pub fn as_view(&self) -> LumaView<'_> {
        LumaView {
            width: self.width,
            height: self.height,
            data: &self.data,
        }
    }

    pub fn get(&self, x: usize, y: usize) -> u8 {
        self.data[y * self.width + x]
    }

    /// Half the width and height, each pixel the average of a 2 x 2 square.
    pub fn half(&self) -> Luma {
        self.as_view().half()
    }
}

/// Dark (1) and light (0) pixels, with the threshold each pixel was cut at.
pub struct Binary {
    pub width: usize,
    pub height: usize,
    pub bits: Vec<u8>,
    inverted: bool,
    thresholds: Thresholds,
}

enum Thresholds {
    Global(u8),
    Blocks { columns: usize, levels: Vec<u8> },
}

const BLOCK_SHIFT: usize = 3;
const BLOCK: usize = 1 << BLOCK_SHIFT;
/// Below this spread a block is treated as flat (all light or all dark).
const MIN_CONTRAST: u8 = 24;

impl Binary {
    #[inline]
    pub fn get(&self, x: usize, y: usize) -> bool {
        (self.bits[y * self.width + x] != 0) ^ self.inverted
    }

    /// `get` for signed coordinates; anything outside the frame is light.
    #[inline]
    pub fn get_i(&self, x: i32, y: i32) -> bool {
        x >= 0
            && y >= 0
            && (x as usize) < self.width
            && (y as usize) < self.height
            && self.get(x as usize, y as usize)
    }

    /// The level a pixel was compared against.
    pub fn threshold(&self, x: usize, y: usize) -> u8 {
        match &self.thresholds {
            Thresholds::Global(t) => *t,
            Thresholds::Blocks { columns, levels } => {
                levels[(y >> BLOCK_SHIFT) * columns + (x >> BLOCK_SHIFT)]
            }
        }
    }

    /// Swaps dark and light, for light-on-dark codes.
    #[inline]
    pub fn invert(&mut self) {
        self.inverted = !self.inverted;
    }

    /// Local thresholds, falling back to a global one for frames under 40 pixels a side.
    pub fn hybrid(luma: LumaView<'_>) -> Binary {
        let (w, h) = (luma.width, luma.height);
        if w < 5 * BLOCK || h < 5 * BLOCK {
            return Binary::global(luma);
        }
        let columns = w.div_ceil(BLOCK);
        let rows = h.div_ceil(BLOCK);
        let mut black = vec![0u8; columns * rows];
        let mut flat = vec![false; columns * rows];
        for by in 0..rows {
            let y0 = (by * BLOCK).min(h - BLOCK);
            for bx in 0..columns {
                let x0 = (bx * BLOCK).min(w - BLOCK);
                let (mut sum, mut min, mut max) = (0u32, 255u8, 0u8);
                for y in y0..y0 + BLOCK {
                    for &v in &luma.data[y * w + x0..y * w + x0 + BLOCK] {
                        sum += v as u32;
                        min = min.min(v);
                        max = max.max(v);
                    }
                }
                let mut level = (sum >> (2 * BLOCK_SHIFT)) as u8;
                if max - min <= MIN_CONTRAST {
                    flat[by * columns + bx] = true;
                    // A flat block: assume it is background, unless its neighbours
                    // say the code continues through it.
                    level = min / 2;
                    if by > 0 && bx > 0 {
                        let neighbours = (black[(by - 1) * columns + bx] as u32
                            + 2 * black[by * columns + bx - 1] as u32
                            + black[(by - 1) * columns + bx - 1] as u32)
                            / 4;
                        if (min as u32) < neighbours {
                            level = neighbours as u8;
                        }
                    }
                }
                black[by * columns + bx] = level;
            }
        }
        // Each block's threshold is the average level of the 5 x 5 blocks
        // around it, counting only blocks with contrast when there are any: a
        // flat block's guessed level would drag a faint code's edge below its
        // dark modules. Computed via a separable 5-wide horizontal + 5-tall
        // vertical sliding window (columns >= 5 and rows >= 5, so every clamped
        // window covers exactly 25 blocks).
        let win_cols = columns - 4;
        let win_rows = rows - 4;
        let mut horiz = vec![[0u16; 3]; rows * win_cols];
        for r in 0..rows {
            let row_black = &black[r * columns..r * columns + columns];
            let row_flat = &flat[r * columns..r * columns + columns];
            let out = &mut horiz[r * win_cols..(r + 1) * win_cols];
            let (mut s, mut c, mut fs) = (0u16, 0u16, 0u16);
            for x in 0..5 {
                if row_flat[x] {
                    fs += row_black[x] as u16;
                } else {
                    s += row_black[x] as u16;
                    c += 1;
                }
            }
            out[0] = [s, c, fs];
            for (wx, slot) in out.iter_mut().enumerate().skip(1) {
                let old = wx - 1;
                if row_flat[old] {
                    fs -= row_black[old] as u16;
                } else {
                    s -= row_black[old] as u16;
                    c -= 1;
                }
                let add = wx + 4;
                if row_flat[add] {
                    fs += row_black[add] as u16;
                } else {
                    s += row_black[add] as u16;
                    c += 1;
                }
                *slot = [s, c, fs];
            }
        }
        let mut levels = vec![0u8; columns * rows];
        let mut vert = vec![[0u16; 3]; win_cols];
        for r in 0..5 {
            let row_h = &horiz[r * win_cols..(r + 1) * win_cols];
            for wx in 0..win_cols {
                vert[wx][0] += row_h[wx][0];
                vert[wx][1] += row_h[wx][1];
                vert[wx][2] += row_h[wx][2];
            }
        }
        let mut row_levels = vec![0u8; columns];
        for wy in 0..win_rows {
            if wy > 0 {
                let old_h = &horiz[(wy - 1) * win_cols..wy * win_cols];
                let new_h = &horiz[(wy + 4) * win_cols..(wy + 5) * win_cols];
                for wx in 0..win_cols {
                    vert[wx][0] = vert[wx][0] - old_h[wx][0] + new_h[wx][0];
                    vert[wx][1] = vert[wx][1] - old_h[wx][1] + new_h[wx][1];
                    vert[wx][2] = vert[wx][2] - old_h[wx][2] + new_h[wx][2];
                }
            }
            for (wx, &[s, c, fs]) in vert.iter().enumerate() {
                row_levels[wx + 2] = if c > 0 {
                    (s as u32 / c as u32) as u8
                } else {
                    (fs as u32 / 25) as u8
                };
            }
            row_levels[0] = row_levels[2];
            row_levels[1] = row_levels[2];
            let last = row_levels[columns - 3];
            row_levels[columns - 2] = last;
            row_levels[columns - 1] = last;
            let y_start = if wy == 0 { 0 } else { wy + 2 };
            let y_end = if wy + 1 == win_rows { rows } else { wy + 3 };
            for by in y_start..y_end {
                levels[by * columns..(by + 1) * columns].copy_from_slice(&row_levels);
            }
        }
        // Write thresholded bits in row-major order across each row.
        let mut bits = vec![0u8; w * h];
        for y in 0..h {
            let row_t = &levels[(y >> BLOCK_SHIFT) * columns..][..columns];
            let luma_row = &luma.data[y * w..y * w + w];
            let bits_row = &mut bits[y * w..y * w + w];
            for ((b_chunk, l_chunk), &t) in bits_row
                .chunks_mut(BLOCK)
                .zip(luma_row.chunks(BLOCK))
                .zip(row_t)
            {
                for (b, &v) in b_chunk.iter_mut().zip(l_chunk) {
                    *b = u8::from(v <= t);
                }
            }
        }
        Binary {
            width: w,
            height: h,
            bits,
            inverted: false,
            thresholds: Thresholds::Blocks { columns, levels },
        }
    }

    /// One threshold for the whole frame, from the valley between the two
    /// strongest peaks of a 32-bucket brightness histogram.
    pub fn global(luma: LumaView<'_>) -> Binary {
        let buckets = histogram(luma.data);
        let t = valley(&buckets).unwrap_or(128);
        threshold_global(luma, t)
    }

    /// Like [`Binary::global`], but returns `None` when the brightness histogram
    /// is unimodal (`valley` finds no distinct second peak).
    pub fn try_global(luma: LumaView<'_>) -> Option<Binary> {
        let buckets = histogram(luma.data);
        let t = valley(&buckets)?;
        Some(threshold_global(luma, t))
    }
}

fn histogram(data: &[u8]) -> [u32; 32] {
    let mut buckets = [0u32; 32];
    for &v in data {
        buckets[(v >> 3) as usize] += 1;
    }
    buckets
}

fn threshold_global(luma: LumaView<'_>, t: u8) -> Binary {
    let bits = luma.data.iter().map(|&v| u8::from(v < t)).collect();
    Binary {
        width: luma.width,
        height: luma.height,
        bits,
        inverted: false,
        thresholds: Thresholds::Global(t),
    }
}

fn valley(buckets: &[u32; 32]) -> Option<u8> {
    let (first, &max_count) = buckets
        .iter()
        .enumerate()
        .max_by_key(|&(i, &c)| (c, core::cmp::Reverse(i)))?;
    // The second peak favours height and distance from the first.
    let mut second = 0;
    let mut second_score = 0u64;
    for (i, &c) in buckets.iter().enumerate() {
        let d = i.abs_diff(first) as u64;
        let score = c as u64 * d * d;
        if score > second_score {
            second_score = score;
            second = i;
        }
    }
    if second_score == 0 {
        return None;
    }
    let (lo, hi) = if first < second {
        (first, second)
    } else {
        (second, first)
    };
    if hi - lo <= 2 {
        return None;
    }
    let mut best = hi - 1;
    let mut best_score = -1i64;
    for (x, &bucket) in buckets.iter().enumerate().take(hi).skip(lo + 1) {
        let from_lo = (x - lo) as i64;
        let score = from_lo * from_lo * (hi - x) as i64 * (max_count - bucket) as i64;
        if score > best_score {
            best_score = score;
            best = x;
        }
    }
    Some((best << 3) as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(width: usize, height: usize, f: impl Fn(usize, usize) -> u8) -> Luma {
        let mut data = Vec::new();
        for y in 0..height {
            for x in 0..width {
                data.push(f(x, y));
            }
        }
        Luma {
            width,
            height,
            data,
        }
    }

    #[test]
    fn rgba_weights_give_grey_for_grey() {
        let luma = Luma::from_rgba(2, 1, &[0, 0, 0, 255, 200, 200, 200, 255]);
        assert_eq!(luma.data, vec![0, 200]);
    }

    #[test]
    fn hybrid_follows_a_gradient() {
        // A checkerboard of 12-pixel squares under a strong left-to-right gradient.
        let luma = frame(168, 84, |x, y| {
            let base = (x * 150 / 168) as u8;
            if (x / 12 + y / 12) % 2 == 0 {
                base
            } else {
                base + 100
            }
        });
        let binary = Binary::hybrid(luma.as_view());
        for y in (6..84).step_by(12) {
            for x in (6..168).step_by(12) {
                assert_eq!(binary.get(x, y), (x / 12 + y / 12) % 2 == 0, "{x},{y}");
            }
        }
    }

    #[test]
    fn global_splits_two_levels() {
        let luma = frame(20, 20, |x, _| if x < 10 { 30 } else { 220 });
        let binary = Binary::global(luma.as_view());
        assert!(binary.get(0, 0));
        assert!(!binary.get(19, 0));
        let tried = Binary::try_global(luma.as_view()).expect("bimodal frame has a valley");
        assert!(tried.get(0, 0));
        assert!(!tried.get(19, 0));
    }

    #[test]
    fn try_global_returns_none_on_unimodal_noise() {
        // Flat frame: all pixels land in one histogram bucket.
        let flat = frame(64, 64, |_, _| 128);
        assert!(Binary::try_global(flat.as_view()).is_none());

        // Narrow unimodal noise spanning 3 adjacent buckets (hi - lo <= 2).
        let noise = frame(64, 64, |x, y| 120 + ((x * 7 + y * 13) % 16) as u8);
        assert!(Binary::try_global(noise.as_view()).is_none());
    }

    #[test]
    fn half_averages_squares() {
        let luma = frame(4, 2, |x, _| (x * 10) as u8);
        let half = luma.half();
        assert_eq!((half.width, half.height), (2, 1));
        assert_eq!(half.data, vec![5, 25]);
    }

    #[test]
    fn hybrid_matches_reference_5x5_formula() {
        fn reference_hybrid(luma: LumaView<'_>) -> (Vec<u8>, Vec<u8>) {
            let (w, h) = (luma.width, luma.height);
            let columns = w.div_ceil(BLOCK);
            let rows = h.div_ceil(BLOCK);
            let mut black = vec![0u8; columns * rows];
            let mut flat = vec![false; columns * rows];
            for by in 0..rows {
                let y0 = (by * BLOCK).min(h - BLOCK);
                for bx in 0..columns {
                    let x0 = (bx * BLOCK).min(w - BLOCK);
                    let (mut sum, mut min, mut max) = (0u32, 255u8, 0u8);
                    for y in y0..y0 + BLOCK {
                        for &v in &luma.data[y * w + x0..y * w + x0 + BLOCK] {
                            sum += v as u32;
                            min = min.min(v);
                            max = max.max(v);
                        }
                    }
                    let mut level = (sum >> (2 * BLOCK_SHIFT)) as u8;
                    if max - min <= MIN_CONTRAST {
                        flat[by * columns + bx] = true;
                        level = min / 2;
                        if by > 0 && bx > 0 {
                            let neighbours = (black[(by - 1) * columns + bx] as u32
                                + 2 * black[by * columns + bx - 1] as u32
                                + black[(by - 1) * columns + bx - 1] as u32)
                                / 4;
                            if (min as u32) < neighbours {
                                level = neighbours as u8;
                            }
                        }
                    }
                    black[by * columns + bx] = level;
                }
            }
            let mut levels = vec![0u8; columns * rows];
            let mut bits = vec![0u8; w * h];
            for by in 0..rows {
                let cy = by.clamp(2, rows.saturating_sub(3).max(2));
                for bx in 0..columns {
                    let cx = bx.clamp(2, columns.saturating_sub(3).max(2));
                    let (mut sum, mut count, mut flat_sum, mut flat_count) =
                        (0u32, 0u32, 0u32, 0u32);
                    for ny in cy - 2..=(cy + 2).min(rows - 1) {
                        for nx in cx - 2..=(cx + 2).min(columns - 1) {
                            let i = ny * columns + nx;
                            if flat[i] {
                                flat_sum += black[i] as u32;
                                flat_count += 1;
                            } else {
                                sum += black[i] as u32;
                                count += 1;
                            }
                        }
                    }
                    let t = sum
                        .checked_div(count)
                        .unwrap_or(flat_sum / flat_count.max(1)) as u8;
                    levels[by * columns + bx] = t;
                    let y0 = by * BLOCK;
                    let x0 = bx * BLOCK;
                    for y in y0..(y0 + BLOCK).min(h) {
                        for x in x0..(x0 + BLOCK).min(w) {
                            bits[y * w + x] = u8::from(luma.data[y * w + x] <= t);
                        }
                    }
                }
            }
            (levels, bits)
        }

        for &(w, h) in &[(40, 40), (45, 53), (96, 72), (168, 84)] {
            let luma = frame(w, h, |x, y| {
                // Mix flat regions, a gradient, and high-contrast patterns.
                if x < w / 3 && y < h / 2 {
                    180
                } else if (x / 6 + y / 6) % 2 == 0 {
                    ((x * 13 + y * 7) % 90) as u8
                } else {
                    150 + ((x * 5 + y * 11) % 105) as u8
                }
            });
            let (ref_levels, ref_bits) = reference_hybrid(luma.as_view());
            let bin = Binary::hybrid(luma.as_view());
            assert_eq!(bin.bits, ref_bits, "bits mismatch for {w}x{h}");
            let columns = w.div_ceil(BLOCK);
            for y in 0..h {
                for x in 0..w {
                    let expected_t = ref_levels[(y >> BLOCK_SHIFT) * columns + (x >> BLOCK_SHIFT)];
                    assert_eq!(
                        bin.threshold(x, y),
                        expected_t,
                        "threshold mismatch at {x},{y}"
                    );
                }
            }
        }
    }

    #[test]
    fn invert_toggles_polarity_without_mutating_bits() {
        let luma = frame(48, 48, |x, _| if x < 24 { 20 } else { 230 });
        let mut bin = Binary::hybrid(luma.as_view());
        let before_bits = bin.bits.clone();
        let dark_left = bin.get(4, 4);
        let light_right = bin.get(40, 4);
        assert!(dark_left);
        assert!(!light_right);

        bin.invert();
        assert_eq!(bin.bits, before_bits, "invert must not mutate bits");
        assert_eq!(bin.get(4, 4), !dark_left);
        assert_eq!(bin.get(40, 4), !light_right);

        bin.invert();
        assert_eq!(bin.bits, before_bits);
        assert_eq!(bin.get(4, 4), dark_left);
        assert_eq!(bin.get(40, 4), light_right);
    }
}
