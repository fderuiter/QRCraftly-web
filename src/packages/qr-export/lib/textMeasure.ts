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

import { parseCanvasFont } from './canvasFont';

let cachedCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;

function getMeasuringContext(): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  if (cachedCtx) return cachedCtx;
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(1, 1);
      cachedCtx = canvas.getContext('2d');
      if (cachedCtx) return cachedCtx;
    }
  } catch {
    // Ignore error and fall back to DOM canvas or character-width estimate
  }
  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const canvas = document.createElement('canvas');
      cachedCtx = canvas.getContext('2d');
      if (cachedCtx) return cachedCtx;
    }
  } catch {
    // Ignore error and fall back to character-width estimate
  }
  return null;
}

/** Measures text width using a real canvas when available, else estimates from the font size. */
export function measureCanvasTextWidth(text: string, font: string): number {
  try {
    const measuringCtx = getMeasuringContext();
    if (measuringCtx && typeof measuringCtx.measureText === 'function') {
      measuringCtx.font = font;
      const metrics = measuringCtx.measureText(text);
      if (metrics && typeof metrics.width === 'number' && metrics.width > 0) {
        return metrics.width;
      }
    }
  } catch {
    // Fall back to the estimate below
  }
  return text.length * parseCanvasFont(font).fontSize * 0.55;
}
