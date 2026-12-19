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

use core::ptr::null_mut;

use qrcraftly_core::abi::{STATUS_BAD_INPUT, STATUS_OK};

use crate::{probe, IO_CORES, IO_IN, IO_OUT, MAX_PIXELS, MAX_SIDE};

use super::*;

#[test]
fn null_rx_returns_error_or_null_across_all_exports() {
    // SAFETY: every FFI entry point documents null as a valid input returning an error sentinel.
    unsafe {
        modem_rx_free(null_mut());
        assert!(modem_rx_io(null_mut()).is_null());
        assert!(modem_rx_image(null_mut(), 16, 16).is_null());
        assert!(modem_rx_input(null_mut(), 16).is_null());
        assert!(modem_rx_output(null_mut()).is_null());
        assert!(modem_rx_grid(null_mut(), 16).is_null());
        assert!(modem_rx_state(null_mut(), 16).is_null());
        assert!(modem_rx_header(null_mut()).is_null());
        assert_eq!(modem_rx_acquire(null_mut(), 1, 0), -1);
        assert_eq!(modem_rx_track(null_mut(), 1, 20.0), -1);
        assert_eq!(modem_rx_sample(null_mut(), 10, 10, 9, 4), STATUS_BAD_INPUT);
        assert_eq!(
            modem_rx_decode(null_mut(), 2, 104, 58, 80, 80, 1, 0, -1.0),
            STATUS_BAD_INPUT
        );
        assert_eq!(
            modem_rx_decode_torn(null_mut(), 2, 104, 58, 80, 80, 1, 0, 1, -1.0, 0, -1),
            STATUS_BAD_INPUT
        );
        assert_eq!(
            modem_frame_encode(null_mut(), 2, 104, 58, 80, 80, 1, 0),
            STATUS_BAD_INPUT
        );
        assert_eq!(modem_rs_encode(null_mut(), 4), STATUS_BAD_INPUT);
        assert_eq!(modem_rs_decode(null_mut(), 10, 4), -1);
        assert_eq!(modem_constellation(null_mut(), 0), 0);
        assert_eq!(modem_homography(null_mut()), 0);
        assert_eq!(modem_probe_grid(null_mut(), 10, 10, 4), -1);
        assert_eq!(modem_probe_flicker(null_mut(), 10), STATUS_BAD_INPUT);
        assert_eq!(modem_probe_edge(null_mut(), 104, 58), 0);
        assert!(modem_probe_cell_size(null_mut(), 104, 58).is_nan());
        assert!(modem_probe_mutual_information(null_mut(), 4).is_nan());
        assert_eq!(modem_crosstalk_fit(null_mut()), 0);
        assert_eq!(modem_crosstalk_rescale(null_mut()), 0);
        assert_eq!(modem_crosstalk_split(null_mut(), 4), STATUS_BAD_INPUT);
    }
}

#[test]
fn buffer_allocators_reject_out_of_range_sizes() {
    let rx = modem_rx_new();
    assert!(!rx.is_null());
    // SAFETY: `rx` came from `modem_rx_new` and is freed at the end of this test.
    unsafe {
        assert!(!modem_rx_io(rx).is_null());
        assert!(!modem_rx_header(rx).is_null());
        assert!(!modem_rx_output(rx).is_null());

        assert!(modem_rx_image(rx, 0, 16).is_null());
        assert!(modem_rx_image(rx, 16, 0).is_null());
        assert!(modem_rx_image(rx, MAX_SIDE + 1, 16).is_null());
        assert!(modem_rx_image(rx, 16, MAX_SIDE + 1).is_null());
        assert!(modem_rx_image(rx, MAX_SIDE, MAX_SIDE).is_null());
        assert!(!modem_rx_image(rx, 32, 24).is_null());

        assert!(modem_rx_input(rx, MAX_PIXELS * 4 + 1).is_null());
        assert!(!modem_rx_input(rx, 16).is_null());

        assert!(modem_rx_grid(rx, MAX_PIXELS + 1).is_null());
        assert!(!modem_rx_grid(rx, 16).is_null());

        assert!(modem_rx_state(rx, (1 << 16) + 1).is_null());
        assert!(!modem_rx_state(rx, 32).is_null());

        modem_rx_free(rx);
    }
}

