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

//! QRCraftly Optical's kernels (#1198): everything the colour modem
//! (`src/packages/optical-modem`) and the colour layer of the QR transfer
//! (`src/packages/optical-transfer`) compute per frame. The TypeScript side
//! keeps the shell: drawing frames, the channel simulator, the GPU kernel,
//! the camera and the profile ladder.
//!
//! - [`locate`]: the corner fiducials and the homography.
//! - [`sample`]: the per-cell decode kernel (the constellation slicer).
//! - [`frame`]: acquiring a frame and reading its header.
//! - [`codec`] and [`rs`]: the frame codec over the shared Reed-Solomon code.
//! - [`tear`]: decoding a capture torn between two frames.
//! - [`constellation`]: the symbol colours.
//! - [`probe`]: the channel probe's per-frame analysis.
//! - [`crosstalk`]: colour cross-talk unmixing.
//!
//! Every call goes through a receiver, `Rx`, made once with `modem_rx_new`.
//! It owns every buffer the kernels use and keeps them from frame to frame,
//! so nothing is allocated per frame once the largest frame has been seen
//! (freed blocks only come back for blocks of the same size class).
//! The caller writes into and reads from these buffers:
//!
//! - the image (`modem_rx_image`): RGBA pixels, row by row;
//! - `input` and `output` (`modem_rx_input`, `modem_rx_output`): bytes;
//! - the grid (`modem_rx_grid`): per data cell a symbol, then per cell a
//!   confidence, then per cell three mean bytes;
//! - the state (`modem_rx_state`): a probe pattern's running totals;
//! - `io` (`modem_rx_io`): 256 `f64` for small numbers. Slots 0 to 7 hold the
//!   fiducial centres, 8 to 11 their core areas, 12 to 20 the homography (as
//!   `f32` values), 21 to 68 the palette (red, green, blue per symbol), 69 and
//!   70 the sequence the top and the bottom header strip gave alone (-1 for
//!   none), 72 to 127 a call's other results and 128 to 255 a call's other
//!   arguments.
//!
//! Integer arithmetic decides what a receiver reads; coordinates use `f32`
//! steps in a fixed order and the rest `f64` in the order the TypeScript
//! receiver used, so every engine gives the same bits.

#![cfg_attr(target_arch = "wasm32", no_std)]

extern crate alloc;

#[cfg(target_arch = "wasm32")]
qrcraftly_core::module_exports!();

pub mod codec;
pub mod colour;
pub mod constellation;
pub mod crosstalk;
pub mod ffi;
pub mod fmath;
pub mod frame;
pub mod layout;
pub mod locate;
pub mod probe;
pub mod rs;
pub mod sample;
pub mod tear;

pub use ffi::*;

use alloc::vec::Vec;

use crate::layout::Grid;

/// RGBA pixels, laid out like a canvas `ImageData`.
pub struct Image<'a> {
    pub data: &'a [u8],
    pub width: usize,
    pub height: usize,
}

/// `io` slot of the four fiducial centres (x, y pairs).
pub const IO_FIDUCIALS: usize = 0;
/// `io` slot of the four core areas.
pub const IO_CORES: usize = 8;
/// `io` slot of the homography, nine values.
pub const IO_HOMOGRAPHY: usize = 12;
/// `io` slot of the palette, three values per symbol.
pub const IO_PALETTE: usize = 21;
/// `io` slot of the sequences the two header strips gave alone.
pub const IO_STRIPS: usize = 69;
/// `io` slot of a call's other results.
pub const IO_OUT: usize = 72;
/// `io` slot of a call's other arguments.
pub const IO_IN: usize = 128;

/// Widest or tallest image accepted.
pub(crate) const MAX_SIDE: usize = 8192;
/// Most pixels in one image.
pub(crate) const MAX_PIXELS: usize = 1 << 25;

/// One receiver: every buffer the kernels use, kept from call to call.
pub struct Rx {
    pub(crate) io: [f64; 256],
    pub(crate) image: Vec<u8>,
    pub(crate) width: usize,
    pub(crate) height: usize,
    pub(crate) input: Vec<u8>,
    pub(crate) output: Vec<u8>,
    pub(crate) grid: Vec<u8>,
    pub(crate) state: Vec<f64>,
    pub(crate) header: [u8; frame::HEADER_MESSAGE_BYTES],
    pub(crate) locate: locate::Scratch,
    pub(crate) decode: codec::DecodeScratch,
    pub(crate) tear: tear::TearScratch,
    pub(crate) stream: Vec<u8>,
    pub(crate) message: Vec<u8>,
}

impl Rx {
    pub(crate) fn new() -> Rx {
        Rx {
            io: [0.0; 256],
            image: Vec::new(),
            width: 0,
            height: 0,
            input: Vec::new(),
            output: Vec::new(),
            grid: Vec::new(),
            state: Vec::new(),
            header: [0; frame::HEADER_MESSAGE_BYTES],
            locate: locate::Scratch::default(),
            decode: codec::DecodeScratch::default(),
            tear: tear::TearScratch::default(),
            stream: Vec::new(),
            message: Vec::new(),
        }
    }

