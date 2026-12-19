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

//! Sampling, frame encoding/decoding, torn-frame decoding, Reed-Solomon,
//! constellation, and homography FFI exports.

use qrcraftly_core::abi::{STATUS_BAD_INPUT, STATUS_OK};

use crate::layout::Grid;
use crate::{
    codec, constellation, locate, rs, rx_mut, sample, sized, tear, Image, Rx, IO_IN, IO_OUT,
    IO_PALETTE, MAX_PIXELS,
};

/// Runs the decode kernel over the image: `symbols` palette colours at
/// `io[21..]`, the homography at `io[12..]`, `cols` cells across,
/// `data_rows` rows from frame row `row_offset`. The grid gets the result.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_sample(
    rx: *mut Rx,
    cols: u32,
    data_rows: u32,
    row_offset: u32,
    symbols: u32,
) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return STATUS_BAD_INPUT;
    };
    let cells = cols as usize * data_rows as usize;
    if !rx.has_image() || cols == 0 || cells > MAX_PIXELS || !(1..=16).contains(&symbols) {
        return STATUS_BAD_INPUT;
    }
    let h = rx.homography();
    let mut palette = [0i32; 48];
    for (i, v) in palette.iter_mut().enumerate().take(symbols as usize * 3) {
        *v = rx.io[IO_PALETTE + i] as i32;
    }
    let grid = sized(&mut rx.grid, cells * 5);
    let (symbol_out, rest) = grid.split_at_mut(cells);
    let (confidence, means) = rest.split_at_mut(cells);
    let image = Image {
        data: &rx.image,
        width: rx.width,
        height: rx.height,
    };
    let mut out = sample::SampleOutput {
        symbols: symbol_out,
        confidence,
        means,
    };
    sample::sample_grid(
        &image,
        &h,
        cols,
        row_offset,
        &palette[..symbols as usize * 3],
        &mut out,
    );
    STATUS_OK
}

/// Decodes every block of a frame from the grid. `threshold` below 0
/// decodes hard. `output` gets a flag per block, then each block's data
/// (zero for a block that failed); `io[72..76]` get the blocks repaired, the
/// erasures used, the bytes repaired and the blocks whose tag refused the
/// code's first repair.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
// Stable C ABI boundary consumed by src/packages/optical-modem/lib/kernels.ts.
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn modem_rx_decode(
    rx: *mut Rx,
    bits: u32,
    cols: u32,
    rows: u32,
    packet_bytes: u32,
    parity: u32,
    session: u32,
    seq: u32,
    threshold: f64,
) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return STATUS_BAD_INPUT;
    };
    let Some(capacity) = codec::Capacity::new(bits, cols, rows, packet_bytes, parity) else {
        return STATUS_BAD_INPUT;
    };
    let cells = capacity.data_cells;
    if rx.grid.len() != cells * 5 {
        return STATUS_BAD_INPUT;
    }
    let output = sized(&mut rx.output, capacity.blocks + capacity.payload_bytes());
    let (ok, data) = output.split_at_mut(capacity.blocks);
    let params = codec::DecodeParams {
        capacity: &capacity,
        symbols: &rx.grid[..cells],
        confidence: &rx.grid[cells..2 * cells],
        session,
        seq,
        threshold: (threshold >= 0.0).then_some(threshold),
    };
    let decoded = codec::decode(&params, ok, data, &mut rx.decode);
    rx.io[IO_OUT] = decoded.blocks_ok as f64;
    rx.io[IO_OUT + 1] = decoded.erasures as f64;
    rx.io[IO_OUT + 2] = decoded.corrected as f64;
    rx.io[IO_OUT + 3] = decoded.refused as f64;
    STATUS_OK
}

