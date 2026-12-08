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
 * Byte, base64, hex, SHA-256 and colour helpers shared by the packages and the app (ADR 0052).
 */
export { base64ToUtf8, utf8ToBase64 } from './lib/base64';
export { concatBytes } from './lib/bytes';
export { sha256Digest, sha256Hex } from './lib/digest';
export { bytesToHex, hexToBytes } from './lib/hex';
export { sha256 } from './lib/sha256';
export {
  getContrastRatio,
  getLuminance,
  getLuminanceFromLinearRgb,
  getLuminanceFromRgb,
  hexToRgba,
  linearToSrgb,
  normalizeHex,
  rgbToCmyk,
  srgbToLinear,
  SRGB_TO_LINEAR_LUT,
  type CmykColor,
} from './lib/color';
