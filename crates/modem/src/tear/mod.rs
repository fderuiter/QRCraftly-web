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

//! Torn captures (ADR 0049). A screen refresh during the camera's rolling
//! readout leaves the rows above one camera row from frame `n` and those
//! below it from frame `n + 1`. Both halves are valid frames, so the wrong
//! half's cells reach the code as confident errors, and because every block
//! has bytes in every row (`codec::encode`), one torn capture used to lose
//! every block once the tear covered more rows than half the check bytes.
//!
//! The receiver here changes nothing in the frame format. It splits the cells
//! at a cut across the camera's rows, decodes each side against its own frame
//! sequence with the other side's bytes erased, and finds the cut by trying
//! cuts on two blocks of each side. When no straight cut finishes either side,
//! it tries cuts slanted against the camera's rows too: a phone turned against
//! the screen reads its sensor across the screen's rows, and the refresh tears
//! the picture on a slant. A capture whose other side is too small
//! to decode alone can be finished by the next capture, which shows that
//! frame on the other side of the tear (`Carry`). The block tag (ADR 0043)
//! binds session, sequence and index, so a wrong cut or a wrong sequence
//! guess gives no block, never a wrong one.

mod search;
#[cfg(test)]
mod tests;
mod view;

use alloc::vec::Vec;

use crate::codec::{BlockScratch, Capacity};
use crate::layout::{Grid, BAND_ROWS};

use search::{apply_slanted_cuts, decode_straight_cuts, search_slanted_cuts, TearContext};
use view::{prepare_views, View};

/// Cells of an earlier capture of the frame a side shows, as that capture
/// sampled them: they fill in the rows the current capture shows from
/// another frame.
pub struct Carry<'a> {
    /// The frame's sequence.
    pub seq: u32,
    /// The side of the earlier capture's cut the frame was on: 0 above, 1 below.
    pub side: usize,
    /// The earlier capture's homography.
    pub homography: [f32; 9],
    pub symbols: &'a [u8],
    pub confidence: &'a [u8],
}

/// Scratch the torn decoder reuses from frame to frame.
#[derive(Default)]
pub struct TearScratch {
    current: View,
    carry: View,
    sides: [Vec<u8>; 2],
    carry_stream: Vec<u8>,
    block: BlockScratch,
    /// A side's block flags and data at a slanted cut, until they are known
    /// to beat the straight cut's.
    spare_ok: Vec<u8>,
    spare_out: Vec<u8>,
}

/// What one side of the cut gave.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Side {
    pub blocks_ok: u32,
    /// Bytes handed to the code as erasures, over the blocks repaired.
    pub erasures: u32,
    /// Bytes the code repaired, over the blocks repaired.
    pub corrected: u32,
    /// Blocks whose first repair the tag refused.
    pub refused: u32,
    /// The cut the side was decoded at, in rows along the tear's normal; `None`
    /// when no cut decoded its trial blocks.
    pub cut: Option<f32>,
    /// The cut's slant from the camera's rows, in degrees.
    pub slant: f32,
}

/// Borrowed inputs for [`decode_torn`].
pub struct TearRequest<'a> {
    pub capacity: &'a Capacity,
    pub grid: &'a Grid,
    pub homography: &'a [f32; 9],
    pub symbols: &'a [u8],
    pub confidence: &'a [u8],
    pub session: u32,
    pub seqs: [u32; 2],
    pub threshold: Option<f64>,
    pub known: [&'a [u8]; 2],
    pub carry: Option<&'a Carry<'a>>,
}

/// Output buffers written by [`decode_torn`], one pair per side of the tear.
pub struct TearOutput<'a> {
    pub ok: [&'a mut [u8]; 2],
    pub out: [&'a mut [u8]; 2],
}

/// Decodes a torn capture: the cells above a cut against `request.seqs[0]` and
/// those below it against `request.seqs[1]`, each with the other side's bytes
/// erased. The cut of each side is the middle of the longest run of cuts at
/// which two trial blocks (the first and the last) decode; with no such cut,
/// the side gives nothing. `request.known` flags, per side, blocks already
/// decoded, which are skipped (an empty slice skips none). `request.carry`
/// fills in the side whose sequence it names. Writes each side's block flags
/// and data into `output.ok` and `output.out` as `codec::decode` does. `None`
/// when the homography gives no direction across the rows.
pub fn decode_torn(
    request: &TearRequest<'_>,
    output: &mut TearOutput<'_>,
    scratch: &mut TearScratch,
) -> Option<[Side; 2]> {
    prepare_views(request, scratch)?;
    // An erasure is a byte under the threshold, and every byte from the other side has 0.
    let threshold = Some(match request.threshold {
        Some(t) if t >= 1.0 => t,
        _ => 1.0,
    });
    let first = (BAND_ROWS - 1) as f32;
    let last = (request.grid.rows - BAND_ROWS + 1) as f32;
    let trials: &[usize] = if request.capacity.blocks > 1 {
        &[0, request.capacity.blocks - 1]
    } else {
        &[0]
    };
    let carried = request.carry.is_some();
    let carry_sides = request
        .seqs
        .map(|seq| request.carry.filter(|c| c.seq == seq).map(|c| c.side));
    let ctx = TearContext {
        capacity: request.capacity,
        trials,
        session: request.session,
        seqs: request.seqs,
        threshold,
        known: request.known,
        first,
        last,
        carried,
        carry_sides,
    };
    let (mut result, done) = decode_straight_cuts(&ctx, output, scratch);
    // A side the straight cut finished shows that the tear is straight.
    // Otherwise each side that is not finished takes the slant whose longest
    // run of cuts is longest: a phone turned against the screen tears the
    // picture on a slant.
    if done.contains(&true) {
        return Some(result);
    }
    let best = search_slanted_cuts(&ctx, scratch);
    apply_slanted_cuts(&ctx, best, output, &mut result, scratch);
    Some(result)
}
