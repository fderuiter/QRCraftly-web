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

//! Camera-row axis projection and capture view setup for torn-frame decoding.

use alloc::vec::Vec;

use crate::codec::{self, Capacity};
use crate::fmath;
use crate::layout::{Grid, BAND_ROWS};

use super::{TearRequest, TearScratch};

/// Row of the top header strip's centre (rows 5 to 8).
const TOP_STRIP_ROW: f64 = 7.0;
/// Rows from the bottom edge to the bottom header strip's centre.
const BOTTOM_STRIP_FROM_END: f64 = 2.0;
/// Steps between the first and the last cut tried.
pub(super) const CUT_STEPS: u32 = 64;
/// Most cuts tried along one slant, whose cells span more positions than a
/// straight cut's.
const MAX_CUT_STEPS: u32 = 4 * CUT_STEPS;

/// The stream of one capture, before de-whitening, with where each byte lies
/// across the camera's rows.
#[derive(Default)]
pub(super) struct View {
    pub(super) stream: Vec<u8>,
    pub(super) sure: Vec<u8>,
    /// Each data cell's position across the camera's rows and along them,
    /// in rows (see [`Axis`]).
    across: Vec<f32>,
    along: Vec<f32>,
    /// Lowest and highest position of the cells of each byte, in rows along
    /// the cut's normal at the slant last placed (see [`place`]).
    lo: Vec<f32>,
    hi: Vec<f32>,
}

/// Positions across the camera's rows, scaled so that the top header strip's
/// centre is at row 7 and the bottom one's at `rows - 2`. A rolling shutter
/// tears along the sensor's rows, which lie along the image's rows or, in an
/// image the browser turned, its columns: of those two, the axis the grid's
/// rows run along. A line of constant position is then one camera row.
struct Axis {
    h: [f64; 9],
    use_y: bool,
    top: f64,
    scale: f64,
}

impl Axis {
    fn new(homography: &[f32; 9], grid: &Grid) -> Option<Axis> {
        let h = homography.map(|v| v as f64);
        let (cu, cv) = (grid.cols as f64 / 2.0, grid.rows as f64 / 2.0);
        let mut axis = Axis {
            h,
            use_y: true,
            top: 0.0,
            scale: 1.0,
        };
        let (ax, ay) = axis.point(cu, cv);
        let (bx, by) = axis.point(cu + 1.0, cv);
        axis.use_y = fmath::abs(bx - ax) >= fmath::abs(by - ay);
        let bottom_row = grid.rows as f64 - BOTTOM_STRIP_FROM_END;
        let top = axis.coordinate(cu, TOP_STRIP_ROW);
        let bottom = axis.coordinate(cu, bottom_row);
        let scale = (bottom_row - TOP_STRIP_ROW) / (bottom - top);
        if !scale.is_finite() || scale == 0.0 {
            return None;
        }
        axis.top = top;
        axis.scale = scale;
        Some(axis)
    }

    fn point(&self, u: f64, v: f64) -> (f64, f64) {
        let h = &self.h;
        let w = h[6] * u + h[7] * v + 1.0;
        (
            (h[0] * u + h[1] * v + h[2]) / w,
            (h[3] * u + h[4] * v + h[5]) / w,
        )
    }

    fn coordinate(&self, u: f64, v: f64) -> f64 {
        let (x, y) = self.point(u, v);
        if self.use_y {
            y
        } else {
            x
        }
    }

    /// The position of the point at column `u`, row `v` of the grid across
    /// the camera's rows, and along them (from the image's edge, at the
    /// same scale).
    fn key(&self, u: f64, v: f64) -> (f32, f32) {
        let (x, y) = self.point(u, v);
        let (across, along) = if self.use_y { (y, x) } else { (x, y) };
        (
            (TOP_STRIP_ROW + (across - self.top) * self.scale) as f32,
            (along * self.scale) as f32,
        )
    }
}

/// Reads a capture's stream and places each data cell on the camera.
fn build_view(
    view: &mut View,
    capacity: &Capacity,
    grid: &Grid,
    axis: &Axis,
    symbols: &[u8],
    confidence: &[u8],
) {
    codec::read_stream(
        capacity,
        symbols,
        confidence,
        &mut view.stream,
        &mut view.sure,
    );
    let cols = grid.cols as usize;
    view.across.clear();
    view.along.clear();
    for c in 0..capacity.data_cells {
        let (col, row) = (c % cols, c / cols);
        let (across, along) = axis.key(col as f64 + 0.5, (BAND_ROWS as usize + row) as f64 + 0.5);
        view.across.push(across);
        view.along.push(along);
    }
}

