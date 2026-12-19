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

//! Stable `extern "C"` FFI exports for the optical-modem WebAssembly module.

mod crosstalk;
mod decode;
mod probe;
mod rx;
#[cfg(test)]
mod tests;

pub use crosstalk::{modem_crosstalk_fit, modem_crosstalk_rescale, modem_crosstalk_split};
pub use decode::{
    modem_constellation, modem_frame_encode, modem_homography, modem_rs_decode, modem_rs_encode,
    modem_rx_decode, modem_rx_decode_torn, modem_rx_sample,
};
pub use probe::{
    modem_probe_cell_size, modem_probe_edge, modem_probe_flicker, modem_probe_grid,
    modem_probe_mutual_information,
};
pub use rx::{
    modem_rx_acquire, modem_rx_free, modem_rx_grid, modem_rx_header, modem_rx_image,
    modem_rx_input, modem_rx_io, modem_rx_new, modem_rx_output, modem_rx_state, modem_rx_track,
};