#[test]
fn acquire_track_and_sample_validate_inputs() {
    let rx = modem_rx_new();
    // SAFETY: `rx` is a valid receiver owned by this test.
    unsafe {
        // No image yet -> bad arguments.
        assert_eq!(modem_rx_acquire(rx, 1, 0), -1);
        assert_eq!(modem_rx_track(rx, 1, 20.0), -1);
        assert_eq!(modem_rx_sample(rx, 10, 10, 9, 4), STATUS_BAD_INPUT);

        // Allocate a valid blank image.
        assert!(!modem_rx_image(rx, 64, 48).is_null());
        // Count 0 or > 64 -> bad arguments.
        assert_eq!(modem_rx_acquire(rx, 0, 0), -1);
        assert_eq!(modem_rx_acquire(rx, 65, 0), -1);

        // Non-integer / invalid geometry -> bad arguments.
        let io = core::slice::from_raw_parts_mut(modem_rx_io(rx), 256);
        io[IO_IN] = 104.5;
        io[IO_IN + 1] = 58.0;
        assert_eq!(modem_rx_acquire(rx, 1, 0), -1);

        // Valid geometry on blank image -> 1 (no fiducials).
        io[IO_IN] = 104.0;
        io[IO_IN + 1] = 58.0;
        assert_eq!(modem_rx_acquire(rx, 1, 1), 1);

        // Invalid negative core area in track -> -1.
        io[IO_CORES] = -1.0;
        assert_eq!(modem_rx_track(rx, 1, 20.0), -1);

        // Sample rejects zero cols and symbol counts outside 1..=16.
        assert_eq!(modem_rx_sample(rx, 0, 10, 9, 4), STATUS_BAD_INPUT);
        assert_eq!(modem_rx_sample(rx, 10, 10, 9, 0), STATUS_BAD_INPUT);
        assert_eq!(modem_rx_sample(rx, 10, 10, 9, 17), STATUS_BAD_INPUT);
        assert_eq!(modem_rx_sample(rx, 4, 4, 9, 4), STATUS_OK);

        modem_rx_free(rx);
    }
}

#[test]
fn decode_encode_and_rs_validate_inputs_and_round_trip() {
    let rx = modem_rx_new();
    // SAFETY: `rx` is a valid receiver owned by this test.
    unsafe {
        // Invalid capacity (packet_bytes == 0).
        assert_eq!(
            modem_rx_decode(rx, 2, 104, 58, 0, 80, 1, 0, -1.0),
            STATUS_BAD_INPUT
        );
        // Valid capacity but grid length mismatch.
        assert_eq!(
            modem_rx_decode(rx, 2, 104, 58, 80, 80, 1, 0, -1.0),
            STATUS_BAD_INPUT
        );
        // Torn decode rejects out-of-range carry_side and mismatched input/grid lengths.
        assert_eq!(
            modem_rx_decode_torn(rx, 2, 104, 58, 80, 80, 1, 0, 1, -1.0, 0, 2),
            STATUS_BAD_INPUT
        );
        assert_eq!(
            modem_rx_decode_torn(rx, 2, 104, 58, 80, 80, 1, 0, 1, -1.0, 0, -2),
            STATUS_BAD_INPUT
        );
        // Frame encode rejects invalid capacity.
        assert_eq!(
            modem_frame_encode(rx, 0, 104, 58, 80, 80, 1, 0),
            STATUS_BAD_INPUT
        );

        // Reed-Solomon encode/decode validation and round-trip.
        assert!(!modem_rx_input(rx, 250).is_null());
        assert_eq!(modem_rs_encode(rx, 10), STATUS_BAD_INPUT);
        assert_eq!(modem_rs_decode(rx, 256, 4), -1);
        assert_eq!(modem_rs_decode(rx, 10, 12), -1);

        let inp = core::slice::from_raw_parts_mut(modem_rx_input(rx, 5), 5);
        inp.copy_from_slice(&[10, 20, 30, 40, 50]);
        assert_eq!(modem_rs_encode(rx, 4), STATUS_OK);
        let encoded = core::slice::from_raw_parts(modem_rx_output(rx), 9).to_vec();
        let dec_in = core::slice::from_raw_parts_mut(modem_rx_input(rx, 9), 9);
        dec_in.copy_from_slice(&encoded);
        dec_in[0] ^= 0xff;
        assert_eq!(modem_rs_decode(rx, 9, 4), 1);
        let decoded = core::slice::from_raw_parts(modem_rx_output(rx), 5);
        assert_eq!(decoded, &[10, 20, 30, 40, 50]);

        // Constellation unknown id returns 0; known id (2 = 2 bits -> 4 symbols) returns 4.
        assert_eq!(modem_constellation(rx, 0), 0);
        assert_eq!(modem_constellation(rx, 999), 0);
        assert_eq!(modem_constellation(rx, 2), 4);

        // Degenerate homography returns 0.
        let io = core::slice::from_raw_parts_mut(modem_rx_io(rx), 256);
        io[IO_IN..IO_IN + 16].fill(0.0);
        assert_eq!(modem_homography(rx), 0);

        modem_rx_free(rx);
    }
}

