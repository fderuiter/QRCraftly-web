/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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
 * Determines if a module coordinate lies inside any of the three 7x7 Finder Patterns.
 *
 * @param r - Row coordinate in QR grid.
 * @param c - Column coordinate in QR grid.
 * @param moduleCount - Total number of modules along one dimension.
 * @returns True if inside a finder pattern, false otherwise.
 */
export function isFinderPattern(r: number, c: number, moduleCount: number): boolean {
  if (r < 7 && c < 7) return true; // Top-Left
  if (r < 7 && c >= moduleCount - 7) return true; // Top-Right
  if (r >= moduleCount - 7 && c < 7) return true; // Bottom-Left
  return false;
}
