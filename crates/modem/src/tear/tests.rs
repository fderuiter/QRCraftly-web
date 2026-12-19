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

use crate::codec::{self, Capacity};
use crate::layout::Grid;

use super::{decode_torn, Carry, Side, TearOutput, TearRequest, TearScratch};

const SESSION: u32 = 0x5eed;

/// A frame shape with 6 blocks a frame that repairs up to 24% erased bytes.
fn shape() -> (Capacity, Grid) {
    (
        Capacity::new(2, 104, 58, 120, 40).unwrap(),
        Grid::new(104, 58).unwrap(),
    )
}

fn payload(c: &Capacity, offset: u8) -> Vec<u8> {
    (0..c.payload_bytes())
        .map(|i| (i as u8).wrapping_mul(29).wrapping_add(offset))
        .collect()
}

fn frame(c: &Capacity, seq: u32) -> (Vec<u8>, Vec<u8>) {
    let data = payload(c, seq as u8);
    let mut symbols = alloc::vec![0u8; c.data_cells];
    let (mut stream, mut message) = (Vec::new(), Vec::new());
    assert!(codec::encode(
        c,
        &data,
        SESSION,
        seq,
        &mut symbols,
        &mut stream,
        &mut message
    ));
    (data, symbols)
}

/// Four pixels a cell, turned a quarter when `turned` (grid rows then run
/// down the image's columns).
fn homography(turned: bool) -> [f32; 9] {
    if turned {
        [0.0, -4.0, 400.0, 4.0, 0.0, 0.0, 0.0, 0.0, 1.0]
    } else {
        [4.0, 0.0, 0.0, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0]
    }
}

/// The cells of frame `above` above `tear` (a fraction of the data rows)
/// and of frame `below` under it.
fn torn(c: &Capacity, grid: &Grid, above: &[u8], below: &[u8], tear: f64) -> Vec<u8> {
    let cols = grid.cols as usize;
    let rows = grid.data_rows() as f64;
    (0..c.data_cells)
        .map(|i| {
            if ((i / cols) as f64) < tear * rows {
                above[i]
            } else {
                below[i]
            }
        })
        .collect()
}

/// The cells of frame `above` above a line through `tear` of the data
/// rows at the middle column, dropping `slope` rows per column, and of
/// frame `below` under it: a phone turned against the screen.
fn slanted(
    c: &Capacity,
    grid: &Grid,
    above: &[u8],
    below: &[u8],
    tear: f64,
    slope: f64,
) -> Vec<u8> {
    let cols = grid.cols as usize;
    let rows = grid.data_rows() as f64;
    (0..c.data_cells)
        .map(|i| {
            let (col, row) = ((i % cols) as f64, (i / cols) as f64);
            if row < tear * rows + slope * (col - cols as f64 / 2.0) {
                above[i]
            } else {
                below[i]
            }
        })
        .collect()
}

struct Run {
    sides: [Side; 2],
    ok: [Vec<u8>; 2],
    out: [Vec<u8>; 2],
}

fn run(symbols: &[u8], h: [f32; 9], seqs: [u32; 2], carry: Option<&Carry>) -> Run {
    let (c, grid) = shape();
    let confidence = alloc::vec![200u8; c.data_cells];
    let mut ok = [alloc::vec![0u8; c.blocks], alloc::vec![0u8; c.blocks]];
    let mut out = [
        alloc::vec![0u8; c.payload_bytes()],
        alloc::vec![0u8; c.payload_bytes()],
    ];
    let [ok0, ok1] = &mut ok;
    let [out0, out1] = &mut out;
    let request = TearRequest {
        capacity: &c,
        grid: &grid,
        homography: &h,
        symbols,
        confidence: &confidence,
        session: SESSION,
        seqs,
        threshold: Some(32.0),
        known: [&[], &[]],
        carry,
    };
    let mut output = TearOutput {
        ok: [ok0, ok1],
        out: [out0, out1],
    };
    let sides = decode_torn(&request, &mut output, &mut TearScratch::default()).unwrap();
    Run { sides, ok, out }
}

fn all_ok(r: &Run, side: usize, data: &[u8]) -> bool {
    r.ok[side].iter().all(|&f| f == 1) && r.out[side] == data
}