#[test]
fn probe_and_crosstalk_exports_validate_inputs() {
    let rx = modem_rx_new();
    // SAFETY: `rx` is a valid receiver owned by this test.
    unsafe {
        // Probe grid rejects zero cols, invalid size, mismatched buffers, and out-of-range symbols.
        assert_eq!(modem_probe_grid(rx, 0, 10, 4), -1);
        assert_eq!(modem_probe_grid(rx, 10, 10, 1), -1);
        assert_eq!(modem_probe_grid(rx, 10, 10, 17), -1);
        assert_eq!(modem_probe_grid(rx, 4, 4, 4), -1);

        let cells = 16usize;
        let grid = core::slice::from_raw_parts_mut(modem_rx_grid(rx, cells), cells * 5);
        grid.fill(0);
        let input = core::slice::from_raw_parts_mut(modem_rx_input(rx, cells * 2), cells * 2);
        input.fill(0);
        let state_len = probe::grid_state_len(4);
        let state = core::slice::from_raw_parts_mut(modem_rx_state(rx, state_len), state_len);
        state.fill(0.0);
        // Symbol >= size must be rejected.
        grid[0] = 4;
        assert_eq!(modem_probe_grid(rx, 4, 4, 4), -1);

        // Probe flicker rejects 0 cells or mismatched grid length.
        assert_eq!(modem_probe_flicker(rx, 0), STATUS_BAD_INPUT);
        assert_eq!(modem_probe_flicker(rx, 8), STATUS_BAD_INPUT);
        assert_eq!(modem_probe_flicker(rx, cells as u32), STATUS_OK);

        // Probe edge rejects missing image or too few rows.
        assert_eq!(modem_probe_edge(rx, 104, 58), 0);
        assert!(!modem_rx_image(rx, 32, 32).is_null());
        assert_eq!(modem_probe_edge(rx, 104, 4), 0);

        // Mutual information rejects invalid sizes or short state.
        assert!(modem_probe_mutual_information(rx, 0).is_nan());
        assert!(modem_probe_mutual_information(rx, 17).is_nan());
        assert_eq!(modem_probe_mutual_information(rx, 4), 0.0);

        // Crosstalk split rejects mismatched input length and succeeds when matching.
        assert_eq!(modem_crosstalk_split(rx, 4), STATUS_BAD_INPUT);
        assert!(!modem_rx_input(rx, 16).is_null());
        let io = core::slice::from_raw_parts_mut(modem_rx_io(rx), 256);
        io[IO_IN..IO_IN + 13].fill(0.0);
        io[IO_OUT] = -1.0;
        assert_eq!(modem_crosstalk_split(rx, 4), STATUS_OK);

        modem_rx_free(rx);
    }
}
