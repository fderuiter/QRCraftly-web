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

//! Straight-cut search, slanted-cut search, and per-side block decoding for
//! torn captures.

use alloc::vec::Vec;

use crate::codec::{self, BlockParams, BlockScratch, Capacity, ALL_ATTEMPTS};

use super::view::{owns, place_views, slant, View, CUT_STEPS};
use super::{Side, TearOutput, TearScratch};

/// Steps between the cuts a slant is first tried at: only a slant at which
/// one of them decodes is tried at every step. At the tear's slant the cuts
/// that decode span many steps.
const COARSE: u32 = 4;

/// Slants of the cut tried when no straight cut finishes a side, in degrees
/// from the camera's rows, nearest first. A phone turned a quarter against
/// the screen reads its sensor across the screen's rows, so the refresh tears
/// the picture on a slant (about 25 degrees for a 16 ms readout of a screen
/// that fills the picture).
const SLANTS: [f32; 12] = [
    10.0, -10.0, 20.0, -20.0, 30.0, -30.0, 40.0, -40.0, 50.0, -50.0, 60.0, -60.0,
];

/// Immutable parameters shared across straight and slanted tear search stages.
pub(super) struct TearContext<'a> {
    pub(super) capacity: &'a Capacity,
    pub(super) trials: &'a [usize],
    pub(super) session: u32,
    pub(super) seqs: [u32; 2],
    pub(super) threshold: Option<f64>,
    pub(super) known: [&'a [u8]; 2],
    pub(super) first: f32,
    pub(super) last: f32,
    pub(super) carried: bool,
    pub(super) carry_sides: [Option<usize>; 2],
}

/// Parameters describing a cut sweep along one normal direction.
#[derive(Clone, Copy)]
struct CutScan {
    from: f32,
    span: f32,
    steps: u32,
    stride: u32,
}

/// One side's sources: the current capture's de-whitened stream, and an
/// earlier capture's when it carried this side's frame.
struct Sources<'a> {
    side: usize,
    current: &'a View,
    stream: &'a [u8],
    carry: Option<(&'a View, &'a [u8], usize)>,
}

/// Buffers for one block.
struct Work<'a> {
    received: [u8; 255],
    sure: [u8; 255],
    word: [u8; 255],
    block: &'a mut BlockScratch,
}

impl<'a> Work<'a> {
    fn new(block: &'a mut BlockScratch) -> Self {
        Self {
            received: [0u8; 255],
            sure: [0u8; 255],
            word: [0u8; 255],
            block,
        }
    }
}

/// Per-side identity and erasure settings passed to [`Sources::decode`] and
/// [`decode_side`].
#[derive(Clone, Copy)]
struct SideDecodeParams<'a> {
    capacity: &'a Capacity,
    session: u32,
    seq: u32,
    threshold: Option<f64>,
}

impl Sources<'_> {
    /// Gathers block `b` at `cut` and repairs it with the first `attempts`
    /// sets of erasures; a block with more bytes erased than check bytes is
    /// not tried.
    fn decode(
        &self,
        params: &SideDecodeParams<'_>,
        b: usize,
        cut: f32,
        attempts: usize,
        work: &mut Work<'_>,
    ) -> codec::BlockOutcome {
        let capacity = params.capacity;
        if self.gather(capacity, b, cut, &mut work.received, &mut work.sure) > capacity.parity {
            return codec::BlockOutcome::default();
        }
        let block_params = BlockParams {
            capacity,
            session: params.session,
            seq: params.seq,
            index: b as u32,
            threshold: params.threshold,
            attempts,
        };
        codec::decode_block(
            &block_params,
            &work.received,
            &work.sure,
            &mut work.word,
            work.block,
        )
    }

    /// Gathers block `b` at `cut`: each byte from the capture whose side of
    /// the cut it lies on, or as an erasure. Returns the bytes erased.
    fn gather(
        &self,
        capacity: &Capacity,
        b: usize,
        cut: f32,
        received: &mut [u8; 255],
        sure: &mut [u8; 255],
    ) -> usize {
        let mut erased = 0;
        for i in 0..capacity.block_bytes {
            let j = i * capacity.blocks + b;
            received[i] = self.stream[j];
            sure[i] = if owns(self.current, self.side, j, cut) {
                self.current.sure[j]
            } else if let Some((view, stream, _)) = self
                .carry
                .filter(|&(view, _, side)| owns(view, side, j, cut))
            {
                received[i] = stream[j];
                view.sure[j]
            } else {
                erased += 1;
                0
            };
        }
        erased
    }
}