#[test]
fn decodes_the_big_side_of_a_tear_in_either_orientation() {
    let (c, grid) = shape();
    let (a, sa) = frame(&c, 9);
    let (_, sb) = frame(&c, 10);
    for turned in [false, true] {
        let symbols = torn(&c, &grid, &sa, &sb, 0.8);
        let r = run(&symbols, homography(turned), [9, 10], None);
        assert!(all_ok(&r, 0, &a), "turned {turned}");
        assert_eq!(r.sides[0].blocks_ok as usize, c.blocks);
        assert_eq!(r.sides[1].blocks_ok, 0);
        assert!(r.ok[1].iter().all(|&f| f == 0));
        let cut = r.sides[0].cut.unwrap();
        assert!(cut > 9.0 && cut < 58.0 - 9.0);
    }
    // The bottom side, the other way up.
    let symbols = torn(&c, &grid, &sb, &sa, 0.15);
    let r = run(&symbols, homography(false), [10, 9], None);
    assert!(all_ok(&r, 1, &a));
    assert_eq!(r.sides[0].blocks_ok, 0);
}

#[test]
fn a_slanted_tear_is_cut_on_a_slant() {
    let (c, grid) = shape();
    let (a, sa) = frame(&c, 9);
    let (_, sb) = frame(&c, 10);
    for (slope, turned) in [(0.3, false), (-0.3, false), (0.3, true)] {
        let symbols = slanted(&c, &grid, &sa, &sb, 0.9, slope);
        // No straight cut leaves few enough of frame 10's bytes in frame 9's side.
        let r = run(&symbols, homography(turned), [9, 10], None);
        assert!(all_ok(&r, 0, &a), "slope {slope} turned {turned}");
        assert_ne!(r.sides[0].slant, 0.0);
        assert_eq!(r.sides[1].blocks_ok, 0);
    }
    // A straight tear is still cut straight.
    let symbols = torn(&c, &grid, &sa, &sb, 0.8);
    assert_eq!(
        run(&symbols, homography(false), [9, 10], None).sides[0].slant,
        0.0
    );
}

#[test]
fn an_earlier_capture_completes_a_frame_torn_on_a_slant() {
    let (c, grid) = shape();
    let (_, sa) = frame(&c, 9);
    let (b, sb) = frame(&c, 10);
    let (_, sc) = frame(&c, 11);
    let first = slanted(&c, &grid, &sa, &sb, 0.5, 0.5);
    let second = slanted(&c, &grid, &sb, &sc, 0.5, 0.5);
    let alone = run(&second, homography(false), [10, 11], None);
    assert_eq!(alone.sides[0].blocks_ok + alone.sides[1].blocks_ok, 0);
    let confidence = alloc::vec![200u8; c.data_cells];
    let carry = Carry {
        seq: 10,
        side: 1,
        homography: homography(false),
        symbols: &first,
        confidence: &confidence,
    };
    let r = run(&second, homography(false), [10, 11], Some(&carry));
    assert!(all_ok(&r, 0, &b));
    assert_ne!(r.sides[0].slant, 0.0);
}

#[test]
fn a_frame_that_is_not_torn_decodes_whole_on_its_side() {
    let (c, _) = shape();
    let (a, sa) = frame(&c, 9);
    let r = run(&sa, homography(false), [8, 9], None);
    assert!(all_ok(&r, 1, &a));
    assert_eq!(r.sides[0].blocks_ok, 0);
}

#[test]
fn wrong_sequences_give_no_block() {
    let (c, grid) = shape();
    let (_, sa) = frame(&c, 9);
    let (_, sb) = frame(&c, 10);
    let symbols = torn(&c, &grid, &sa, &sb, 0.8);
    let r = run(&symbols, homography(false), [11, 12], None);
    assert_eq!(r.sides[0].blocks_ok + r.sides[1].blocks_ok, 0);
    assert!(r.ok.iter().flatten().all(|&f| f == 0));
    assert!(r.out.iter().flatten().all(|&v| v == 0));
}

#[test]
fn an_earlier_capture_completes_a_frame_torn_near_the_middle() {
    let (c, grid) = shape();
    let (_, sa) = frame(&c, 9);
    let (b, sb) = frame(&c, 10);
    let (_, sc) = frame(&c, 11);
    let first = torn(&c, &grid, &sa, &sb, 0.55);
    let second = torn(&c, &grid, &sb, &sc, 0.55);
    // Alone, neither side of either capture holds enough of its frame.
    let alone = run(&second, homography(false), [10, 11], None);
    assert_eq!(alone.sides[0].blocks_ok + alone.sides[1].blocks_ok, 0);
    let confidence = alloc::vec![200u8; c.data_cells];
    let carry = Carry {
        seq: 10,
        side: 1,
        homography: homography(false),
        symbols: &first,
        confidence: &confidence,
    };
    let r = run(&second, homography(false), [10, 11], Some(&carry));
    assert!(all_ok(&r, 0, &b));
    assert_eq!(r.sides[1].blocks_ok, 0);
    // An earlier capture of another frame adds nothing.
    let stale = Carry { seq: 12, ..carry };
    let r = run(&second, homography(false), [10, 11], Some(&stale));
    assert_eq!(r.sides[0].blocks_ok + r.sides[1].blocks_ok, 0);
}