/// Decodes a torn capture from the grid (see [`tear::decode_torn`]): the
/// cells above a cut across the camera's rows against `seq_top`, those below
/// it against `seq_bottom`, through the homography at `io[12..]`. `input`
/// holds a flag per block for each side (1 for a block already decoded, which
/// is skipped) and, when `carry_side` is 0 or 1, an earlier capture's symbols
/// and confidences, a byte per data cell each, for the frame `carry_seq`,
/// which was above (0) or below (1) that capture's cut; its homography is at
/// `io[128..137]`. `output` gets, per side, a flag per block and then each
/// block's data. `io[72..82]` get, per side, the blocks repaired, the
/// erasures used, the bytes repaired, the blocks whose tag refused the code's
/// first repair and the cut (NaN when none decoded); `io[82..84]` get each
/// side's cut slant from the camera's rows, in degrees.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
// Stable C ABI boundary consumed by src/packages/optical-modem/lib/kernels.ts.
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn modem_rx_decode_torn(
    rx: *mut Rx,
    bits: u32,
    cols: u32,
    rows: u32,
    packet_bytes: u32,
    parity: u32,
    session: u32,
    seq_top: u32,
    seq_bottom: u32,
    threshold: f64,
    carry_seq: u32,
    carry_side: i32,
) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return STATUS_BAD_INPUT;
    };
    let (Some(capacity), Some(grid)) = (
        codec::Capacity::new(bits, cols, rows, packet_bytes, parity),
        Grid::new(cols, rows),
    ) else {
        return STATUS_BAD_INPUT;
    };
    let (cells, blocks) = (capacity.data_cells, capacity.blocks);
    let carried = matches!(carry_side, 0 | 1);
    let input_len = 2 * blocks + if carried { 2 * cells } else { 0 };
    if rx.grid.len() != cells * 5 || rx.input.len() != input_len || !(-1..=1).contains(&carry_side)
    {
        return STATUS_BAD_INPUT;
    }
    let h = rx.homography();
    let carry_h: [f32; 9] = core::array::from_fn(|i| rx.io[IO_IN + i] as f32);
    let (known, carry_cells) = rx.input.split_at(2 * blocks);
    let (known_top, known_bottom) = known.split_at(blocks);
    let carry = carried.then(|| tear::Carry {
        seq: carry_seq,
        side: carry_side as usize,
        homography: carry_h,
        symbols: &carry_cells[..cells],
        confidence: &carry_cells[cells..],
    });
    let side_len = blocks + capacity.payload_bytes();
    let output = sized(&mut rx.output, 2 * side_len);
    let (top, bottom) = output.split_at_mut(side_len);
    let (ok_top, out_top) = top.split_at_mut(blocks);
    let (ok_bottom, out_bottom) = bottom.split_at_mut(blocks);
    let request = tear::TearRequest {
        capacity: &capacity,
        grid: &grid,
        homography: &h,
        symbols: &rx.grid[..cells],
        confidence: &rx.grid[cells..2 * cells],
        session,
        seqs: [seq_top, seq_bottom],
        threshold: (threshold >= 0.0).then_some(threshold),
        known: [known_top, known_bottom],
        carry: carry.as_ref(),
    };
    let mut tear_out = tear::TearOutput {
        ok: [ok_top, ok_bottom],
        out: [out_top, out_bottom],
    };
    let sides = tear::decode_torn(&request, &mut tear_out, &mut rx.tear).unwrap_or_else(|| {
        output.fill(0);
        [tear::Side::default(); 2]
    });
    for (i, side) in sides.iter().enumerate() {
        let at = IO_OUT + 5 * i;
        rx.io[at] = side.blocks_ok as f64;
        rx.io[at + 1] = side.erasures as f64;
        rx.io[at + 2] = side.corrected as f64;
        rx.io[at + 3] = side.refused as f64;
        rx.io[at + 4] = side.cut.map_or(f64::NAN, |c| c as f64);
        rx.io[IO_OUT + 10 + i] = side.slant as f64;
    }
    STATUS_OK
}