fn build_sources<'a>(
    side: usize,
    current: &'a View,
    streams: &'a [Vec<u8>; 2],
    carry: Option<(&'a View, &'a [u8], usize)>,
) -> Sources<'a> {
    Sources {
        side,
        current,
        stream: &streams[side],
        carry,
    }
}

/// The longest run of cuts, `scan.steps` steps across `scan.span` from
/// `scan.from` tried every `scan.stride` steps, at which every trial block
/// decodes: the middle cut of the run and its length in cuts tried.
fn longest_run(
    sources: &Sources<'_>,
    params: &SideDecodeParams<'_>,
    trials: &[usize],
    scan: CutScan,
    work: &mut Work<'_>,
) -> Option<(f32, u32)> {
    let cut_at = |i: u32| scan.from + scan.span * i as f32 / scan.steps as f32;
    let (mut start, mut len, mut run) = (0u32, 0u32, 0u32);
    for i in (0..=scan.steps).step_by(scan.stride as usize) {
        let cut = cut_at(i);
        if trials
            .iter()
            .all(|&b| sources.decode(params, b, cut, 1, work).repaired.is_some())
        {
            run += 1;
            if run > len {
                len = run;
                start = i + scan.stride - run * scan.stride;
            }
        } else {
            run = 0;
        }
    }
    (len > 0).then(|| (cut_at(start + (len - 1) / 2 * scan.stride), len))
}

/// Decodes every block of a side at `cut` that `known` does not flag,
/// writing flags and data into `ok` and `out` as `codec::decode` does.
fn decode_side(
    sources: &Sources<'_>,
    params: &SideDecodeParams<'_>,
    cut: f32,
    known: &[u8],
    buffers: (&mut [u8], &mut [u8]),
    work: &mut Work<'_>,
) -> Side {
    let (ok, out) = buffers;
    let mut found = Side {
        cut: Some(cut),
        ..Side::default()
    };
    let capacity = params.capacity;
    for b in 0..capacity.blocks {
        if known.get(b).is_some_and(|&k| k != 0) {
            continue;
        }
        let outcome = sources.decode(params, b, cut, ALL_ATTEMPTS, work);
        if outcome.refused {
            found.refused += 1;
        }
        if let Some(corrected) = outcome.repaired {
            ok[b] = 1;
            out[b * capacity.packet_bytes..(b + 1) * capacity.packet_bytes]
                .copy_from_slice(&work.word[..capacity.packet_bytes]);
            found.blocks_ok += 1;
            found.erasures += outcome.erasures as u32;
            found.corrected += corrected as u32;
        }
    }
    found
}

/// Tries a straight cut along the camera's rows for each side and decodes any
/// side that yields a valid trial-block run.
pub(super) fn decode_straight_cuts(
    ctx: &TearContext<'_>,
    output: &mut TearOutput<'_>,
    scratch: &mut TearScratch,
) -> ([Side; 2], [bool; 2]) {
    let TearScratch {
        current,
        carry: carry_view,
        sides: side_streams,
        carry_stream,
        block,
        ..
    } = scratch;
    let mut work = Work::new(block);
    place_views(
        current,
        ctx.carried.then_some(&mut *carry_view),
        ctx.capacity,
        (0.0, 1.0),
        ctx.first,
        ctx.last,
    );
    let mut result = [Side::default(); 2];
    let mut done = [false; 2];
    let scan = CutScan {
        from: ctx.first,
        span: ctx.last - ctx.first,
        steps: CUT_STEPS,
        stride: 1,
    };
    for side in 0..2 {
        output.ok[side].fill(0);
        output.out[side].fill(0);
        let from = build_sources(
            side,
            current,
            side_streams,
            ctx.carry_sides[side].map(|s| (&*carry_view, &carry_stream[..], s)),
        );
        let params = SideDecodeParams {
            capacity: ctx.capacity,
            session: ctx.session,
            seq: ctx.seqs[side],
            threshold: ctx.threshold,
        };
        if let Some((cut, _)) = longest_run(&from, &params, ctx.trials, scan, &mut work) {
            result[side] = decode_side(
                &from,
                &params,
                cut,
                ctx.known[side],
                (output.ok[side], output.out[side]),
                &mut work,
            );
        }
        done[side] = (0..ctx.capacity.blocks)
            .all(|b| output.ok[side][b] != 0 || ctx.known[side].get(b).is_some_and(|&k| k != 0));
    }
    (result, done)
}