/// Builds the current and optional carried views and whitens their per-side
/// streams in `scratch`. Returns `None` if a homography is degenerate.
pub(super) fn prepare_views(request: &TearRequest<'_>, scratch: &mut TearScratch) -> Option<()> {
    let axis = Axis::new(request.homography, request.grid)?;
    let carry_axis = match request.carry {
        Some(c) => Some(Axis::new(&c.homography, request.grid)?),
        None => None,
    };
    build_view(
        &mut scratch.current,
        request.capacity,
        request.grid,
        &axis,
        request.symbols,
        request.confidence,
    );
    for (stream, &seq) in scratch.sides.iter_mut().zip(&request.seqs) {
        stream.clear();
        stream.extend_from_slice(&scratch.current.stream);
        codec::whiten(stream, request.session, seq);
    }
    if let (Some(c), Some(a)) = (request.carry, &carry_axis) {
        build_view(
            &mut scratch.carry,
            request.capacity,
            request.grid,
            a,
            c.symbols,
            c.confidence,
        );
        scratch.carry_stream.clear();
        scratch
            .carry_stream
            .extend_from_slice(&scratch.carry.stream);
        codec::whiten(&mut scratch.carry_stream, request.session, c.seq);
    }
    Some(())
}

/// Places each byte of a view along the normal of a cut slanted by `slant`
/// (its sine and cosine) from the camera's rows. Returns the lowest and
/// highest position of any cell.
fn place(view: &mut View, capacity: &Capacity, slant: (f32, f32)) -> (f32, f32) {
    let (sin, cos) = slant;
    let bits = capacity.bits_per_cell;
    view.lo.clear();
    view.hi.clear();
    let (mut min, mut max) = (f32::INFINITY, f32::NEG_INFINITY);
    for byte in 0..capacity.stream_bytes {
        let cells = byte * 8 / bits..=(byte * 8 + 7) / bits;
        let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
        for (&a, &b) in view.across[cells.clone()].iter().zip(&view.along[cells]) {
            let k = if sin == 0.0 { a } else { a * cos - b * sin };
            lo = if k < lo { k } else { lo };
            hi = if k > hi { k } else { hi };
        }
        min = if lo < min { lo } else { min };
        max = if hi > max { hi } else { max };
        view.lo.push(lo);
        view.hi.push(hi);
    }
    (min, max)
}

/// Whether stream byte `j` of a view lies wholly on `side` of `cut`.
#[inline]
pub(super) fn owns(view: &View, side: usize, j: usize, cut: f32) -> bool {
    if side == 0 {
        view.hi[j] < cut
    } else {
        view.lo[j] >= cut
    }
}

/// The sine and cosine of a slant in degrees.
pub(super) fn slant(degrees: f32) -> (f32, f32) {
    let radians = degrees as f64 * core::f64::consts::PI / 180.0;
    (fmath::sin(radians) as f32, fmath::cos(radians) as f32)
}

/// Places a capture's view, and an earlier capture's when given, along the
/// normal of a cut slanted from the camera's rows by an angle with sine and
/// cosine `slant`. Returns the first cut to try, the span the cuts cover and
/// the steps across it: from `first` to `last` in [`CUT_STEPS`] for a straight
/// cut, and across every cell at the same step, up to [`MAX_CUT_STEPS`], for a
/// slanted one.
pub(super) fn place_views(
    current: &mut View,
    carry: Option<&mut View>,
    capacity: &Capacity,
    slant: (f32, f32),
    first: f32,
    last: f32,
) -> (f32, f32, u32) {
    let (min, max) = place(current, capacity, slant);
    if let Some(view) = carry {
        place(view, capacity, slant);
    }
    if slant.0 == 0.0 {
        return (first, last - first, CUT_STEPS);
    }
    let span = max - min;
    let steps = (span / (last - first) * CUT_STEPS as f32 + 1.0).clamp(1.0, MAX_CUT_STEPS as f32);
    (min, span, steps as u32)
}
