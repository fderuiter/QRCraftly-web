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

//! Cell-by-cell fiducial ring pattern verification, affine ring shape recovery,
//! and core-only candidate verification.

use alloc::vec::Vec;

use crate::fmath::{cos, sin, sqrt};

use super::{Blob, Point, Ring, Scratch};

/// Whether cell (`dx`, `dy`) of fiducial `index`'s 9 x 9 block is dark: a 7 x 7
/// dark ring, a light ring and a core of 9, 7, 5 or 3 dark cells
/// (`fiducialCellIsDark` in `layout.ts`).
pub(super) fn fiducial_dark(index: u32, dx: i32, dy: i32) -> bool {
    if !(1..=7).contains(&dx) || !(1..=7).contains(&dy) {
        return false;
    }
    if dx == 1 || dx == 7 || dy == 1 || dy == 7 {
        return true;
    }
    if !(3..=5).contains(&dx) || !(3..=5).contains(&dy) {
        return false;
    }
    let corner = (dx == 3 || dx == 5) && (dy == 3 || dy == 5);
    let edge_middle_vertical = dx == 4 && (dy == 3 || dy == 5);
    match index {
        0 => true,
        1 => !(corner && dx == dy),
        2 => !corner,
        _ => !corner && !edge_middle_vertical,
    }
}

/// Angles the strict ring check tries: 0 to 88 degrees in steps of 2 (a square
/// ring repeats every 90).
pub(super) const STRICT_ANGLES: usize = 45;
/// Fewest luma levels between a candidate's dark and light cells.
pub(super) const MIN_RING_CONTRAST: u32 = 40;
/// Most of a block's 81 cells that may disagree with the fiducial pattern.
pub(super) const STRICT_TOLERANCE: u32 = 8;
/// Step between the cell sizes a core is checked at.
pub(super) const CORE_SCALE_STEP: f64 = 1.1;
/// Smallest cell, in pixels, a core is checked at.
pub(super) const MIN_CORE_CELL: f64 = 1.5;
/// Largest core side, in pixels, checked.
const MAX_CORE_SIDE: u32 = 64;

/// [`RING_PATTERN`]'s values: a cell outside the core that is light or dark in
/// every fiducial, or a core cell, which tells the fiducials apart.
pub(super) const LIGHT: u8 = 0;
pub(super) const DARK: u8 = 1;
pub(super) const CORE: u8 = 2;

/// Each cell of a fiducial's 9 x 9 block, row by row: [`LIGHT`], [`DARK`] or
/// [`CORE`] (the 3 x 3 in the middle), as [`fiducial_dark`] gives it.
pub(super) const RING_PATTERN: [u8; 81] = {
    let mut pattern = [LIGHT; 81];
    let mut k = 0;
    while k < 81 {
        let (dx, dy) = (k % 9, k / 9);
        pattern[k] = if dx >= 3 && dx <= 5 && dy >= 3 && dy <= 5 {
            CORE
        } else if dx >= 1
            && dx <= 7
            && dy >= 1
            && dy <= 7
            && (dx == 1 || dx == 7 || dy == 1 || dy == 7)
        {
            DARK
        } else {
            LIGHT
        };
        k += 1;
    }
    pattern
};

/// What [`check_ring`] found.
#[derive(Clone, Copy, Debug)]
pub(super) struct Check {
    /// Cells of the block that disagree with the fiducial pattern.
    pub(super) misses: u32,
    /// Which fiducial the core reads as.
    pub(super) core: u32,
    /// The candidate's own threshold between dark and light.
    pub(super) threshold: u8,
}

/// A ring that passed [`check_ring`].
#[derive(Clone, Copy, Debug)]
pub(super) struct Verified {
    pub(super) ring: Ring,
    /// Cells of its block that disagree with the fiducial pattern.
    pub(super) misses: u32,
    /// Which fiducial its core reads as.
    pub(super) core: u32,
}

/// The 81 cells of a fiducial's block, counted from its centre, turned by one of
/// [`STRICT_ANGLES`] angles: the offsets [`check_ring`] samples at, in cells.
pub(super) type Turn = [(f64, f64); 81];

