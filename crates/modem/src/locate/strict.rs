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

//! Strict multi-stage fiducial search (ADR 0047): alternate thresholds, quad
//! completion, and verified-quad selection.

use crate::fmath::sqrt;

use super::geometry::{clockwise, quad_span};
use super::label::{collect_rings_with, label_dark, otsu_of};
use super::ring_check::{
    add_verified, check_ring, ring_gap_offsets, turns, verify_cores, verify_rings, Check, Turn,
    Verified, CORE_SCALE_STEP, MIN_CORE_CELL,
};
use super::{Fiducials, Point, Ring, Scratch};

/// Most rings, fewest disagreements first, the strict search picks four from.
const STRICT_POOL: usize = 24;
/// Most times the biggest of four verified rings may outsize the smallest. The
/// far side of a screen seen at an angle is smaller along both axes: with the far
/// edge 25% shorter than the near one, its rings have about 0.75^3 of the area,
/// and a threshold thins small rings more than big ones.
const STRICT_AREA_RATIO: f64 = 4.0;
/// Fraction of the longer of its two edges the fourth fiducial is looked for
/// within, around where a parallelogram through the other three puts it: the
/// far corner of a screen seen at an angle sits short of that.
const COMPLETION_REACH: f64 = 0.2;
/// Least luma step between a candidate core and the light ring around it in the
/// completion search's quick test.
const COMPLETION_CONTRAST: u32 = 24;

/// The whole-image search again, for a frame whose four rings
/// `locate_fiducials` chose did not give a header (#1161, ADR 0047). On a large
/// grid, random data forms dark components that pass the ring test, often bigger
/// than the fiducials; a dark surround can pull the threshold low enough to thin
/// the real rings out of it; and on a screen seen at an angle the far rings are
/// much smaller than the near ones. Here every candidate must match the
/// fiducial pattern cell by cell (`check_ring`), which those data rings do not.
/// Rings that pass are kept from stage to stage, and after each stage the best
/// four (`best_strict_quad`) go to `reads`, which says whether they give a
/// frame. The stages, each only when the ones before gave none:
///
/// 1. the candidates `locate_fiducials` collected;
/// 2. candidates collected again by shape alone, without the size test;
/// 3. small dark components with a light ring around them, as the cores of
///    fiducials whose own ring merged with its surround (a blurred far ring,
///    grey, touching the bezel or the data), each checked at a few cell sizes
///    (`verify_cores`);
/// 4. stages 2 and 3 again under two other thresholds: Otsu's over everything
///    but the largest dark component that touches the image's edge (the bezel,
///    [`screen_threshold`]), and Otsu's over the pixels lighter than the first
///    threshold ([`upper_threshold`]);
/// 5. stage 3 again under a threshold where it could not run before for want of
///    a verified ring to size the cores by;
/// 6. the fourth fiducial, when three verified rings read as three different
///    fiducials, looked for around where they put it ([`complete_quad`]).
///
/// Runs on the scratch `locate_fiducials` left, so it must follow it on the
/// same image. The four that `reads` accepted, or `None`.
pub fn locate_fiducials_strict(
    scratch: &mut Scratch,
    mut reads: impl FnMut(&Fiducials) -> bool,
) -> Option<Fiducials> {
    let turns = turns();
    scratch.verified.clear();
    let mut last: Option<Fiducials> = None;
    let mut attempt = |scratch: &mut Scratch| -> Option<Fiducials> {
        let found = choose_strict(scratch)?;
        if last == Some(found) {
            return None;
        }
        last = Some(found);
        reads(&found).then_some(found)
    };
    let (width, height) = (scratch.width, scratch.height);
    let original = scratch.threshold;
    // The other thresholds, worked out before the first labelling is replaced.
    let others = [screen_threshold(scratch), upper_threshold(scratch)];
    verify_rings(scratch, &turns);
    if let Some(found) = attempt(scratch) {
        return Some(found);
    }
    let mut tried = [original; 3];
    let mut cores_skipped = [false; 3];
    for (k, threshold) in core::iter::once(Some(original)).chain(others).enumerate() {
        let Some(threshold) = threshold else {
            continue;
        };
        if k > 0 {
            if tried[..k].contains(&threshold) {
                continue;
            }
            scratch.threshold = threshold;
            label_dark(scratch, width, height, threshold);
        }
        tried[k] = threshold;
        collect_rings_with(scratch, true);
        verify_rings(scratch, &turns);
        if let Some(found) = attempt(scratch) {
            return Some(found);
        }
        cores_skipped[k] = !verify_cores(scratch, &turns);
        if let Some(found) = attempt(scratch) {
            return Some(found);
        }
    }
    // A labelling where stage 3 found no verified ring to size cores by may hold the
    // cores of the far rings (a lower threshold keeps a grey ring and the light ring
    // inside it apart): now that a later labelling verified a ring, look again.
    if scratch.verified.is_empty() {
        return None;
    }
    for k in 0..3 {
        if !cores_skipped[k] || tried[..k].contains(&tried[k]) {
            continue;
        }
        scratch.threshold = tried[k];
        label_dark(scratch, width, height, tried[k]);
        verify_cores(scratch, &turns);
        if let Some(found) = attempt(scratch) {
            return Some(found);
        }
    }
    complete_quad(scratch, &turns);
    attempt(scratch)
}

