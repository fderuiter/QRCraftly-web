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

/**
 * Receive-side limits. A transfer's claimed size comes from whoever is showing the stream, so every
 * allocation is bounded before it happens. The values are documented in `docs/ABUSE_PROTECTIONS.md`.
 */

/** Largest file the receiver accepts, in bytes (100 MB; hours of optical transfer at today's rates). */
export const MAX_RECEIVE_BYTES = 100 * 1024 * 1024;

/**
 * Largest fountain message the receiver accepts: the file plus the session header (name, type, hash)
 * and the few bytes by which deflate can expand incompressible data.
 */
export const MAX_RECEIVE_MESSAGE_BYTES = MAX_RECEIVE_BYTES + 1024 * 1024;

/** Most files one transfer carries. */
export const MAX_BUNDLE_ENTRIES = 1000;

/** Room a bundle's file index gets beyond the files' own bytes. */
export const MAX_INDEX_BYTES = 1024 * 1024;

/** Source block count above which a new stream must repeat 8 times before decoder tables are built. */
export const LARGE_BLOCK_COUNT = 1 << 16;

/** Source block count above which a claimed BC-UR stream is refused (bounds alias-table and mixing work). */
export const MAX_BCUR_FRAGMENTS = 1 << 16;

/**
 * Most source symbols in one block of the outer code (#1176). Matches `MAX_SOURCE_SYMBOLS` in
 * `crates/prism-fec/src/code.rs`. A block's decoder holds about L x L bits (L = K plus 3% and 8),
 * 8.9 MB at this cap.
 */
export const MAX_FEC_SOURCE_SYMBOLS = 8192;

/** Largest outer-code symbol in bytes. Matches `MAX_SYMBOL_BYTES` in `crates/prism-fec/src/code.rs`. */
export const MAX_FEC_SYMBOL_BYTES = 1024;

/** Largest video a person may upload to be scanned for a transfer, in bytes (500 MB). */
export const MAX_VIDEO_UPLOAD_BYTES = 500 * 1024 * 1024;

/** Formats a byte count for a limit message, e.g. `100 MB`. */
export function formatLimit(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}