/// Searches all candidate slants for each side, returning the best
/// `(degrees, cut, run_len)` per side.
pub(super) fn search_slanted_cuts(
    ctx: &TearContext<'_>,
    scratch: &mut TearScratch,
) -> [Option<(f32, f32, u32)>; 2] {
    let TearScratch {
        current,
        carry: carry_view,
        sides: side_streams,
        carry_stream,
        block,
        ..
    } = scratch;
    let mut work = Work::new(block);
    let mut best: [Option<(f32, f32, u32)>; 2] = [None, None];
    for degrees in SLANTS {
        let (from, span, steps) = place_views(
            current,
            ctx.carried.then_some(&mut *carry_view),
            ctx.capacity,
            slant(degrees),
            ctx.first,
            ctx.last,
        );
        for (side, best_slot) in best.iter_mut().enumerate() {
            let sources = build_sources(
                side,
                current,
                side_streams,
                ctx.carry_sides[side].map(|s| (&*carry_view, &carry_stream[..], s)),
            );
            let params = SideDecodeParams {
                capacity: ctx.capacity,
                session: ctx.session,
                seq: ctx.seqs[side],
                threshold: ctx.threshold,
            };
            let coarse = CutScan {
                from,
                span,
                steps,
                stride: COARSE,
            };
            let fine = CutScan {
                stride: 1,
                ..coarse
            };
            if let Some((cut, len)) = longest_run(&sources, &params, ctx.trials, coarse, &mut work)
                .and_then(|_| longest_run(&sources, &params, ctx.trials, fine, &mut work))
            {
                if best_slot.is_none_or(|(_, _, l)| len > l) {
                    *best_slot = Some((degrees, cut, len));
                }
            }
        }
    }
    best
}

/// Decodes each side at its best slanted cut and adopts the result when it
/// recovers more blocks than the straight cut.
pub(super) fn apply_slanted_cuts(
    ctx: &TearContext<'_>,
    best: [Option<(f32, f32, u32)>; 2],
    output: &mut TearOutput<'_>,
    result: &mut [Side; 2],
    scratch: &mut TearScratch,
) {
    let TearScratch {
        current,
        carry: carry_view,
        sides: side_streams,
        carry_stream,
        block,
        spare_ok,
        spare_out,
    } = scratch;
    let mut work = Work::new(block);
    for (side, best_side) in best.into_iter().enumerate() {
        let Some((degrees, cut, _)) = best_side else {
            continue;
        };
        place_views(
            current,
            ctx.carried.then_some(&mut *carry_view),
            ctx.capacity,
            slant(degrees),
            ctx.first,
            ctx.last,
        );
        spare_ok.clear();
        spare_ok.resize(output.ok[side].len(), 0);
        spare_out.clear();
        spare_out.resize(output.out[side].len(), 0);
        let sources = build_sources(
            side,
            current,
            side_streams,
            ctx.carry_sides[side].map(|s| (&*carry_view, &carry_stream[..], s)),
        );
        let params = SideDecodeParams {
            capacity: ctx.capacity,
            session: ctx.session,
            seq: ctx.seqs[side],
            threshold: ctx.threshold,
        };
        let mut slanted = decode_side(
            &sources,
            &params,
            cut,
            ctx.known[side],
            (spare_ok, spare_out),
            &mut work,
        );
        if slanted.blocks_ok > result[side].blocks_ok {
            output.ok[side].copy_from_slice(spare_ok);
            output.out[side].copy_from_slice(spare_out);
            slanted.slant = degrees;
            result[side] = slanted;
        }
    }
}
