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

    /// Box-averages greyscale pixels down to `out_w` x `out_h`.
    pub fn downscaled(&self, out_w: usize, out_h: usize) -> Luma {
        let mut data = vec![0u8; out_w * out_h];
        let x_counts = axis_counts(self.width, out_w);
        let mut row_sums = vec![0u32; out_w];
        for (y, out_row) in data.chunks_exact_mut(out_w).enumerate() {
            let (y0, y1) = axis_span(y, self.height, out_h);
            let rows = (y1 - y0) as u32;
            row_sums.fill(0);
            for sy in y0..y1 {
                let src_row = &self.data[sy * self.width..(sy + 1) * self.width];
                let mut sx = 0;
                for (acc, &cnt) in row_sums.iter_mut().zip(&x_counts) {
                    let end = sx + cnt;
                    let mut s = 0u32;
                    for &v in &src_row[sx..end] {
                        s += v as u32;
                    }
                    *acc += s;
                    sx = end;
                }
            }
            for ((dst, &sum), &cnt) in out_row.iter_mut().zip(&row_sums).zip(&x_counts) {
                let n = rows * cnt as u32;
                *dst = ((sum + (n >> 1)) / n) as u8;
            }
        }
        Luma {
            width: out_w,
            height: out_h,
            data,
        }
    }
}

fn axis_span(i: usize, src: usize, dst: usize) -> (usize, usize) {
    let start = (i * src / dst).min(src - 1);
    let end = ((i + 1) * src / dst).min(src).max(start + 1);
    (start, end)
}

fn axis_counts(src: usize, dst: usize) -> Vec<usize> {
    (0..dst)
        .map(|i| {
            let (start, end) = axis_span(i, src, dst);
            end - start
        })
        .collect()
}

/// Target dimensions when scaling `(width, height)` so the longest side is `max_dim`.
pub fn downscaled_size(width: usize, height: usize, max_dim: usize) -> (usize, usize) {
    if width >= height {
        let out_h = ((height * max_dim + width / 2) / width).max(1);
        (max_dim, out_h)
    } else {
        let out_w = ((width * max_dim + height / 2) / height).max(1);
        (out_w, max_dim)
    }
}

impl Luma {
    /// Converts RGBA pixels with integer weights (BT.601), so every engine gets the same bytes.
    pub fn from_rgba(width: usize, height: usize, rgba: &[u8]) -> Luma {
        let mut data = vec![0u8; width * height];
        for (dst, p) in data.iter_mut().zip(rgba.chunks_exact(4)) {
            *dst = ((306 * p[0] as u32 + 601 * p[1] as u32 + 117 * p[2] as u32 + 512) >> 10) as u8;
        }
        Luma {
            width,
            height,
            data,
        }
    }

