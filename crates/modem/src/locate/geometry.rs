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

//! Quad geometry, clockwise ordering, and projective homography solver.

use crate::fmath::abs;

use super::Ring;

/// A point in image pixels; pixel `(i, j)` covers `[i, i + 1) x [j, j + 1)`.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/// Sorts a short slice the way V8's `Array.prototype.sort` does (a run, then
/// binary insertion), so a comparator that is not a consistent order still
/// gives the order the TypeScript receiver got. Only for fewer than 64 items.
pub fn js_sort_small<T: Copy>(items: &mut [T], compare: impl Fn(&T, &T) -> i32) {
    let n = items.len();
    if n < 2 {
        return;
    }
    let mut run = 2;
    let descending = compare(&items[1], &items[0]) < 0;
    let mut previous = items[1];
    while run < n {
        let order = compare(&items[run], &previous);
        if (descending && order >= 0) || (!descending && order < 0) {
            break;
        }
        previous = items[run];
        run += 1;
    }
    if descending {
        items[..run].reverse();
    }
    for start in run..n {
        let pivot = items[start];
        let (mut left, mut right) = (0, start);
        while left < right {
            let mid = left + ((right - left) >> 1);
            if compare(&pivot, &items[mid]) < 0 {
                right = mid;
            } else {
                left = mid + 1;
            }
        }
        items.copy_within(left..start, left + 1);
        items[left] = pivot;
    }
}

/// Orders four items clockwise on screen (image rows grow downwards), by
/// comparing directions from their mean.
pub(super) fn clockwise<T: Copy>(items: &mut [T; 4], at: impl Fn(&T) -> Point) {
    let mut sx = 0.0;
    let mut sy = 0.0;
    for item in items.iter() {
        sx += at(item).x;
    }
    for item in items.iter() {
        sy += at(item).y;
    }
    let mid = Point {
        x: sx / 4.0,
        y: sy / 4.0,
    };
    let half = |p: Point| -> i32 { i32::from(p.y - mid.y >= 0.0 || (p.y - mid.y).is_nan()) };
    js_sort_small(items, |a, b| {
        let (pa, pb) = (at(a), at(b));
        let (ha, hb) = (half(pa), half(pb));
        if ha != hb {
            return ha - hb;
        }
        let cross = (pa.x - mid.x) * (pb.y - mid.y) - (pa.y - mid.y) * (pb.x - mid.x);
        if cross > 0.0 {
            -1
        } else if cross < 0.0 {
            1
        } else {
            0
        }
    });
}

/// Area of the convex quadrilateral through four points, or 0 when they are
/// not in convex position.
pub(super) fn quad_span(points: [Point; 4]) -> f64 {
    let mut sorted = points;
    clockwise(&mut sorted, |p| *p);
    let mut area = 0.0;
    for i in 0..4 {
        let p = sorted[i];
        let q = sorted[(i + 1) % 4];
        let r = sorted[(i + 2) % 4];
        let turn = (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
        if turn <= 0.0 {
            return 0.0;
        }
        area += p.x * q.y - q.x * p.y;
    }
    abs(area) / 2.0
}

/// Among the ring candidates, the four of similar size that span the most area.
pub(super) fn best_quad(rings: &mut [Ring]) -> Option<[Ring; 4]> {
    rings.sort_by_key(|ring| core::cmp::Reverse(ring.area));
    let pool = &rings[..rings.len().min(40)];
    let n = pool.len();
    let mut best = None;
    let mut best_span = 0.0;
    let similar = |big: &Ring, small: &Ring| big.area as f64 <= 1.7 * small.area as f64;
    for a in 0..n {
        for b in a + 1..n {
            if !similar(&pool[a], &pool[b]) {
                break;
            }
            for c in b + 1..n {
                if !similar(&pool[a], &pool[c]) {
                    break;
                }
                for d in c + 1..n {
                    if !similar(&pool[a], &pool[d]) {
                        break;
                    }
                    let quad = [pool[a], pool[b], pool[c], pool[d]];
                    let span = quad_span(quad.map(|q| q.centre));
                    if span > best_span {
                        best_span = span;
                        best = Some(quad);
                    }
                }
            }
        }
    }
    best
}

/// Solves the projective map from cell coordinates to image pixels through
/// four point pairs: `h0..h7, 1`, row-major. `None` when the points are degenerate.
pub fn solve_homography(source: &[(f64, f64); 4], target: &[Point; 4]) -> Option<[f64; 9]> {
    let mut a = [[0f64; 9]; 8];
    for (pair, (&(u, v), &Point { x, y })) in
        a.chunks_exact_mut(2).zip(source.iter().zip(target.iter()))
    {
        pair[0] = [u, v, 1.0, 0.0, 0.0, 0.0, -u * x, -v * x, x];
        pair[1] = [0.0, 0.0, 0.0, u, v, 1.0, -u * y, -v * y, y];
    }
    for col in 0..8 {
        let mut pivot = col;
        for (offset, row) in a[col + 1..].iter().enumerate() {
            if abs(row[col]) > abs(a[pivot][col]) {
                pivot = col + 1 + offset;
            }
        }
        if abs(a[pivot][col]) < 1e-12 {
            return None;
        }
        a.swap(col, pivot);
        let pivot_row = a[col];
        let pivot_val = pivot_row[col];
        for (r, row) in a.iter_mut().enumerate() {
            if r == col {
                continue;
            }
            let factor = row[col] / pivot_val;
            for (cell, &p) in row[col..].iter_mut().zip(&pivot_row[col..]) {
                *cell -= factor * p;
            }
        }
    }
    let mut h = [0f64; 9];
    for (i, (slot, row)) in h.iter_mut().zip(a.iter()).enumerate() {
        *slot = row[8] / row[i];
    }
    h[8] = 1.0;
    Some(h)
}
