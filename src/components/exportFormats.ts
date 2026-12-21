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

/** Download formats offered by the generator. */
export type DownloadFormat = 'png' | 'svg' | 'eps' | 'pdf' | 'jpeg' | 'webp';

/** Button and announcement label of each format. */
export const FORMAT_LABELS: Record<DownloadFormat, string> = {
  png: 'PNG',
  svg: 'SVG',
  eps: 'EPS',
  pdf: 'PDF',
  jpeg: 'JPEG',
  webp: 'WebP',
};

/** Raster size presets in pixels. */
export const SIZE_PRESETS = { screen: 512, print: 2048, poster: 4096 } as const;

/** Smallest and largest custom width in pixels. */
export const MIN_SIZE = 128;
export const MAX_SIZE = 8192;

/**
 * Keeps a requested width within the supported range.
 * @param size - Requested width in pixels.
 * @returns A whole number of pixels between 128 and 8192.
 */
export function clampSize(size: number): number {
  return Number.isFinite(size) ? Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(size))) : SIZE_PRESETS.print;
}