/// The cells of a block turned by each of [`STRICT_ANGLES`] angles, 0 to 88
/// degrees in steps of 2 (a square ring repeats every 90), worked out once per
/// strict search rather than for every cell of every candidate.
pub(super) fn turns() -> Vec<Turn> {
    (0..STRICT_ANGLES)
        .map(|k| {
            let angle = k as f64 * core::f64::consts::PI / 90.0;
            let (c, s) = (cos(angle), sin(angle));
            let mut turn = [(0.0, 0.0); 81];
            for (cell, t) in turn.iter_mut().enumerate() {
                let (u, v) = ((cell % 9) as f64 - 4.0, (cell / 9) as f64 - 4.0);
                *t = (u * c - v * s, u * s + v * c);
            }
            turn
        })
        .collect()
}

/// Samples luma at `(centre + shape * (u, v))`, returning 255 outside the image.
#[inline]
fn sample_block_cell(
    luma: &[u8],
    width: usize,
    height: usize,
    centre: Point,
    shape: &[f64; 4],
    (u, v): (f64, f64),
) -> u8 {
    let [a, b, c, d] = *shape;
    let (x, y) = (centre.x + a * u + b * v, centre.y + c * u + d * v);
    if x < 0.0 || y < 0.0 || x >= width as f64 || y >= height as f64 {
        255
    } else {
        luma[y as usize * width + x as usize]
    }
}

/// Computes a candidate's own luma threshold from its unturned 9 x 9 block, or
/// `None` when contrast between the darkest and lightest tenths is too low.
fn ring_threshold(scratch: &Scratch, centre: Point, shape: &[f64; 4]) -> Option<u8> {
    let mut values = [0u8; 81];
    for (k, v) in values.iter_mut().enumerate() {
        let uv = ((k % 9) as f64 - 4.0, (k / 9) as f64 - 4.0);
        *v = sample_block_cell(
            &scratch.luma,
            scratch.width,
            scratch.height,
            centre,
            shape,
            uv,
        );
    }
    values.sort_unstable();
    let (low, high) = (values[8] as u32, values[72] as u32);
    if high < low + MIN_RING_CONTRAST {
        return None;
    }
    Some(((low + high) / 2) as u8)
}

/// Matches the 3 x 3 core in `dark` against all four fiducial cores in all four
/// quarter turns, returning `(core_misses, fiducial_index)`.
fn match_best_core(dark: &[bool; 81]) -> (u32, u32) {
    let mut core = (u32::MAX, 0u32);
    for index in 0..4u32 {
        for turn in 0..4 {
            let mut core_misses = 0;
            for dy in -1..=1i32 {
                for dx in -1..=1i32 {
                    let (rx, ry) = match turn {
                        0 => (dx, dy),
                        1 => (-dy, dx),
                        2 => (-dx, -dy),
                        _ => (dy, -dx),
                    };
                    let seen = dark[((dy + 4) * 9 + dx + 4) as usize];
                    if seen != fiducial_dark(index, rx + 4, ry + 4) {
                        core_misses += 1;
                    }
                }
            }
            if core_misses < core.0 {
                core = (core_misses, index);
            }
        }
    }
    core
}

/// Checks a ring candidate cell by cell against the fiducial pattern. The 9 x 9
/// cells around `centre` are sampled through `shape` (a linear map from cells to
/// pixels, see [`ring_shapes`]) turned by each of the angles in `turns`, and
/// thresholded halfway between the darkest and the lightest tenth of them, so
/// each candidate sets its own threshold; the ring, the light ring
/// and the margin must match, and the core must match one of the four cores in
/// one of four quarter turns. The fewest disagreements, the core that fits
/// best and the threshold, or `None` when every angle disagrees on more than
/// [`STRICT_TOLERANCE`] cells.
pub(super) fn check_ring(
    scratch: &Scratch,
    centre: Point,
    shape: &[f64; 4],
    turns: &[Turn],
) -> Option<Check> {
    let threshold = ring_threshold(scratch, centre, shape)?;
    let (width, height) = (scratch.width, scratch.height);
    let luma = &scratch.luma[..];
    let mut best: Option<Check> = None;
    for turn in turns {
        // An angle must beat the best so far, and its core can only add disagreements.
        let limit = best.map_or(STRICT_TOLERANCE, |b| b.misses.saturating_sub(1));
        if best.is_some_and(|b| b.misses == 0) {
            break;
        }
        let mut dark = [false; 81];
        let mut misses = 0u32;
        for (k, seen) in dark.iter_mut().enumerate() {
            let d = sample_block_cell(luma, width, height, centre, shape, turn[k]) <= threshold;
            *seen = d;
            // Without a branch on the cell's colour, which random data makes unpredictable.
            let pattern = RING_PATTERN[k];
            misses += (u32::from(d) ^ u32::from(pattern == DARK)) & u32::from(pattern != CORE);
            if misses > limit {
                break;
            }
        }
        if misses > limit {
            continue;
        }
        let core = match_best_core(&dark);
        let total = misses + core.0;
        if total <= STRICT_TOLERANCE && best.is_none_or(|b| total < b.misses) {
            best = Some(Check {
                misses: total,
                core: core.1,
                threshold,
            });
        }
    }
    best
}

