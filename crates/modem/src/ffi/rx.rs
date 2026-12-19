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

//! `Rx` lifecycle, buffer accessors, and frame acquisition / tracking FFI.

use alloc::boxed::Box;

use crate::{
    frame, locate, rx_mut, sized, Image, Rx, IO_CORES, IO_FIDUCIALS, MAX_PIXELS, MAX_SIDE,
};

/// Creates a receiver.
#[no_mangle]
pub extern "C" fn modem_rx_new() -> *mut Rx {
    Box::into_raw(Box::new(Rx::new()))
}

/// Releases a receiver.
///
/// # Safety
/// `rx` is null or came from [`modem_rx_new`] and was not freed.
#[no_mangle]
pub unsafe extern "C" fn modem_rx_free(rx: *mut Rx) {
    if !rx.is_null() {
        // SAFETY: guaranteed by the caller.
        drop(unsafe { Box::from_raw(rx) });
    }
}

/// The 256 `f64` of `io`.
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_io(rx: *mut Rx) -> *mut f64 {
    // SAFETY: forwarded.
    match unsafe { rx_mut(rx) } {
        Some(rx) => rx.io.as_mut_ptr(),
        None => core::ptr::null_mut(),
    }
}

/// Makes room for a `width` by `height` RGBA image and returns where to
/// write it, or null for a size out of range.
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_image(rx: *mut Rx, width: usize, height: usize) -> *mut u8 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return core::ptr::null_mut();
    };
    if width == 0
        || height == 0
        || width > MAX_SIDE
        || height > MAX_SIDE
        || width * height > MAX_PIXELS
    {
        rx.width = 0;
        rx.height = 0;
        return core::ptr::null_mut();
    }
    rx.width = width;
    rx.height = height;
    sized(&mut rx.image, width * height * 4).as_mut_ptr()
}

/// Makes `input` `len` bytes long and returns where to write it.
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_input(rx: *mut Rx, len: usize) -> *mut u8 {
    // SAFETY: forwarded.
    match unsafe { rx_mut(rx) } {
        Some(rx) if len <= MAX_PIXELS * 4 => sized(&mut rx.input, len).as_mut_ptr(),
        _ => core::ptr::null_mut(),
    }
}

/// Where the last call's `output` is.
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_output(rx: *mut Rx) -> *const u8 {
    // SAFETY: forwarded.
    match unsafe { rx_mut(rx) } {
        Some(rx) => rx.output.as_ptr(),
        None => core::ptr::null(),
    }
}

/// Makes the grid hold `cells` cells (five bytes each) and returns it.
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_grid(rx: *mut Rx, cells: usize) -> *mut u8 {
    // SAFETY: forwarded.
    match unsafe { rx_mut(rx) } {
        Some(rx) if cells <= MAX_PIXELS => sized(&mut rx.grid, cells * 5).as_mut_ptr(),
        _ => core::ptr::null_mut(),
    }
}

/// Makes the state hold `len` values and returns it.
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_state(rx: *mut Rx, len: usize) -> *mut f64 {
    // SAFETY: forwarded.
    match unsafe { rx_mut(rx) } {
        Some(rx) if len <= 1 << 16 => sized(&mut rx.state, len).as_mut_ptr(),
        _ => core::ptr::null_mut(),
    }
}

/// The 18 message bytes of the last header [`modem_rx_acquire`] read.
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_header(rx: *mut Rx) -> *const u8 {
    // SAFETY: forwarded.
    match unsafe { rx_mut(rx) } {
        Some(rx) => rx.header.as_ptr(),
        None => core::ptr::null(),
    }
}

/// Finds a frame in the image. The geometries to try are `count` pairs of
/// columns and rows at `io[128..]`. Returns 0 when a frame was acquired (the
/// header message, homography and palette are then filled in), 1 for no
/// fiducials, 2 for no header, 3 for low contrast, 4 for an unsupported
/// version, 5 for an unknown constellation and -1 for bad arguments. The
/// fiducials are filled in whenever they were found; the core areas are -1
/// otherwise. A nonzero `whole_image_only` skips the strict search that runs
/// when the whole-image search's rings give no frame (ADR 0047); the probe's
/// analysis does, so its reports stay comparable with those recorded before.
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_acquire(rx: *mut Rx, count: usize, whole_image_only: u32) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return -1;
    };
    let Some(geometries) = rx.geometries(count) else {
        return -1;
    };
    let image = Image {
        data: &rx.image,
        width: rx.width,
        height: rx.height,
    };
    let found = frame::acquire(
        &image,
        &geometries[..count],
        &mut rx.locate,
        whole_image_only == 0,
    );
    rx.store(found)
}

/// [`modem_rx_acquire`] for a receiver that has already found a frame: the
/// fiducials are looked for within `radius` pixels of the centres at
/// `io[0..8]` (with their core areas at `io[8..12]`), which the caller writes
/// back from an earlier acquisition. Same results; on any failure the caller
/// searches the whole frame with [`modem_rx_acquire`].
///
/// # Safety
/// As [`modem_rx_free`].
#[no_mangle]
pub unsafe extern "C" fn modem_rx_track(rx: *mut Rx, count: usize, radius: f64) -> i32 {
    // SAFETY: forwarded.
    let Some(rx) = (unsafe { rx_mut(rx) }) else {
        return -1;
    };
    let Some(geometries) = rx.geometries(count) else {
        return -1;
    };
    let mut previous = locate::Fiducials::default();
    for i in 0..4 {
        previous.points[i] = locate::Point {
            x: rx.io[IO_FIDUCIALS + 2 * i],
            y: rx.io[IO_FIDUCIALS + 2 * i + 1],
        };
        let area = rx.io[IO_CORES + i];
        if !(0.0..=u32::MAX as f64).contains(&area) {
            return -1;
        }
        previous.core_areas[i] = area as u32;
    }
    let image = Image {
        data: &rx.image,
        width: rx.width,
        height: rx.height,
    };
    let found = frame::track(
        &image,
        &geometries[..count],
        &mut rx.locate,
        &previous,
        radius,
    );
    rx.store(found)
}
