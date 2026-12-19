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

//! Otsu thresholding, 4-connected dark component labelling, spatial bucket
//! indexing, and ring candidate collection.

use alloc::vec::Vec;

use crate::fmath::sqrt;

use super::{Point, Ring, Scratch};

#[derive(Clone, Copy, Debug)]
pub struct Blob {
    pub(super) area: u32,
    pub(super) sum_x: f64,
    pub(super) sum_y: f64,
    pub(super) min_x: u32,
    pub(super) max_x: u32,
    pub(super) min_y: u32,
    pub(super) max_y: u32,
}

/// Side, in pixels, of the squares blob centres are filed under for the core search.
const BUCKET: f64 = 32.0;

/// Blob centres filed in [`BUCKET`]-pixel squares, so a ring looks for its core
/// only among the blobs near it instead of among every blob in the image (#1161:
/// on a 4K capture of random data that loop was most of a whole-image search,
/// and minutes on a frame of pixel noise).
#[derive(Default)]
pub(super) struct BucketIndex {
    cols: usize,
    rows: usize,
    /// Where each square's blobs start in `items`; one more entry than squares.
    start: Vec<u32>,
    /// Blob indices, square by square, each square's in ascending order.
    items: Vec<u32>,
    /// Next free slot per square while filing.
    fill: Vec<u32>,
}

impl BucketIndex {
    /// The square a point falls in, clamped to the grid.
    fn square(&self, x: f64, y: f64) -> (usize, usize) {
        // `as usize` truncates and saturates: below zero and NaN give 0.
        let bx = ((x / BUCKET) as usize).min(self.cols - 1);
        let by = ((y / BUCKET) as usize).min(self.rows - 1);
        (bx, by)
    }