/// Adds a ring that passed [`check_ring`] to `verified`, unless one already
/// there is within a cell of it.
pub(super) fn add_verified(verified: &mut Vec<Verified>, found: Verified) {
    let near = verified.iter().any(|v| {
        let (dx, dy) = (
            v.ring.centre.x - found.ring.centre.x,
            v.ring.centre.y - found.ring.centre.y,
        );
        dx * dx + dy * dy < v.ring.area as f64 / 24.0
    });
    if !near {
        verified.push(found);
    }
}

/// The variance, in square cells along either axis, of the pixels of a fiducial's
/// dark ring (a 7 x 7 square less the 5 x 5 inside it): (7^4 - 5^4) / 12 / 24.
const RING_VARIANCE: f64 = 1776.0 / 288.0;

/// For each ring in `scratch.rings`, the linear map from cells (counted from the
/// block's centre) to pixels that its outline gives, up to a turn: the square
/// root of the ring's pixel covariance over [`RING_VARIANCE`]. A square ring seen
/// through any affine map `A` has covariance `A A^T` times that variance, so the
/// map recovers the cell size along each axis and the shear that perspective
/// adds, which a bounding box cannot. `None` for a degenerate ring.
fn ring_shapes(scratch: &mut Scratch) {
    let Scratch {
        runs,
        ids,
        blobs,
        rings,
        shapes,
        moments,
        ring_of,
        ..
    } = scratch;
    ring_of.clear();
    ring_of.resize(blobs.len(), u32::MAX);
    for (i, ring) in rings.iter().enumerate() {
        ring_of[ring.blob as usize] = i as u32;
    }
    moments.clear();
    moments.resize(rings.len(), [0.0; 6]);
    for run in runs.iter() {
        let i = ring_of[ids[run.parent as usize] as usize];
        if i == u32::MAX {
            continue;
        }
        let m = &mut moments[i as usize];
        let y = run.y as f64 + 0.5;
        for x in run.x0..run.x1 {
            let x = x as f64 + 0.5;
            m[0] += 1.0;
            m[1] += x;
            m[2] += y;
            m[3] += x * x;
            m[4] += x * y;
            m[5] += y * y;
        }
    }
    shapes.clear();
    shapes.extend(moments.iter().map(|m| {
        let n = m[0];
        let (mx, my) = (m[1] / n, m[2] / n);
        // A pixel is a unit square, which adds 1/12 to the variance of its centre.
        let a = (m[3] / n - mx * mx + 1.0 / 12.0) / RING_VARIANCE;
        let b = (m[4] / n - mx * my) / RING_VARIANCE;
        let c = (m[5] / n - my * my + 1.0 / 12.0) / RING_VARIANCE;
        let det = a * c - b * b;
        // Also refuses NaN, from a ring of no pixels.
        if det.is_nan() || det <= 0.0 || a <= 0.0 {
            return None;
        }
        // The symmetric square root of [[a, b], [b, c]].
        let root = sqrt(det);
        let t = sqrt(a + c + 2.0 * root);
        Some([(a + root) / t, b / t, b / t, (c + root) / t])
    }));
}

/// Checks every ring in `scratch.rings` against the fiducial pattern, through
/// the shape its outline gives ([`ring_shapes`]).
pub(super) fn verify_rings(scratch: &mut Scratch, turns: &[Turn]) {
    ring_shapes(scratch);
    let mut verified = core::mem::take(&mut scratch.verified);
    for (ring, shape) in scratch.rings.iter().zip(scratch.shapes.iter()) {
        let Some(shape) = shape else {
            continue;
        };
        if let Some(Check { misses, core, .. }) = check_ring(scratch, ring.centre, shape, turns) {
            let ring = *ring;
            add_verified(&mut verified, Verified { ring, misses, core });
        }
    }
    scratch.verified = verified;
}