/// Otsu's threshold over the pixels lighter than the whole-image threshold: it
/// splits a screen's light cells from its grey ones, such as the rings and cores
/// of far, blurred fiducials, which a dark surround leaves on the light side of
/// the first threshold. `None` when too few pixels are lighter.
fn upper_threshold(scratch: &Scratch) -> Option<u8> {
    let mut hist = [0u32; 256];
    for &v in scratch.luma.iter() {
        if v > scratch.threshold {
            hist[v as usize] += 1;
        }
    }
    let count: u32 = hist.iter().sum();
    if (count as usize) < scratch.luma.len() / 16 {
        return None;
    }
    Some(otsu_of(&hist) as u8)
}

/// Otsu's threshold over the pixels outside the largest dark component that
/// touches the image's edge, from the labelling `locate_fiducials` left;
/// `None` when no dark component touches the edge.
fn screen_threshold(scratch: &Scratch) -> Option<u8> {
    let (width, height) = (scratch.width, scratch.height);
    let mut surround = None;
    let mut biggest = 0;
    for (i, b) in scratch.blobs.iter().enumerate() {
        let edge = b.min_x == 0
            || b.min_y == 0
            || b.max_x as usize == width - 1
            || b.max_y as usize == height - 1;
        if edge && b.area > biggest {
            biggest = b.area;
            surround = Some(i as u32);
        }
    }
    let surround = surround?;
    let mut hist = [0u32; 256];
    for &v in scratch.luma.iter() {
        hist[v as usize] += 1;
    }
    for run in scratch.runs.iter() {
        if scratch.ids[run.parent as usize] != surround {
            continue;
        }
        let row = run.y as usize * width;
        for &v in &scratch.luma[row + run.x0 as usize..row + run.x1 as usize] {
            hist[v as usize] -= 1;
        }
    }
    Some(otsu_of(&hist) as u8)
}

/// Searches the completion window around `predicted` across cell sizes in
/// `cell_range`, returning the best candidate `(check, centre, cell_size)`.
fn search_completion_window(
    scratch: &Scratch,
    turns: &[Turn],
    predicted: Point,
    reach: f64,
    cell_range: (f64, f64),
    step: f64,
) -> Option<(Check, Point, f64)> {
    let (width, height) = (scratch.width, scratch.height);
    let luma = |x: f64, y: f64| -> u32 {
        if x < 0.0 || y < 0.0 || x >= width as f64 || y >= height as f64 {
            255
        } else {
            scratch.luma[y as usize * width + x as usize] as u32
        }
    };
    let (low, high) = cell_range;
    let mut best: Option<(Check, Point, f64)> = None;
    let mut y = predicted.y - reach;
    while y <= predicted.y + reach {
        let mut x = predicted.x - reach;
        while x <= predicted.x + reach {
            let centre = Point { x, y };
            let middle = luma(x, y);
            let mut cell = low;
            while cell <= high {
                let size = cell;
                cell *= CORE_SCALE_STEP;
                if !ring_gap_offsets(size)
                    .iter()
                    .all(|&(dx, dy)| luma(x + dx, y + dy) >= middle + COMPLETION_CONTRAST)
                {
                    continue;
                }
                let shape = [size, 0.0, 0.0, size];
                if let Some(check) = check_ring(scratch, centre, &shape, turns) {
                    if best.is_none_or(|b| check.misses < b.0.misses) {
                        best = Some((check, centre, size));
                    }
                }
            }
            x += step;
        }
        y += step;
    }
    best
}

