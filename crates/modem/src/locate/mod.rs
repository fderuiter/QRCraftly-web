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

//! Finding the four corner fiducials (dark rings with a hollow centre and a
//! dark core whose area tells which corner is which), and the projective map
//! from cell coordinates to pixels.
//!
//! Integer work (the Otsu threshold, labelling) and `f64` arithmetic in the
//! order the TypeScript receiver used, so the centres are the same bits.

mod geometry;
mod label;
mod ring_check;
mod strict;
#[cfg(test)]
mod tests;

use alloc::vec::Vec;

use crate::colour::luma;
use crate::Image;

pub use geometry::{js_sort_small, solve_homography, Point};
pub use label::Blob;
pub use strict::locate_fiducials_strict;

use geometry::{best_quad, clockwise};
use label::{collect_rings, label_dark, otsu_threshold, BucketIndex, Run};
use ring_check::Verified;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Ring {
    centre: Point,
    area: u32,
    core_area: u32,
    /// The ring's dark component in `Scratch::blobs`.
    blob: u32,
}

/// Four fiducial centres, clockwise on screen, the one with the biggest core
/// first, and the core areas in the same order.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Fiducials {
    pub points: [Point; 4],
    pub core_areas: [u32; 4],
}

/// Buffers the search reuses from frame to frame.
#[derive(Default)]
pub struct Scratch {
    luma: Vec<u8>,
    runs: Vec<Run>,
    ids: Vec<u32>,
    blobs: Vec<Blob>,
    centres: Vec<(f64, f64)>,
    rings: Vec<Ring>,
    /// The blob centres filed by square (see [`BucketIndex`]).
    buckets: BucketIndex,
    /// The threshold and image size of the last whole-image labelling, for
    /// [`locate_fiducials_strict`].
    threshold: u8,
    width: usize,
    height: usize,
    /// Rings that passed `check_ring`, over every stage of the strict search.
    verified: Vec<Verified>,
    /// The verified rings a stage picks four from.
    pool: Vec<Verified>,
    /// Per ring, the map from cells to pixels its outline gives.
    shapes: Vec<Option<[f64; 4]>>,
    /// Per ring, pixel count and first and second moments while they are summed.
    moments: Vec<[f64; 6]>,
    /// Per blob, the ring it is, or `u32::MAX`.
    ring_of: Vec<u32>,
}

/// Finds the four corner fiducials, or `None` when four similar rings are not found.
pub fn locate_fiducials(image: &Image, scratch: &mut Scratch) -> Option<Fiducials> {
    let (width, height) = (image.width, image.height);
    scratch.luma.clear();
    scratch.luma.extend(
        image
            .data
            .chunks_exact(4)
            .map(|px| luma(px[0] as u32, px[1] as u32, px[2] as u32) as u8),
    );
    let threshold = otsu_threshold(&scratch.luma) as u8;
    scratch.threshold = threshold;
    scratch.width = width;
    scratch.height = height;
    label_dark(scratch, width, height, threshold);
    collect_rings(scratch);
    let rings = &mut scratch.rings;
    let mut group = best_quad(rings)?;
    clockwise(&mut group, |c| c.centre);
    let mut first = 0;
    for i in 1..4 {
        if group[i].core_area > group[first].core_area {
            first = i;
        }
    }
    let mut out = Fiducials::default();
    for i in 0..4 {
        let ring = group[(first + i) % 4];
        out.points[i] = ring.centre;
        out.core_areas[i] = ring.core_area;
    }
    Some(out)
}

/// Smallest window side, in pixels, a tracked search accepts.
const MIN_WINDOW: usize = 16;

/// Finds one fiducial inside the `radius`-pixel square around `p`.
fn track_one(image: &Image, scratch: &mut Scratch, p: Point, radius: f64) -> Option<(Point, u32)> {
    if !p.x.is_finite() || !p.y.is_finite() {
        return None;
    }
    let span = |centre: f64, size: usize| -> (usize, usize) {
        let low = (centre - radius).max(0.0).min(size as f64) as usize;
        // One past the truncation covers the ceiling without `std`.
        let high = ((centre + radius).max(0.0).min(size as f64) as usize + 1).min(size);
        (low, high)
    };
    let (x0, x1) = span(p.x, image.width);
    let (y0, y1) = span(p.y, image.height);
    if x1 < x0 + MIN_WINDOW || y1 < y0 + MIN_WINDOW {
        return None;
    }
    let w = x1 - x0;
    scratch.luma.clear();
    for y in y0..y1 {
        let row = &image.data[(y * image.width + x0) * 4..(y * image.width + x1) * 4];
        scratch.luma.extend(
            row.chunks_exact(4)
                .map(|px| luma(px[0] as u32, px[1] as u32, px[2] as u32) as u8),
        );
    }
    let threshold = otsu_threshold(&scratch.luma) as u8;
    label_dark(scratch, w, y1 - y0, threshold);
    collect_rings(scratch);
    let local = Point {
        x: p.x - x0 as f64,
        y: p.y - y0 as f64,
    };
    let square = |r: &Ring| {
        let (dx, dy) = (r.centre.x - local.x, r.centre.y - local.y);
        dx * dx + dy * dy
    };
    let mut best: Option<&Ring> = None;
    for ring in scratch.rings.iter() {
        if best.is_none_or(|b| square(ring) < square(b)) {
            best = Some(ring);
        }
    }
    let ring = best.filter(|r| square(r) <= radius * radius)?;
    Some((
        Point {
            x: ring.centre.x + x0 as f64,
            y: ring.centre.y + y0 as f64,
        },
        ring.core_area,
    ))
}

/// Finds the four fiducials again near their centres in an earlier frame
/// (#1161): each is searched for only in the square of `radius` pixels around
/// its old centre, so a receiver that has locked on to a frame does not label
/// the whole image again. The numbering of `previous` is kept. `None` when a
/// window is off the image or holds no ring; the caller then searches the
/// whole frame with [`locate_fiducials`].
pub fn track_fiducials(
    image: &Image,
    scratch: &mut Scratch,
    previous: &Fiducials,
    radius: f64,
) -> Option<Fiducials> {
    // Also refuses a radius that is not a number.
    if radius.is_nan() || radius < MIN_WINDOW as f64 / 2.0 {
        return None;
    }
    let mut out = Fiducials::default();
    for (i, &p) in previous.points.iter().enumerate() {
        let (point, core_area) = track_one(image, scratch, p, radius)?;
        out.points[i] = point;
        out.core_areas[i] = core_area;
    }
    Some(out)
}