#[test]
fn odd_homographies_and_thresholds_give_no_wrong_block() {
    let (c, grid) = shape();
    let (a, sa) = frame(&c, 9);
    let (_, sb) = frame(&c, 10);
    let symbols = torn(&c, &grid, &sa, &sb, 0.8);
    let confidence = alloc::vec![200u8; c.data_cells];
    let nan = f32::NAN;
    let homographies = [
        // The projective term crosses zero inside the grid: some cells land at infinity.
        [4.0, 0.0, 0.0, 0.0, 4.0, 0.0, -0.02, 0.0, 1.0],
        [nan, 0.0, 0.0, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0],
        [4.0, 0.0, 0.0, 0.0, 4.0, 0.0, 0.0, 0.0, nan],
        [f32::INFINITY, 0.0, 0.0, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0],
        [1e-30, 0.0, 0.0, 0.0, 1e-30, 0.0, 0.0, 0.0, 1.0],
        [4.0, 0.0, 0.0, 0.0, 4.0, 0.0, 0.0, 0.0, 1.0],
    ];
    for h in homographies {
        for threshold in [None, Some(f64::NAN), Some(-1.0), Some(0.0), Some(1e9)] {
            let carry = Carry {
                seq: 9,
                side: 0,
                homography: h,
                symbols: &sb,
                confidence: &confidence,
            };
            let mut ok = [alloc::vec![0u8; c.blocks], alloc::vec![0u8; c.blocks]];
            let mut out = [
                alloc::vec![0u8; c.payload_bytes()],
                alloc::vec![0u8; c.payload_bytes()],
            ];
            let [ok0, ok1] = &mut ok;
            let [out0, out1] = &mut out;
            let request = TearRequest {
                capacity: &c,
                grid: &grid,
                homography: &h,
                symbols: &symbols,
                confidence: &confidence,
                session: SESSION,
                seqs: [9, 10],
                threshold,
                known: [&[], &[]],
                carry: Some(&carry),
            };
            let mut output = TearOutput {
                ok: [ok0, ok1],
                out: [out0, out1],
            };
            let _ = decode_torn(&request, &mut output, &mut TearScratch::default());
            // Side 1 shows frame 10 but too little of it; side 0 may only give frame 9's blocks.
            assert!(ok[1].iter().all(|&f| f == 0), "{h:?} {threshold:?}");
            let blocks = out[0].chunks(c.packet_bytes).zip(a.chunks(c.packet_bytes));
            for (&flag, (got, sent)) in ok[0].iter().zip(blocks) {
                assert!(flag == 0 || got == sent, "{h:?} {threshold:?}");
            }
        }
    }
}

#[test]
fn skips_known_blocks_and_refuses_a_degenerate_homography() {
    let (c, grid) = shape();
    let (_, sa) = frame(&c, 9);
    let confidence = alloc::vec![200u8; c.data_cells];
    let mut ok = [alloc::vec![0u8; c.blocks], alloc::vec![0u8; c.blocks]];
    let mut out = [
        alloc::vec![0u8; c.payload_bytes()],
        alloc::vec![0u8; c.payload_bytes()],
    ];
    let known = alloc::vec![1u8; c.blocks];
    let [ok0, ok1] = &mut ok;
    let [out0, out1] = &mut out;
    let h = homography(false);
    let request = TearRequest {
        capacity: &c,
        grid: &grid,
        homography: &h,
        symbols: &sa,
        confidence: &confidence,
        session: SESSION,
        seqs: [9, 10],
        threshold: None,
        known: [&known, &[]],
        carry: None,
    };
    let mut output = TearOutput {
        ok: [ok0, ok1],
        out: [out0, out1],
    };
    let sides = decode_torn(&request, &mut output, &mut TearScratch::default()).unwrap();
    assert_eq!(sides[0].blocks_ok, 0);
    assert!(sides[0].cut.is_some());
    let [ok0, ok1] = &mut ok;
    let [out0, out1] = &mut out;
    let degenerate = TearRequest {
        homography: &[0.0; 9],
        known: [&[], &[]],
        ..request
    };
    let mut output = TearOutput {
        ok: [ok0, ok1],
        out: [out0, out1],
    };
    assert!(decode_torn(&degenerate, &mut output, &mut TearScratch::default()).is_none());
}