/// Encodes one frame's data cells from the `payload_len` bytes in `input`;
/// `output` gets one symbol per data cell.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
// Stable C ABI boundary consumed by src/packages/optical-modem/lib/kernels.ts.
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn modem_frame_encode(
    rx: *mut Rx,
    bits: u32,
    cols: u32,
    rows: u32,
    packet_bytes: u32,
    parity: u32,
    session: u32,
    seq: u32,
) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return STATUS_BAD_INPUT;
    };
    let Some(capacity) = codec::Capacity::new(bits, cols, rows, packet_bytes, parity) else {
        return STATUS_BAD_INPUT;
    };
    let symbols = sized(&mut rx.output, capacity.data_cells);
    if codec::encode(
        &capacity,
        &rx.input,
        session,
        seq,
        symbols,
        &mut rx.stream,
        &mut rx.message,
    ) {
        STATUS_OK
    } else {
        STATUS_BAD_INPUT
    }
}

/// Reed-Solomon encodes the message in `input` with `parity` check bytes into `output`.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rs_encode(rx: *mut Rx, parity: u32) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return STATUS_BAD_INPUT;
    };
    let n = rx.input.len() + parity as usize;
    if n > 255 {
        return STATUS_BAD_INPUT;
    }
    let out = sized(&mut rx.output, n);
    if rs::encode(&rx.input, parity as usize, out) {
        STATUS_OK
    } else {
        STATUS_BAD_INPUT
    }
}

/// Reed-Solomon decodes the `len`-byte codeword at the start of `input`; the
/// rest of `input` lists erased positions, a byte each. `output` gets the
/// message. Returns the positions repaired, or -1 when the codeword is beyond
/// the code or the arguments are out of range.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rs_decode(rx: *mut Rx, len: u32, parity: u32) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return -1;
    };
    let (len, parity) = (len as usize, parity as usize);
    if len > 255 || len > rx.input.len() || parity > len {
        return -1;
    }
    let (word_in, erased) = rx.input.split_at(len);
    let mut erasures = [0usize; 255];
    if erased.len() > 255 {
        return -1;
    }
    for (slot, &e) in erasures.iter_mut().zip(erased) {
        *slot = e as usize;
    }
    let mut word = [0u8; 255];
    word[..len].copy_from_slice(word_in);
    match rs::decode(&mut word[..len], parity, &erasures[..erased.len()]) {
        Some(repaired) => {
            sized(&mut rx.output, len - parity).copy_from_slice(&word[..len - parity]);
            repaired as i32
        }
        None => -1,
    }
}

/// Writes the colours of constellation `id` to `io[72..]` (red, green, blue
/// per symbol) and its smallest OKLab gap to `io[120]`. Returns the symbol
/// count, or 0 for an unknown id.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_constellation(rx: *mut Rx, id: u32) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return 0;
    };
    let Some((symbols, size, min_distance)) = constellation::constellation(id) else {
        return 0;
    };
    for (s, rgb) in symbols[..size].iter().enumerate() {
        for (c, &level) in rgb.iter().enumerate() {
            rx.io[IO_OUT + s * 3 + c] = level as f64;
        }
    }
    rx.io[IO_OUT + 48] = min_distance;
    size as i32
}

/// Solves the homography through the four cell coordinates (u, v pairs) at
/// `io[128..136]` and the four image points (x, y pairs) at `io[136..144]`
/// into `io[72..81]`. Returns 1, or 0 when the points are degenerate.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_homography(rx: *mut Rx) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return 0;
    };
    let io = &rx.io;
    let source = core::array::from_fn(|i| (io[IO_IN + 2 * i], io[IO_IN + 2 * i + 1]));
    let target = core::array::from_fn(|i| locate::Point {
        x: io[IO_IN + 8 + 2 * i],
        y: io[IO_IN + 8 + 2 * i + 1],
    });
    match locate::solve_homography(&source, &target) {
        Some(h) => {
            rx.io[IO_OUT..IO_OUT + 9].copy_from_slice(&h);
            1
        }
        None => 0,
    }
}