    pub(crate) fn image(&self) -> Image<'_> {
        Image {
            data: &self.image,
            width: self.width,
            height: self.height,
        }
    }

    pub(crate) fn homography(&self) -> [f32; 9] {
        core::array::from_fn(|i| self.io[IO_HOMOGRAPHY + i] as f32)
    }

    pub(crate) fn has_image(&self) -> bool {
        self.width > 0 && self.height > 0
    }

    /// The `count` geometries at `io[128..]`, or `None` for bad arguments or
    /// no image.
    pub(crate) fn geometries(&self, count: usize) -> Option<[Grid; 64]> {
        if !self.has_image() || count == 0 || count > 64 {
            return None;
        }
        let mut geometries = [Grid { cols: 0, rows: 0 }; 64];
        for (i, slot) in geometries.iter_mut().enumerate().take(count) {
            let (cols, rows) = (self.io[IO_IN + 2 * i], self.io[IO_IN + 2 * i + 1]);
            match Grid::new(cols as u32, rows as u32) {
                Some(grid) if cols == grid.cols as f64 && rows == grid.rows as f64 => *slot = grid,
                _ => return None,
            }
        }
        Some(geometries)
    }

    /// Writes what an acquisition found to `io` and the header, and returns
    /// its status.
    pub(crate) fn store(&mut self, found: frame::Acquisition) -> i32 {
        match found.fiducials {
            Some(fiducials) => {
                for (i, p) in fiducials.points.iter().enumerate() {
                    self.io[IO_FIDUCIALS + 2 * i] = p.x;
                    self.io[IO_FIDUCIALS + 2 * i + 1] = p.y;
                }
                for (i, &area) in fiducials.core_areas.iter().enumerate() {
                    self.io[IO_CORES + i] = area as f64;
                }
            }
            None => self.io[IO_CORES..IO_CORES + 4].fill(-1.0),
        }
        match found.result {
            Ok(acquired) => {
                self.header = acquired.header;
                for (i, seq) in acquired.strips.iter().enumerate() {
                    self.io[IO_STRIPS + i] = seq.map_or(-1.0, |s| s as f64);
                }
                for (i, &v) in acquired.homography.iter().enumerate() {
                    self.io[IO_HOMOGRAPHY + i] = v as f64;
                }
                for (i, &v) in acquired.palette[..acquired.symbols * 3].iter().enumerate() {
                    self.io[IO_PALETTE + i] = v as f64;
                }
                0
            }
            Err(failure) => {
                self.io[IO_STRIPS..IO_STRIPS + 2].fill(-1.0);
                failure as i32
            }
        }
    }
}

/// Resizes a buffer to exactly `len` items, keeping its capacity, and returns it.
pub(crate) fn sized<T: Copy + Default>(buffer: &mut Vec<T>, len: usize) -> &mut [T] {
    if buffer.len() < len {
        buffer.resize(len, T::default());
    } else {
        buffer.truncate(len);
    }
    &mut buffer[..]
}

/// # Safety
/// `rx` is null or came from [`modem_rx_new`] and was not freed.
pub(crate) unsafe fn rx_mut<'a>(rx: *mut Rx) -> Option<&'a mut Rx> {
    // SAFETY: guaranteed by the caller.
    unsafe { rx.as_mut() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sized_preserves_capacity_when_shrinking() {
        let mut buf: Vec<u8> = Vec::new();
        assert_eq!(sized(&mut buf, 64).len(), 64);
        let cap = buf.capacity();
        assert_eq!(sized(&mut buf, 16).len(), 16);
        assert_eq!(buf.capacity(), cap);
    }

    #[test]
    fn geometries_validates_image_count_and_grid_values() {
        let mut rx = Rx::new();
        assert!(rx.geometries(1).is_none());

        rx.width = 64;
        rx.height = 48;
        assert!(rx.geometries(0).is_none());
        assert!(rx.geometries(65).is_none());

        rx.io[IO_IN] = 104.0;
        rx.io[IO_IN + 1] = 58.0;
        let grids = rx.geometries(1).expect("valid geometry");
        assert_eq!(
            grids[0],
            Grid {
                cols: 104,
                rows: 58
            }
        );

        rx.io[IO_IN] = 104.25;
        assert!(rx.geometries(1).is_none());
    }

    #[test]
    fn store_writes_failure_sentinels_to_io() {
        let mut rx = Rx::new();
        let status = rx.store(frame::Acquisition {
            fiducials: None,
            result: Err(frame::Failure::NoFiducials),
        });
        assert_eq!(status, frame::Failure::NoFiducials as i32);
        assert_eq!(&rx.io[IO_CORES..IO_CORES + 4], &[-1.0; 4]);
        assert_eq!(&rx.io[IO_STRIPS..IO_STRIPS + 2], &[-1.0; 2]);
    }
}