/// Refines a completed fiducial's centre to the centroid of its dark core
/// pixels within 1.5 cells, returning `(centre, core_area)`.
fn refine_core_centre(
    scratch: &Scratch,
    mut centre: Point,
    size: f64,
    threshold: u8,
) -> (Point, u32) {
    let (width, height) = (scratch.width, scratch.height);
    // The core's dark pixels within one and a half cells: every core is symmetric under a
    // half turn, so their centroid is the fiducial's centre. A few rounds, since the
    // window moves with the estimate.
    let radius = 1.5 * size;
    let mut core_area = 0;
    for _ in 0..3 {
        let (mut n, mut sx, mut sy) = (0u32, 0.0, 0.0);
        let x0 = (centre.x - radius).max(0.0) as usize;
        let y0 = (centre.y - radius).max(0.0) as usize;
        let x1 = ((centre.x + radius).max(0.0) as usize + 1).min(width);
        let y1 = ((centre.y + radius).max(0.0) as usize + 1).min(height);
        for py in y0..y1 {
            for px in x0..x1 {
                let (cx, cy) = (px as f64 + 0.5, py as f64 + 0.5);
                let (dx, dy) = (cx - centre.x, cy - centre.y);
                if dx * dx + dy * dy <= radius * radius
                    && scratch.luma[py * width + px] <= threshold
                {
                    n += 1;
                    sx += cx;
                    sy += cy;
                }
            }
        }
        if n == 0 {
            break;
        }
        core_area = n;
        centre = Point {
            x: sx / n as f64,
            y: sy / n as f64,
        };
    }
    (centre, core_area)
}

/// Stage 6 of [`locate_fiducials_strict`]: when three verified rings read as
/// three different fiducials, the fourth is looked for in a window around where
/// a parallelogram through them puts it, at every position on a grid of a third
/// of a cell and at cell sizes between its two neighbours', with the cell-by-cell
/// check (`check_ring`) and its own threshold rather than a labelling, which
/// a far, blurred fiducial can fall through (a grey core that merges with its
/// ring under every global threshold). A quick test first: the light ring two
/// cells out must be lighter than the centre in eight directions. The centre
/// found is then refined to the centroid of the core's dark pixels. Adds what it
/// finds to `scratch.verified`.
fn complete_quad(scratch: &mut Scratch, turns: &[Turn]) {
    // The verified ring with the fewest disagreements for each fiducial.
    let mut known: [Option<Verified>; 4] = [None; 4];
    for v in scratch.verified.iter() {
        let slot = &mut known[v.core as usize];
        if slot.is_none_or(|k| v.misses < k.misses) {
            *slot = Some(*v);
        }
    }
    if known.iter().filter(|k| k.is_some()).count() != 3 {
        return;
    }
    let Some(missing) = known.iter().position(|k| k.is_none()) else {
        return;
    };
    // Fiducials 0 and 3, and 1 and 2, are opposite corners.
    let opposite = 3 - missing;
    let neighbours: [usize; 2] = match missing {
        0 | 3 => [1, 2],
        _ => [0, 3],
    };
    let (Some(o), Some(a), Some(b)) = (known[opposite], known[neighbours[0]], known[neighbours[1]])
    else {
        return;
    };
    let (o, a, b) = (o.ring.centre, a.ring, b.ring);
    let predicted = Point {
        x: a.centre.x + b.centre.x - o.x,
        y: a.centre.y + b.centre.y - o.y,
    };
    let edge = |p: Point| sqrt((p.x - o.x) * (p.x - o.x) + (p.y - o.y) * (p.y - o.y));
    let reach = COMPLETION_REACH * edge(a.centre).max(edge(b.centre));
    let (cell_a, cell_b) = (sqrt(a.area as f64 / 24.0), sqrt(b.area as f64 / 24.0));
    let low = (0.7 * cell_a.min(cell_b)).max(MIN_CORE_CELL);
    let high = 1.15 * cell_a.max(cell_b);
    let step = (low / 3.0).max(1.0);
    let Some((check, centre, size)) =
        search_completion_window(scratch, turns, predicted, reach, (low, high), step)
    else {
        return;
    };
    if check.core != missing as u32 {
        return;
    }
    let (centre, core_area) = refine_core_centre(scratch, centre, size, check.threshold);
    let ring = Ring {
        centre,
        area: (24.0 * size * size) as u32,
        core_area,
        blob: u32::MAX,
    };
    add_verified(
        &mut scratch.verified,
        Verified {
            ring,
            misses: check.misses,
            core: check.core,
        },
    );
}