    /// Fused box-average downscale from 4-channel RGBA directly into BT.601 luma.
    pub fn from_rgba_downscaled(
        width: usize,
        height: usize,
        rgba: &[u8],
        out_w: usize,
        out_h: usize,
    ) -> Luma {
        let mut data = vec![0u8; out_w * out_h];
        let x_counts = axis_counts(width, out_w);
        let row_stride = width * 4;
        let mut row_rgb = vec![0u32; out_w * 3];
        for (y, out_row) in data.chunks_exact_mut(out_w).enumerate() {
            let (y0, y1) = axis_span(y, height, out_h);
            let rows = (y1 - y0) as u32;
            row_rgb.fill(0);
            for sy in y0..y1 {
                let src_row = &rgba[sy * row_stride..(sy + 1) * row_stride];
                let mut sx = 0;
                for (acc, &cnt) in row_rgb.chunks_exact_mut(3).zip(&x_counts) {
                    let end = sx + cnt * 4;
                    let (mut r, mut g, mut b) = (0u32, 0u32, 0u32);
                    for p in src_row[sx..end].chunks_exact(4) {
                        r += p[0] as u32;
                        g += p[1] as u32;
                        b += p[2] as u32;
                    }
                    acc[0] += r;
                    acc[1] += g;
                    acc[2] += b;
                    sx = end;
                }
            }
            for ((dst, rgb), &cnt) in out_row
                .iter_mut()
                .zip(row_rgb.chunks_exact(3))
                .zip(&x_counts)
            {
                let n = rows * cnt as u32;
                let (r, g, b) = (rgb[0], rgb[1], rgb[2]);
                *dst = if n <= 16_384 {
                    let weighted = 306 * r + 601 * g + 117 * b + (n << 9);
                    if n.is_power_of_two() {
                        (weighted >> (10 + n.trailing_zeros())) as u8
                    } else {
                        ((weighted >> 10) / n) as u8
                    }
                } else {
                    let weighted = 306 * u64::from(r)
                        + 601 * u64::from(g)
                        + 117 * u64::from(b)
                        + (u64::from(n) << 9);
                    ((weighted >> 10) / u64::from(n)) as u8
                };
            }
        }
        Luma {
            width: out_w,
            height: out_h,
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

/// Lazy view of dark and light pixels over a borrowed greyscale frame,
/// with the threshold each pixel is cut at.
pub struct Binary<'a> {
    pub width: usize,
    pub height: usize,
    luma: LumaView<'a>,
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
pub(crate) const MIN_CONTRAST: u8 = 24;

impl<'a> Binary<'a> {
    #[inline]
    pub fn get(&self, x: usize, y: usize) -> bool {
        let v = self.luma.data[y * self.width + x];
        let dark = match &self.thresholds {
            Thresholds::Global(t) => v < *t,
            Thresholds::Blocks { columns, levels } => {
                v <= levels[(y >> BLOCK_SHIFT) * *columns + (x >> BLOCK_SHIFT)]
            }
        };
        dark ^ self.inverted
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

    /// Visits every pixel `(x, dark)` along row `y` in 8-pixel chunks, hoisting
    /// threshold lookup and polarity out of the inner pixel loop.
    #[inline]
    pub fn scan_row(&self, y: usize, mut f: impl FnMut(usize, bool)) {
        let row = &self.luma.data[y * self.width..(y + 1) * self.width];
        let inverted = self.inverted;
        match &self.thresholds {
            Thresholds::Global(t) => {
                let t = *t;
                for (x, &v) in row.iter().enumerate() {
                    f(x, (v < t) ^ inverted);
                }
            }
            Thresholds::Blocks { columns, levels } => {
                let row_t = &levels[(y >> BLOCK_SHIFT) * *columns..][..*columns];
                let mut x = 0;
                for (chunk, &t) in row.chunks(BLOCK).zip(row_t) {
                    for &v in chunk {
                        f(x, (v <= t) ^ inverted);
                        x += 1;
                    }
                }
            }
        }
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

    /// Local thresholds, falling back to a global one for frames under 40 pixels a side
    /// or frames whose blocks are all flat.
    pub fn hybrid(luma: LumaView<'a>) -> Binary<'a> {
        Self::try_hybrid(luma).unwrap_or_else(|| Binary::global(luma))
    }

    /// Local thresholds, returning `None` when every 8 x 8 block is flat (or when a
    /// frame under 40 pixels a side has total brightness spread at most `MIN_CONTRAST`).
    pub fn try_hybrid(luma: LumaView<'a>) -> Option<Binary<'a>> {
        Self::try_hybrid_with_spread(luma).0
    }

    /// Like [`Binary::try_hybrid`], also returning the overall brightness spread
    /// (`global_max - global_min`) so callers can skip fallback passes on flat frames.
    pub(crate) fn try_hybrid_with_spread(luma: LumaView<'a>) -> (Option<Binary<'a>>, u8) {
        let (w, h) = (luma.width, luma.height);
        if w < 5 * BLOCK || h < 5 * BLOCK {
            let (mut min, mut max) = (255u8, 0u8);
            for &v in luma.data {
                min = min.min(v);
                max = max.max(v);
            }
            let spread = max.saturating_sub(min);
            if spread <= MIN_CONTRAST {
                return (None, spread);
            }
            return (Some(Binary::global(luma)), spread);
        }
        let columns = w.div_ceil(BLOCK);
        let rows = h.div_ceil(BLOCK);
        let mut black = vec![0u8; columns * rows];
        let mut flat = vec![false; columns * rows];
        let mut any_contrast = false;
        let (mut global_min, mut global_max) = (255u8, 0u8);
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
                global_min = global_min.min(min);
                global_max = global_max.max(max);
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
                } else {
                    any_contrast = true;
                }
                black[by * columns + bx] = level;
            }
        }
        let spread = global_max.saturating_sub(global_min);
        if !any_contrast {
            return (None, spread);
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
        (
            Some(Binary {
                width: w,
                height: h,
                luma,
                inverted: false,
                thresholds: Thresholds::Blocks { columns, levels },
            }),
            spread,
        )
    }

    /// One threshold for the whole frame, from the valley between the two
    /// strongest peaks of a 32-bucket brightness histogram.
    pub fn global(luma: LumaView<'a>) -> Binary<'a> {
        let buckets = histogram(luma.data);
        let t = valley(&buckets).unwrap_or(128);
        threshold_global(luma, t)
    }

    /// Like [`Binary::global`], but returns `None` when the brightness histogram
    /// is unimodal (`valley` finds no distinct second peak).
    pub fn try_global(luma: LumaView<'a>) -> Option<Binary<'a>> {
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

fn threshold_global(luma: LumaView<'_>, t: u8) -> Binary<'_> {
    Binary {
        width: luma.width,
        height: luma.height,
        luma,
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
    let shorter_peak = buckets[lo].min(buckets[hi]);
    let mut min_between = u32::MAX;
    let mut best = hi - 1;
    let mut best_score = -1i64;
    for (x, &bucket) in buckets.iter().enumerate().take(hi).skip(lo + 1) {
        min_between = min_between.min(bucket);
        let from_lo = (x - lo) as i64;
        let score = from_lo * from_lo * (hi - x) as i64 * (max_count - bucket) as i64;
        if score > best_score {
            best_score = score;
            best = x;
        }
    }
    // Reject flat plateaus and uniform noise where intermediate buckets do not dip
    // meaningfully below the shorter of the two selected peaks.
    if u64::from(min_between) * 4 >= u64::from(shorter_peak) * 3 {
        return None;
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

        // Uniform noise spanning 8 buckets (128 +/- 30, matching no-code/noise-pm30).
        let mut seed = 0x1234_5678u32;
        let mut next = || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 16) as usize
        };
        let mut plateau_data = Vec::with_capacity(256 * 256);
        for _ in 0..256 * 256 {
            plateau_data.push((98 + (next() % 61)) as u8);
        }
        let plateau = Luma {
            width: 256,
            height: 256,
            data: plateau_data,
        };
        assert!(Binary::try_global(plateau.as_view()).is_none());

        // Low-contrast bimodal frame with a clear valley still returns Some.
        let bimodal = frame(64, 64, |x, y| {
            let jitter = ((x * 3 + y * 5) % 8) as u8;
            if x < 32 {
                96 + jitter
            } else {
                152 + jitter
            }
        });
        let bin = Binary::try_global(bimodal.as_view()).expect("bimodal low-contrast has valley");
        assert!(bin.get(4, 4));
        assert!(!bin.get(60, 4));
    }

    #[test]
    fn from_rgba_downscaled_box_averages_bt601() {
        let (w, h) = (4, 4);
        let mut rgba = vec![0u8; w * h * 4];
        for p in rgba.chunks_exact_mut(4) {
            p.copy_from_slice(&[100, 150, 200, 255]);
        }
        // Top-left 2x2 black/white checkerboard -> box average = round(127.5) = 128.
        for &(x, y, v) in &[(0, 0, 0u8), (1, 0, 255), (0, 1, 255), (1, 1, 0)] {
            let idx = (y * w + x) * 4;
            rgba[idx..idx + 4].copy_from_slice(&[v, v, v, 255]);
        }
        let (out_w, out_h) = downscaled_size(w, h, 2);
        assert_eq!((out_w, out_h), (2, 2));
        let luma = Luma::from_rgba_downscaled(w, h, &rgba, out_w, out_h);
        assert_eq!(luma.data[0], 128);
        // Uniform RGB(100, 150, 200) -> (306*100 + 601*150 + 117*200 + 512) >> 10 = 141.
        assert_eq!(luma.data[1], 141);
        assert_eq!(luma.data[2], 141);
        assert_eq!(luma.data[3], 141);

        // 1-channel downscaled matches the same box-averaging.
        let full = Luma::from_rgba(w, h, &rgba);
        let grey_down = full.as_view().downscaled(out_w, out_h);
        assert_eq!(grey_down.data, luma.data);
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
            let columns = w.div_ceil(BLOCK);
            for y in 0..h {
                for x in 0..w {
                    assert_eq!(
                        u8::from(bin.get(x, y)),
                        ref_bits[y * w + x],
                        "bits mismatch for {w}x{h} at {x},{y}"
                    );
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
    fn invert_toggles_polarity_lazily() {
        let luma = frame(48, 48, |x, _| if x < 24 { 20 } else { 230 });
        let mut bin = Binary::hybrid(luma.as_view());
        let dark_left = bin.get(4, 4);
        let light_right = bin.get(40, 4);
        assert!(dark_left);
        assert!(!light_right);

        bin.invert();
        assert_eq!(bin.get(4, 4), !dark_left);
        assert_eq!(bin.get(40, 4), !light_right);

        bin.invert();
        assert_eq!(bin.get(4, 4), dark_left);
        assert_eq!(bin.get(40, 4), light_right);
    }

    #[test]
    fn try_hybrid_exits_early_on_flat_frames() {
        // Uniform blank frame: all blocks flat and global spread is 0.
        let blank = frame(64, 64, |_, _| 180);
        let (bin, spread) = Binary::try_hybrid_with_spread(blank.as_view());
        assert!(bin.is_none());
        assert_eq!(spread, 0);
        assert!(Binary::try_hybrid(blank.as_view()).is_none());

        // Low-contrast noise with total spread <= MIN_CONTRAST (24).
        let low_noise = frame(64, 64, |x, y| 120 + ((x * 5 + y * 7) % 25) as u8);
        let (bin, spread) = Binary::try_hybrid_with_spread(low_noise.as_view());
        assert!(bin.is_none());
        assert!(spread <= MIN_CONTRAST);

        // Small frame (< 40px) with spread <= MIN_CONTRAST also exits early.
        let small_flat = frame(24, 24, |x, _| 100 + (x % 10) as u8);
        let (bin, spread) = Binary::try_hybrid_with_spread(small_flat.as_view());
        assert!(bin.is_none());
        assert!(spread <= MIN_CONTRAST);

        // Gentle gradient where every 8x8 block is flat (<= 24 spread per block),
        // but overall frame spread exceeds MIN_CONTRAST so global fallback can still run.
        let gradient = frame(128, 64, |x, _| (x * 2) as u8);
        let (bin, spread) = Binary::try_hybrid_with_spread(gradient.as_view());
        assert!(bin.is_none());
        assert!(spread > MIN_CONTRAST);
    }

    #[test]
    fn scan_row_matches_get_for_hybrid_global_and_inverted() {
        // Hybrid (Blocks) uses `v <= t`; Global uses `v < t`.
        let luma = frame(45, 45, |x, y| {
            if (x / 6 + y / 6) % 2 == 0 {
                (x * 3) as u8
            } else {
                128 + ((x * 5 + y * 3) % 120) as u8
            }
        });
        let mut hybrid = Binary::hybrid(luma.as_view());
        for inverted in [false, true] {
            if inverted {
                hybrid.invert();
            }
            for y in 0..luma.height {
                let mut seen = 0;
                hybrid.scan_row(y, |x, dark| {
                    assert_eq!(x, seen);
                    assert_eq!(dark, hybrid.get(x, y), "hybrid mismatch at {x},{y}");
                    seen += 1;
                });
                assert_eq!(seen, luma.width);
            }
        }

        // Global boundary check: pixel == threshold must be light (false) before invert.
        let mut global = threshold_global(luma.as_view(), 128);
        for inverted in [false, true] {
            if inverted {
                global.invert();
            }
            for y in 0..luma.height {
                let mut seen = 0;
                global.scan_row(y, |x, dark| {
                    assert_eq!(x, seen);
                    assert_eq!(dark, global.get(x, y), "global mismatch at {x},{y}");
                    seen += 1;
                });
                assert_eq!(seen, luma.width);
            }
        }
    }
}
