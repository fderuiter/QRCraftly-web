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

//! Channel-probe FFI exports.

use qrcraftly_core::abi::{STATUS_BAD_INPUT, STATUS_OK};

use crate::layout::BAND_ROWS;
use crate::{probe, rx_mut, Rx, IO_OUT};

/// Sorts one probe grid frame (the grid against the two variants' symbols,
/// one after the other in `input`) and adds a clean frame's cells to the
/// state (`probe::grid_state_len(size)` values). Returns 0 clean, 1 torn,
/// 2 blended or -1 for bad arguments; `io[72]` gets a clean frame's mean confidence.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_probe_grid(
    rx: *mut Rx,
    cols: u32,
    data_rows: u32,
    size: u32,
) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return -1;
    };
    let cells = cols as usize * data_rows as usize;
    let size = size as usize;
    if cols == 0
        || !(2..=16).contains(&size)
        || rx.grid.len() != cells * 5
        || rx.input.len() != cells * 2
        || rx.state.len() != probe::grid_state_len(size)
        || rx.grid[..cells]
            .iter()
            .chain(&rx.input)
            .any(|&s| s as usize >= size)
    {
        return -1;
    }
    let (own, other) = rx.input.split_at(cells);
    let input = probe::ProbeGridInput {
        symbols: &rx.grid[..cells],
        confidence: &rx.grid[cells..2 * cells],
        means: &rx.grid[2 * cells..],
        own,
        other,
        cols: cols as usize,
        data_rows: data_rows as usize,
        size,
    };
    let (status, confidence) = probe::ingest_grid(&input, &mut rx.state);
    rx.io[IO_OUT] = confidence;
    status as i32
}

/// The mean colour of the grid's `cells` cells, in OKLab, into `io[72..75]`.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_probe_flicker(rx: *mut Rx, cells: u32) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return STATUS_BAD_INPUT;
    };
    let cells = cells as usize;
    if cells == 0 || rx.grid.len() != cells * 5 {
        return STATUS_BAD_INPUT;
    }
    let lab = probe::flicker_colour(&rx.grid[2 * cells..]);
    rx.io[IO_OUT..IO_OUT + 3].copy_from_slice(&lab);
    STATUS_OK
}

/// Measures the slanted edge of a `cols` by `rows` probe frame through the
/// homography at `io[12..]`: the line spread deviation and MTF50 into
/// `io[72..74]`. Returns 1, or 0 when the edge was not found.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_probe_edge(rx: *mut Rx, cols: u32, rows: u32) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return 0;
    };
    if !rx.has_image() || rows < 2 * BAND_ROWS {
        return 0;
    }
    match probe::measure_edge(&rx.image(), &rx.homography(), cols, rows) {
        Some((sigma, mtf50)) => {
            rx.io[IO_OUT] = sigma;
            rx.io[IO_OUT + 1] = mtf50;
            1
        }
        None => 0,
    }
}

/// The size of one cell in the camera image, from the homography at `io[12..]`.
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_probe_cell_size(rx: *mut Rx, cols: u32, rows: u32) -> f64 {
    // SAFETY: forwarded.
    match unsafe { rx_mut(rx) } {
        Some(rx) => probe::camera_cell_size(&rx.homography(), cols, rows),
        None => f64::NAN,
    }
}

/// The mutual information, in bits per cell, of the `size x size` confusion
/// counts in the state (from value 2, as `modem_probe_grid` keeps them).
///
/// # Safety
/// As [`super::modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_probe_mutual_information(rx: *mut Rx, size: u32) -> f64 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return f64::NAN;
    };
    let size = size as usize;
    if !(1..=16).contains(&size) || rx.state.len() < 2 + size * size {
        return f64::NAN;
    }
    probe::mutual_information(&rx.state[2..2 + size * size], size)
}