/// Picks four of the verified rings (see [`best_strict_quad`]) and numbers them.
fn choose_strict(scratch: &mut Scratch) -> Option<Fiducials> {
    let mut pool = core::mem::take(&mut scratch.pool);
    pool.clear();
    pool.extend_from_slice(&scratch.verified);
    // Fewest disagreements first; a stable sort keeps the order they were found in among equals.
    pool.sort_by_key(|v| v.misses);
    pool.truncate(STRICT_POOL);
    let chosen = best_strict_quad(&pool);
    scratch.pool = pool;
    let (mut group, distinct) = chosen?;
    clockwise(&mut group, |g| g.ring.centre);
    // Number from the ring whose core reads as fiducial 0, or else, as
    // `locate_fiducials` does, from the biggest core. `read_frame` tries all
    // four numberings either way.
    let mut first = 0;
    for i in 1..4 {
        let better = if distinct {
            group[i].core < group[first].core
        } else {
            group[i].ring.core_area > group[first].ring.core_area
        };
        if better {
            first = i;
        }
    }
    let mut out = Fiducials::default();
    for i in 0..4 {
        let ring = group[(first + i) % 4].ring;
        out.points[i] = ring.centre;
        out.core_areas[i] = ring.core_area;
    }
    Some(out)
}

/// Whether four verified rings read as the four different fiducials, in the
/// frame's order around the quad (top-left, top-right, bottom-right,
/// bottom-left, either way round, so a mirrored picture also counts).
fn in_layout(mut group: [Verified; 4]) -> bool {
    clockwise(&mut group, |g| g.ring.centre);
    let cores = group.map(|g| g.core);
    let Some(start) = cores.iter().position(|&c| c == 0) else {
        return false;
    };
    let turned = [0, 1, 2, 3].map(|i| cores[(start + i) % 4]);
    turned == [0, 1, 3, 2] || turned == [0, 2, 3, 1]
}

/// Among verified rings, the four whose cores read as the four fiducials in the
/// frame's layout ([`in_layout`]), or failing that any four of similar size
/// (within [`STRICT_AREA_RATIO`]), that span the most area, and whether they
/// were in layout.
fn best_strict_quad(verified: &[Verified]) -> Option<([Verified; 4], bool)> {
    let n = verified.len();
    let mut best: Option<([usize; 4], bool, f64)> = None;
    for a in 0..n {
        for b in a + 1..n {
            for c in b + 1..n {
                for d in c + 1..n {
                    let pick = [a, b, c, d];
                    let distinct = in_layout(pick.map(|i| verified[i]));
                    // Four rings whose cores sit where the frame puts them need no size test;
                    // others must be of similar size.
                    let areas = pick.map(|i| verified[i].ring.area);
                    let lo = areas.iter().copied().min().unwrap_or(0);
                    let hi = areas.iter().copied().max().unwrap_or(0);
                    if !distinct && hi as f64 > STRICT_AREA_RATIO * lo as f64 {
                        continue;
                    }
                    let span = quad_span(pick.map(|i| verified[i].ring.centre));
                    if span <= 0.0 {
                        continue;
                    }
                    let better = match best {
                        None => true,
                        Some((_, best_distinct, best_span)) => {
                            (distinct && !best_distinct)
                                || (distinct == best_distinct && span > best_span)
                        }
                    };
                    if better {
                        best = Some((pick, distinct, span));
                    }
                }
            }
        }
    }
    best.map(|(pick, distinct, _)| (pick.map(|i| verified[i]), distinct))
}
