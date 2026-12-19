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

use alloc::vec::Vec;

use crate::fmath::{cos, sin, sqrt};
use crate::Image;

use super::label::{collect_rings, label_dark};
use super::ring_check::{
    check_ring, fiducial_dark, turns, Check, CORE, DARK, LIGHT, MIN_RING_CONTRAST, RING_PATTERN,
    STRICT_ANGLES, STRICT_TOLERANCE,
};
use super::{
    js_sort_small, locate_fiducials, locate_fiducials_strict, solve_homography, track_fiducials,
    Fiducials, Point, Ring, Scratch,
};

/// [`check_ring`] as first written, turning every cell at every angle and
/// sorting the block for its threshold. Kept to prove the precomputed turns,
/// the order statistics and the early exits change nothing.
fn check_ring_reference(
    scratch: &Scratch,
    centre: Point,
    shape: &[f64; 4],
    trig: &[(f64, f64); STRICT_ANGLES],
) -> Option<Check> {
    let (width, height) = (scratch.width, scratch.height);
    let at = |u: f64, v: f64| -> (f64, f64) {
        (
            centre.x + shape[0] * u + shape[1] * v,
            centre.y + shape[2] * u + shape[3] * v,
        )
    };
    let sample = |x: f64, y: f64| -> u8 {
        if x < 0.0 || y < 0.0 || x >= width as f64 || y >= height as f64 {
            255
        } else {
            scratch.luma[y as usize * width + x as usize]
        }
    };
    let mut values = [0u8; 81];
    for (k, v) in values.iter_mut().enumerate() {
        let (x, y) = at((k % 9) as f64 - 4.0, (k / 9) as f64 - 4.0);
        *v = sample(x, y);
    }
    values.sort_unstable();
    let (low, high) = (values[8] as u32, values[72] as u32);
    if high < low + MIN_RING_CONTRAST {
        return None;
    }
    let threshold = ((low + high) / 2) as u8;
    let mut best: Option<Check> = None;
    for &(c, s) in trig.iter() {
        let mut dark = [false; 81];
        let mut misses = 0u32;
        for (k, seen) in dark.iter_mut().enumerate() {
            let (dx, dy) = ((k % 9) as i32, (k / 9) as i32);
            let (u, v) = (dx as f64 - 4.0, dy as f64 - 4.0);
            let (x, y) = at(u * c - v * s, u * s + v * c);
            let d = sample(x, y) <= threshold;
            *seen = d;
            let in_core = (3..=5).contains(&dx) && (3..=5).contains(&dy);
            if !in_core && d != fiducial_dark(0, dx, dy) {
                misses += 1;
                if misses > STRICT_TOLERANCE {
                    break;
                }
            }
        }
        if misses > STRICT_TOLERANCE {
            continue;
        }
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

#[test]
fn the_ring_pattern_is_the_fiducial_pattern_outside_the_core() {
    for (k, &pattern) in RING_PATTERN.iter().enumerate() {
        let (dx, dy) = ((k % 9) as i32, (k / 9) as i32);
        let in_core = (3..=5).contains(&dx) && (3..=5).contains(&dy);
        let expected = if in_core {
            CORE
        } else if fiducial_dark(0, dx, dy) {
            DARK
        } else {
            LIGHT
        };
        assert_eq!(pattern, expected, "cell ({dx}, {dy})");
    }
}

#[test]
fn the_ring_check_matches_the_reference() {
    let mut trig = [(0.0, 0.0); STRICT_ANGLES];
    for (k, t) in trig.iter_mut().enumerate() {
        let angle = k as f64 * core::f64::consts::PI / 90.0;
        *t = (cos(angle), sin(angle));
    }
    let turns = turns();
    let mut random = crate::codec::Mulberry32::new(0x1161);
    let mut unit = || random.next_u32() as f64 / 4294967296.0;
    let mut scratch = Scratch::default();
    let (mut checked, mut passed) = (0, 0);
    for seed in 0..40u32 {
        let (width, height) = (160 + 7 * seed as usize, 120 + 5 * seed as usize);
        scratch.luma = random_scene(seed + 1000, width, height);
        scratch.width = width;
        scratch.height = height;
        // Fiducials of known size and place, so that many candidates pass.
        let mut places = Vec::new();
        for f in 0..4u32 {
            let cell = 2 + (seed + f) as usize % 5;
            let x0 = (seed as usize * 13 + f as usize * 37) % (width - 9 * cell);
            let y0 = (seed as usize * 29 + f as usize * 17) % (height - 9 * cell);
            paint_fiducial(&mut scratch.luma, width, x0, y0, cell, f);
            let middle = 4.5 * cell as f64;
            places.push((x0 as f64 + middle, y0 as f64 + middle, cell as f64));
        }
        for i in 0..400 {
            let (centre, size) = if i % 2 == 0 {
                let (x, y, cell) = places[i / 2 % places.len()];
                let jitter = 0.6 * cell;
                let centre = Point {
                    x: x + jitter * (unit() - 0.5),
                    y: y + jitter * (unit() - 0.5),
                };
                (centre, cell * (0.85 + 0.3 * unit()))
            } else {
                let centre = Point {
                    x: unit() * width as f64 * 1.2 - 0.1 * width as f64,
                    y: unit() * height as f64 * 1.2 - 0.1 * height as f64,
                };
                (centre, 1.0 + 7.0 * unit())
            };
            // An affine cell shape: a size, a stretch and a shear, sometimes none.
            let shape = if i % 3 == 0 {
                [size, 0.0, 0.0, size]
            } else {
                let shear = 0.4 * (unit() - 0.5) * size;
                [size * (0.8 + 0.4 * unit()), shear, shear, size]
            };
            let got = check_ring(&scratch, centre, &shape, &turns);
            let want = check_ring_reference(&scratch, centre, &shape, &trig);
            let fields = |c: Option<Check>| c.map(|c| (c.misses, c.core, c.threshold));
            assert_eq!(fields(got), fields(want), "seed {seed}, candidate {i}");
            checked += 1;
            passed += usize::from(want.is_some());
        }
    }
    // Both answers must turn up often, or the comparison proves little.
    assert!(
        passed > 1000 && checked - passed > 1000,
        "{passed} of {checked} passed"
    );
}

/// The ring search before the bucket index (#1161): every blob against every
/// candidate, in index order. Kept to prove the index changes nothing.
fn collect_rings_full_scan(scratch: &Scratch) -> Vec<Ring> {
    let blobs = &scratch.blobs;
    let centres: Vec<(f64, f64)> = blobs
        .iter()
        .map(|b| {
            let area = b.area as f64;
            (b.sum_x / area, b.sum_y / area)
        })
        .collect();
    let mut rings = Vec::new();
    for (index, blob) in blobs.iter().enumerate() {
        let w = blob.max_x - blob.min_x + 1;
        let h = blob.max_y - blob.min_y + 1;
        if blob.area < 20 || w < 8 || h < 8 || w > 2 * h || h > 2 * w {
            continue;
        }
        let area = blob.area as f64;
        let fill = area / (w * h) as f64;
        if !(0.15..=0.75).contains(&fill) {
            continue;
        }
        let cell = sqrt(area / 24.0);
        let (wf, hf) = (w as f64, h as f64);
        if wf < 6.2 * cell || hf < 6.2 * cell || wf > 11.0 * cell || hf > 11.0 * cell {
            continue;
        }
        let cx = blob.sum_x / area;
        let cy = blob.sum_y / area;
        let reach = 0.2 * w.max(h) as f64;
        let mut core_area = 0;
        let mut core_found = false;
        let mut nearest = f64::INFINITY;
        let far = reach * reach * (1.0 + 1e-9);
        for (other_index, other) in blobs.iter().enumerate() {
            let other_area = other.area as f64;
            if other_index == index || other_area >= area * 0.7 || other_area < 0.03 * area {
                continue;
            }
            let (ox, oy) = centres[other_index];
            let dx = ox - cx;
            let dy = oy - cy;
            let square = dx * dx + dy * dy;
            if square > far {
                continue;
            }
            let distance = sqrt(square);
            if distance < reach && distance < nearest {
                nearest = distance;
                core_area = other.area;
                core_found = true;
            }
        }
        if core_found {
            rings.push(Ring {
                centre: Point { x: cx, y: cy },
                area: blob.area,
                core_area,
                blob: index as u32,
            });
        }
    }
    rings
}

/// Paints a fiducial's 9 x 9 block, `cell` pixels a cell, from (`x0`, `y0`).
fn paint_fiducial(luma: &mut [u8], width: usize, x0: usize, y0: usize, cell: usize, index: u32) {
    let height = luma.len() / width;
    for dy in 0..9 * cell {
        for dx in 0..9 * cell {
            let (x, y) = (x0 + dx, y0 + dy);
            if x < width && y < height {
                let dark = fiducial_dark(index, (dx / cell) as i32, (dy / cell) as i32);
                luma[y * width + x] = if dark { 20 } else { 230 };
            }
        }
    }
}

/// Paints a ring of 7 x 7 cells of 3 pixels from (`x0`, `y0`) with two dots for a
/// core, exactly as near its centre: the left one 10 pixels, the right one 14,
/// which starts a row higher and so comes first in raster order.
fn paint_tie_ring(luma: &mut [u8], width: usize, x0: usize, y0: usize) {
    let height = luma.len() / width;
    for dy in 0..27 {
        for dx in 0..27 {
            let (cx, cy) = (dx / 3, dy / 3);
            let inside = (1..=7).contains(&cx) && (1..=7).contains(&cy);
            let ring = cx == 1 || cx == 7 || cy == 1 || cy == 7;
            let dot = ((11..=15).contains(&dy) && matches!(dx, 9 | 10))
                || ((10..=16).contains(&dy) && matches!(dx, 16 | 17));
            let (x, y) = (x0 + dx, y0 + dy);
            if x < width && y < height {
                luma[y * width + x] = if inside && (ring || dot) { 20 } else { 230 };
            }
        }
    }
}

/// A random dark-and-light picture: blocks of random size, fiducial rings and
/// rings with two equally near cores (a tie the index must break as the scan did).
fn random_scene(seed: u32, width: usize, height: usize) -> Vec<u8> {
    let mut random = crate::codec::Mulberry32::new(seed);
    let mut luma = alloc::vec![0u8; width * height];
    let block = 1 + (random.next_u32() % 6) as usize;
    let mut y = 0;
    while y < height {
        let mut x = 0;
        while x < width {
            let v = if random.next_u32() & 1 == 0 { 25 } else { 225 };
            for yy in y..(y + block).min(height) {
                for xx in x..(x + block).min(width) {
                    luma[yy * width + xx] = v;
                }
            }
            x += block;
        }
        y += block;
    }
    for _ in 0..(random.next_u32() % 12) {
        let cell = 2 + (random.next_u32() % 5) as usize;
        let x0 = (random.next_u32() as usize) % width;
        let y0 = (random.next_u32() as usize) % height;
        paint_fiducial(&mut luma, width, x0, y0, cell, random.next_u32() % 4);
    }
    for _ in 0..(random.next_u32() % 4) {
        let x0 = (random.next_u32() as usize) % width;
        let y0 = (random.next_u32() as usize) % height;
        paint_tie_ring(&mut luma, width, x0, y0);
    }
    luma
}

#[test]
fn the_bucket_index_finds_the_rings_a_full_scan_finds() {
    let mut scratch = Scratch::default();
    let mut rings_seen = 0;
    for seed in 0..160u32 {
        let width = 64 + (seed as usize * 37) % 700;
        let height = 48 + (seed as usize * 53) % 500;
        scratch.luma = random_scene(seed + 1, width, height);
        label_dark(&mut scratch, width, height, 127);
        collect_rings(&mut scratch);
        let expected = collect_rings_full_scan(&scratch);
        assert_eq!(scratch.rings, expected, "seed {seed}");
        rings_seen += expected.len();
    }
    // The scenes must hold rings, or the comparison proves nothing.
    assert!(rings_seen > 200, "{rings_seen} rings");
}

#[test]
fn a_tie_between_cores_in_two_squares_goes_to_the_lower_index() {
    // The ring's centre is at x = 32.5: the left dot is filed in the first square,
    // the right one (the lower index) in the second, which is visited after it.
    let (width, height) = (80, 48);
    let mut scratch = Scratch {
        luma: alloc::vec![230u8; width * height],
        ..Scratch::default()
    };
    paint_tie_ring(&mut scratch.luma, width, 19, 10);
    label_dark(&mut scratch, width, height, 127);
    collect_rings(&mut scratch);
    assert_eq!(scratch.rings.len(), 1);
    assert_eq!(scratch.rings[0].core_area, 14);
    assert_eq!(scratch.rings, collect_rings_full_scan(&scratch));
}

#[test]
fn homography_maps_the_four_points() {
    let source = [(4.5, 4.5), (115.5, 4.5), (115.5, 62.5), (4.5, 62.5)];
    let target = [
        Point { x: 30.0, y: 20.0 },
        Point { x: 500.0, y: 35.0 },
        Point { x: 480.0, y: 300.0 },
        Point { x: 25.0, y: 280.0 },
    ];
    let h = solve_homography(&source, &target).unwrap();
    for ((u, v), p) in source.iter().zip(&target) {
        let w = h[6] * u + h[7] * v + 1.0;
        assert!(((h[0] * u + h[1] * v + h[2]) / w - p.x).abs() < 1e-9);
        assert!(((h[3] * u + h[4] * v + h[5]) / w - p.y).abs() < 1e-9);
    }
    let flat = [Point::default(); 4];
    assert!(solve_homography(&source, &flat).is_none());
}

#[test]
fn sorts_like_v8() {
    let mut v = [3, 1, 2, 0];
    js_sort_small(&mut v, |a, b| a - b);
    assert_eq!(v, [0, 1, 2, 3]);
    let mut v = [4, 3, 2, 1, 5];
    js_sort_small(&mut v, |a, b| a - b);
    assert_eq!(v, [1, 2, 3, 4, 5]);
    // Stable for equal keys.
    let mut v = [(1, 'a'), (0, 'b'), (1, 'c'), (0, 'd')];
    js_sort_small(&mut v, |a, b| a.0 - b.0);
    assert_eq!(v, [(0, 'b'), (0, 'd'), (1, 'a'), (1, 'c')]);
}

#[test]
fn tracking_refuses_a_blank_frame_and_bad_hints() {
    let data = alloc::vec![200u8; 64 * 48 * 4];
    let image = Image {
        data: &data,
        width: 64,
        height: 48,
    };
    let previous = Fiducials {
        points: [Point { x: 10.0, y: 10.0 }; 4],
        core_areas: [9, 7, 5, 3],
    };
    let mut scratch = Scratch::default();
    assert!(track_fiducials(&image, &mut scratch, &previous, 20.0).is_none());
    assert!(track_fiducials(&image, &mut scratch, &previous, f64::NAN).is_none());
    let off = Fiducials {
        points: [Point { x: -500.0, y: 10.0 }; 4],
        ..previous
    };
    assert!(track_fiducials(&image, &mut scratch, &off, 20.0).is_none());
}

#[test]
fn the_strict_search_numbers_rings_of_very_different_sizes() {
    // The near (left) fiducials at 5 pixels a cell and the far ones at 3: their
    // areas differ by more than the whole-image search allows in one quad.
    let (width, height) = (400, 240);
    let mut luma = alloc::vec![230u8; width * height];
    paint_fiducial(&mut luma, width, 20, 20, 5, 0);
    paint_fiducial(&mut luma, width, 340, 40, 3, 1);
    paint_fiducial(&mut luma, width, 20, 170, 5, 2);
    paint_fiducial(&mut luma, width, 340, 160, 3, 3);
    let data: Vec<u8> = luma.iter().flat_map(|&v| [v, v, v, 255]).collect();
    let image = Image {
        data: &data,
        width,
        height,
    };
    let mut scratch = Scratch::default();
    assert!(locate_fiducials(&image, &mut scratch).is_none());
    let found = locate_fiducials_strict(&mut scratch, |_| true).expect("four fiducials");
    // Clockwise from the top-left: centres of the 9 x 9 blocks.
    let truth = [(42.5, 42.5), (353.5, 53.5), (353.5, 173.5), (42.5, 192.5)];
    for (p, (x, y)) in found.points.iter().zip(truth) {
        assert!(
            (p.x - x).abs() < 0.6 && (p.y - y).abs() < 0.6,
            "{p:?} for ({x}, {y})"
        );
    }
    // A search whose every quad the header check refuses gives none.
    let mut tried = 0;
    locate_fiducials(&image, &mut scratch);
    let none = locate_fiducials_strict(&mut scratch, |_| {
        tried += 1;
        false
    });
    assert!(none.is_none());
    assert!(tried > 0);
}

#[test]
fn finds_nothing_in_a_blank_frame() {
    let data = alloc::vec![200u8; 64 * 48 * 4];
    let image = Image {
        data: &data,
        width: 64,
        height: 48,
    };
    assert!(locate_fiducials(&image, &mut Scratch::default()).is_none());
}
