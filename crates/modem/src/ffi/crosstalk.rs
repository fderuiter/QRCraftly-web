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

//! Colour cross-talk FFI exports.

use qrcraftly_core::abi::{STATUS_BAD_INPUT, STATUS_OK};

use crate::{crosstalk, rx_mut, sized, Rx, IO_IN, IO_OUT, MAX_PIXELS};

fn write_model(io: &mut [f64; 256], model: &crosstalk::Model) {
    io[IO_OUT..IO_OUT + 9].copy_from_slice(&model.matrix);
    io[IO_OUT + 9..IO_OUT + 12].copy_from_slice(&model.offset);
    io[IO_OUT + 12..IO_OUT + 21].copy_from_slice(&model.inverse);
    io[IO_OUT + 21..IO_OUT + 24].copy_from_slice(&model.white);
    io[IO_OUT + 24] = model.residual;
}

/// Fits the cross-talk model to the eight swatches at `io[128..152]` (red,
/// green, blue each). Returns 1 and writes the matrix, offset, inverse,
/// white and residual to `io[72..97]`, or 0 when the patch cannot be trusted.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_crosstalk_fit(rx: *mut Rx) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return 0;
    };
    let observed = core::array::from_fn(|s| core::array::from_fn(|c| rx.io[IO_IN + s * 3 + c]));
    match crosstalk::fit(&observed) {
        Some(model) => {
            write_model(&mut rx.io, &model);
            1
        }
        None => 0,
    }
}

/// Rescales the model (matrix, offset, white and residual at `io[128..144]`)
/// to the white at `io[144..147]`. Returns 1 and writes the new model as
/// [`modem_crosstalk_fit`] does, or 0 when the new white is unusable.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_crosstalk_rescale(rx: *mut Rx) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return 0;
    };
    let io = &rx.io;
    let model = crosstalk::Model {
        matrix: core::array::from_fn(|i| io[IO_IN + i]),
        offset: core::array::from_fn(|i| io[IO_IN + 9 + i]),
        inverse: [0.0; 9],
        white: core::array::from_fn(|i| io[IO_IN + 12 + i]),
        residual: io[IO_IN + 15],
    };
    let white = core::array::from_fn(|i| io[IO_IN + 16 + i]);
    match crosstalk::rescale_to_white(&model, white) {
        Some(next) => {
            write_model(&mut rx.io, &next);
            1
        }
        None => 0,
    }
}

/// Splits the `pixels` RGBA pixels in `input` into three planes in `output`,
/// with the inverse at `io[128..137]`, the offset at `io[137..140]` and the
/// scale at `io[140]`.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_crosstalk_split(rx: *mut Rx, pixels: usize) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return STATUS_BAD_INPUT;
    };
    if pixels > MAX_PIXELS || rx.input.len() != pixels * 4 {
        return STATUS_BAD_INPUT;
    }
    let inverse = core::array::from_fn(|i| rx.io[IO_IN + i]);
    let offset = core::array::from_fn(|i| rx.io[IO_IN + 9 + i]);
    let scale = rx.io[IO_IN + 12];
    let out = sized(&mut rx.output, pixels * 3);
    crosstalk::split(&rx.input, &inverse, &offset, scale, out);
    STATUS_OK
}
