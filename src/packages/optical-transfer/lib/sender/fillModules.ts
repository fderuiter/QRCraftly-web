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

/** One QR module matrix, row by row, non-zero for dark. */
export interface ModuleMatrix {
  size: number;
  data: Uint8Array;
}

/**
 * Fills the dark modules of a matrix whose top-left module is at `(left, top)`, merging
 * horizontal runs of adjacent dark modules into single `fillRect` calls with zero allocations.
 * @param ctx - The canvas context (caller sets `fillStyle`).
 * @param matrix - The module matrix to paint.
 * @param left - X coordinate of the top-left module.
 * @param top - Y coordinate of the top-left module.
 * @param modulePx - Side length of one module in the context's coordinate space.
 */
export function fillModules(
  ctx: CanvasRenderingContext2D,
  matrix: ModuleMatrix,
  left: number,
  top: number,
  modulePx: number,
): void {
  for (let row = 0; row < matrix.size; row++) {
    const y = top + row * modulePx;
    let run = -1;
    // One rectangle per run of dark modules keeps a v25 tile to a few thousand fills.
    for (let column = 0; column <= matrix.size; column++) {
      const dark = column < matrix.size && matrix.data[row * matrix.size + column] !== 0;
      if (dark && run < 0) run = column;
      if (!dark && run >= 0) {
        ctx.fillRect(left + run * modulePx, y, (column - run) * modulePx, modulePx);
        run = -1;
      }
    }
  }
}