/// Eight offsets at distance `2 * cell` around a candidate core centre.
pub(super) fn ring_gap_offsets(cell: f64) -> [(f64, f64); 8] {
    let gap = 2.0 * cell;
    let diagonal = gap * core::f64::consts::FRAC_1_SQRT_2;
    [
        (gap, 0.0),
        (-gap, 0.0),
        (0.0, gap),
        (0.0, -gap),
        (diagonal, diagonal),
        (diagonal, -diagonal),
        (-diagonal, diagonal),
        (-diagonal, -diagonal),
    ]
}

/// Checks whether the light ring two cells out from `centre` is above `scratch.threshold`
/// in all eight directions.
fn has_light_ring(scratch: &Scratch, centre: Point, cell: f64) -> bool {
    let (width, height) = (scratch.width, scratch.height);
    let threshold = scratch.threshold;
    ring_gap_offsets(cell).iter().all(|&(dx, dy)| {
        let (x, y) = (centre.x + dx, centre.y + dy);
        x < 0.0
            || y < 0.0
            || x >= width as f64
            || y >= height as f64
            || scratch.luma[y as usize * width + x as usize] > threshold
    })
}

/// Checks a single core candidate across cell sizes in `range` and returns the
/// best verified match.
fn check_core_scales(
    scratch: &Scratch,
    turns: &[Turn],
    blob: &Blob,
    index: usize,
    range: (f64, f64),
) -> Option<Verified> {
    let area = blob.area as f64;
    let centre = Point {
        x: blob.sum_x / area,
        y: blob.sum_y / area,
    };
    let mut best: Option<Verified> = None;
    let (mut size, high) = range;
    while size <= high {
        let cell = size;
        size *= CORE_SCALE_STEP;
        // The light ring between core and ring, in eight directions, at 2 cells from the
        // centre: the middle of the light ring along the axes, and on the diagonals the
        // outer tip of a core's corner cell, which blur at these cell sizes leaves light.
        // At 2.3 cells, clear of the corners, the samples came close enough to the ring
        // for blur to darken them, and fewer far cores were found on the development set.
        if !has_light_ring(scratch, centre, cell) {
            continue;
        }
        let ring = Ring {
            centre,
            // What a ring of 24 cells this size would cover, for the size test.
            area: (24.0 * cell * cell) as u32,
            core_area: blob.area,
            blob: index as u32,
        };
        let shape = [cell, 0.0, 0.0, cell];
        if let Some(Check { misses, core, .. }) = check_ring(scratch, centre, &shape, turns) {
            if best.is_none_or(|b| misses < b.misses) {
                best = Some(Verified { ring, misses, core });
            }
        }
    }
    best
}

/// Stage 3 of `locate_fiducials_strict`: every small dark component of the
/// current labelling is taken for a fiducial's core and checked against the
/// whole pattern at cell sizes in steps of [`CORE_SCALE_STEP`]. A thresholded
/// core is anything from about one cell across (blurred, under a low threshold)
/// to over three (a high one), so the sizes run from its side / 3.6 to its side,
/// and within 0.35 to 1.15 times the biggest verified ring's cell, since the far
/// rings of a screen seen at an angle are smaller than the near ones. The stage
/// only runs once an earlier one has verified a ring. Before the pattern check,
/// the light ring between core and ring must be light in eight directions. A
/// core's centre is its fiducial's centre: every core is symmetric under a half turn.
pub(super) fn verify_cores(scratch: &mut Scratch, turns: &[Turn]) -> bool {
    let mut verified = core::mem::take(&mut scratch.verified);
    // Only near rings already verified: a picture with no fiducial in it should not pay
    // for this stage.
    let Some(reference) = verified
        .iter()
        .map(|v| v.ring.area)
        .max()
        .map(|area| sqrt(area as f64 / 24.0))
    else {
        scratch.verified = verified;
        return false;
    };
    for (index, blob) in scratch.blobs.iter().enumerate() {
        let w = blob.max_x - blob.min_x + 1;
        let h = blob.max_y - blob.min_y + 1;
        let side = w.max(h);
        if blob.area < 2 || side > MAX_CORE_SIDE {
            continue;
        }
        let low = (side as f64 / 3.6).max(MIN_CORE_CELL).max(0.35 * reference);
        let high = (side as f64).min(1.15 * reference);
        if low > high {
            continue;
        }
        if let Some(found) = check_core_scales(scratch, turns, blob, index, (low, high)) {
            add_verified(&mut verified, found);
        }
    }
    scratch.verified = verified;
    true
}