    /// Files every centre.
    fn build(&mut self, centres: &[(f64, f64)]) {
        let (mut max_x, mut max_y) = (0.0f64, 0.0f64);
        for &(x, y) in centres {
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
        self.cols = (max_x / BUCKET) as usize + 1;
        self.rows = (max_y / BUCKET) as usize + 1;
        let squares = self.cols * self.rows;
        self.start.clear();
        self.start.resize(squares + 1, 0);
        for &(x, y) in centres {
            let (bx, by) = self.square(x, y);
            self.start[by * self.cols + bx + 1] += 1;
        }
        for i in 0..squares {
            self.start[i + 1] += self.start[i];
        }
        self.fill.clear();
        self.fill.extend_from_slice(&self.start[..squares]);
        self.items.clear();
        self.items.resize(centres.len(), 0);
        for (i, &(x, y)) in centres.iter().enumerate() {
            let (bx, by) = self.square(x, y);
            let slot = &mut self.fill[by * self.cols + bx];
            self.items[*slot as usize] = i as u32;
            *slot += 1;
        }
    }

    /// Calls `visit` with the index of every blob whose centre is within `reach` of
    /// (`cx`, `cy`) on both axes, and with others near it, in no particular order.
    fn near(&self, cx: f64, cy: f64, reach: f64, mut visit: impl FnMut(usize)) {
        // A pixel of slack on each side, so rounding in the comparison below cannot
        // drop a blob the full scan would have taken.
        let (bx0, by0) = self.square(cx - reach - 1.0, cy - reach - 1.0);
        let (bx1, by1) = self.square(cx + reach + 1.0, cy + reach + 1.0);
        for by in by0..=by1 {
            let row = by * self.cols;
            let from = self.start[row + bx0] as usize;
            let to = self.start[row + bx1 + 1] as usize;
            for &i in &self.items[from..to] {
                visit(i as usize);
            }
        }
    }
}

pub(super) fn otsu_threshold(luma: &[u8]) -> u32 {
    let mut hist = [0u32; 256];
    for &v in luma {
        hist[v as usize] += 1;
    }
    otsu_of(&hist)
}

/// Otsu's threshold of a luma histogram.
pub(super) fn otsu_of(hist: &[u32; 256]) -> u32 {
    let mut total = 0f64;
    let mut sum_all = 0f64;
    for (i, &h) in hist.iter().enumerate() {
        total += h as f64;
        sum_all += (i as u64 * h as u64) as f64;
    }
    let mut weight_back = 0f64;
    let mut sum_back = 0f64;
    let mut best = -1f64;
    let mut threshold = 127;
    for (t, &h) in hist.iter().enumerate() {
        weight_back += h as f64;
        if weight_back == 0.0 {
            continue;
        }
        let weight_front = total - weight_back;
        if weight_front == 0.0 {
            break;
        }
        sum_back += (t as u64 * h as u64) as f64;
        let mean_back = sum_back / weight_back;
        let mean_front = (sum_all - sum_back) / weight_front;
        let between =
            weight_back * weight_front * (mean_back - mean_front) * (mean_back - mean_front);
        if between > best {
            best = between;
            threshold = t as u32;
        }
    }
    threshold
}

/// A horizontal run of dark pixels `[x0, x1)` in row `y`, and the run it is joined to.
#[derive(Clone, Copy, Debug)]
pub(super) struct Run {
    pub(super) x0: u32,
    pub(super) x1: u32,
    pub(super) y: u32,
    pub(super) parent: u32,
}

/// The root of a run's component, halving the path on the way.
fn root(runs: &mut [Run], mut at: u32) -> u32 {
    while runs[at as usize].parent != at {
        let parent = runs[at as usize].parent;
        let grand = runs[parent as usize].parent;
        runs[at as usize].parent = grand;
        at = grand;
    }
    at
}

/// Joins two components; the root is the run that comes first in raster order.
fn join(runs: &mut [Run], a: u32, b: u32) {
    let (ra, rb) = (root(runs, a), root(runs, b));
    if ra < rb {
        runs[rb as usize].parent = ra;
    } else if rb < ra {
        runs[ra as usize].parent = rb;
    }
}

/// The 4-connected components of the pixels at or below `threshold`, in the
/// raster order of their first pixel, by runs and union-find. The centre sums
/// are sums of halves far below 2^53, so they are exact in any order.
pub(super) fn label_dark(scratch: &mut Scratch, width: usize, height: usize, threshold: u8) {
    let Scratch {
        luma,
        runs,
        ids,
        blobs,
        ..
    } = scratch;
    runs.clear();
    blobs.clear();
    let mut previous = 0..0;
    for y in 0..height {
        let row = &luma[y * width..(y + 1) * width];
        let first = runs.len();
        let mut x = 0;
        while x < width {
            if row[x] > threshold {
                x += 1;
                continue;
            }
            let x0 = x;
            while x < width && row[x] <= threshold {
                x += 1;
            }
            let index = runs.len() as u32;
            runs.push(Run {
                x0: x0 as u32,
                x1: x as u32,
                y: y as u32,
                parent: index,
            });
        }
        // Join each run to the runs above that share a column.
        let mut above = previous.start;
        for at in first..runs.len() {
            let (x0, x1) = (runs[at].x0, runs[at].x1);
            while above < previous.end && runs[above].x1 <= x0 {
                above += 1;
            }
            let mut k = above;
            while k < previous.end && runs[k].x0 < x1 {
                join(runs, at as u32, k as u32);
                k += 1;
            }
        }
        previous = first..runs.len();
    }
    // A root is the first run of its component, so after this every run points at its root.
    for at in 0..runs.len() {
        runs[at].parent = root(runs, at as u32);
    }
    // A run that is its own root starts a component; components come out in raster order.
    ids.clear();
    ids.resize(runs.len(), 0);
    for at in 0..runs.len() {
        let Run { x0, x1, y, parent } = runs[at];
        let len = x1 - x0;
        if parent as usize == at {
            ids[at] = blobs.len() as u32;
            blobs.push(Blob {
                area: 0,
                sum_x: 0.0,
                sum_y: 0.0,
                min_x: x0,
                max_x: x1 - 1,
                min_y: y,
                max_y: y,
            });
        }
        let blob = &mut blobs[ids[parent as usize] as usize];
        blob.area += len;
        blob.sum_x += (len as f64) * (x0 + x1) as f64 / 2.0;
        blob.sum_y += (len as f64) * (y as f64 + 0.5);
        blob.min_x = blob.min_x.min(x0);
        blob.max_x = blob.max_x.max(x1 - 1);
        blob.max_y = blob.max_y.max(y);
    }
}

/// Checks whether a dark blob's bounding box and fill ratio match a fiducial ring.
fn passes_ring_shape(blob: &Blob, w: u32, h: u32, relaxed: bool) -> bool {
    if blob.area < 20 || w < 8 || h < 8 || w > 2 * h || h > 2 * w {
        return false;
    }
    let area = blob.area as f64;
    let fill = area / (w * h) as f64;
    if relaxed {
        // A ring thinned by a low threshold fills less of its box.
        return (0.05..=0.75).contains(&fill);
    }
    if !(0.15..=0.75).contains(&fill) {
        return false;
    }
    // A ring is 24 cells and spans 7 to 10 cells whichever way it is turned.
    let cell = sqrt(area / 24.0);
    let (wf, hf) = (w as f64, h as f64);
    wf >= 6.2 * cell && hf >= 6.2 * cell && wf <= 11.0 * cell && hf <= 11.0 * cell
}

/// Parameters for locating a ring candidate's nearest core blob.
struct CoreSearch {
    index: usize,
    cx: f64,
    cy: f64,
    area: f64,
    reach: f64,
}

/// Finds the area of the nearest core blob within `search.reach` of a ring candidate.
fn find_nearest_core(
    blobs: &[Blob],
    centres: &[(f64, f64)],
    buckets: &BucketIndex,
    search: &CoreSearch,
) -> Option<u32> {
    let mut core_area = 0;
    let mut core_found = false;
    let mut nearest = f64::INFINITY;
    let mut nearest_index = usize::MAX;
    // A square distance this far above the reach's square has a root at or above the
    // reach whatever the rounding, so the root need not be taken.
    let far = search.reach * search.reach * (1.0 + 1e-9);
    // Only blobs filed near the ring can be within the reach. The squares are visited
    // out of index order, so a tie goes to the lower index, as it did in a scan of
    // every blob in order: the core, and so the result, is the same.
    buckets.near(search.cx, search.cy, search.reach, |other_index| {
        let other = &blobs[other_index];
        let other_area = other.area as f64;
        if other_index == search.index
            || other_area >= search.area * 0.7
            || other_area < 0.03 * search.area
        {
            return;
        }
        let (ox, oy) = centres[other_index];
        let dx = ox - search.cx;
        let dy = oy - search.cy;
        let square = dx * dx + dy * dy;
        if square > far {
            return;
        }
        let distance = sqrt(square);
        if distance < search.reach
            && (distance < nearest || (distance == nearest && other_index < nearest_index))
        {
            nearest = distance;
            nearest_index = other_index;
            core_area = other.area;
            core_found = true;
        }
    });
    core_found.then_some(core_area)
}

/// Puts every dark component that looks like a fiducial ring, with a smaller
/// component near its centre for a core, in `scratch.rings`.
pub(super) fn collect_rings(scratch: &mut Scratch) {
    collect_rings_with(scratch, false);
}

/// [`collect_rings`]; `relaxed` keeps any ring-like shape with a core, without
/// the tests that size a ring by its area (see `locate_fiducials_strict`).
pub(super) fn collect_rings_with(scratch: &mut Scratch, relaxed: bool) {
    let Scratch {
        blobs,
        rings,
        centres,
        buckets,
        ..
    } = scratch;
    rings.clear();
    // Each blob's centre, computed once with the same division the search uses.
    centres.clear();
    centres.extend(blobs.iter().map(|b| {
        let area = b.area as f64;
        (b.sum_x / area, b.sum_y / area)
    }));
    buckets.build(centres);
    for (index, blob) in blobs.iter().enumerate() {
        let w = blob.max_x - blob.min_x + 1;
        let h = blob.max_y - blob.min_y + 1;
        if !passes_ring_shape(blob, w, h, relaxed) {
            continue;
        }
        let area = blob.area as f64;
        let cx = blob.sum_x / area;
        let cy = blob.sum_y / area;
        let search = CoreSearch {
            index,
            cx,
            cy,
            area,
            reach: 0.2 * w.max(h) as f64,
        };
        let Some(core_area) = find_nearest_core(blobs, centres, buckets, &search) else {
            continue;
        };
        rings.push(Ring {
            centre: Point { x: cx, y: cy },
            area: blob.area,
            core_area,
            blob: index as u32,
        });
    }
}
