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

import { QRStyle } from '@/packages/core/types';

/**
 * Calculates the style-adaptive default maze path width clearance limit.
 * Standard range: 0.10 to 0.50 (10% to 50% of cell size).
 *
 * @param style - Optional QR module style.
 * @param configPathWidth - Optional explicit path width override.
 * @returns Clamped maze path width ratio in [0.10, 0.50].
 */
export function getStyleAdaptiveMazePathWidth(style?: QRStyle, configPathWidth?: number): number {
  if (typeof configPathWidth === 'number' && !isNaN(configPathWidth)) {
    return Math.max(0.10, Math.min(0.50, configPathWidth));
  }
  switch (style) {
    case QRStyle.STARBURST:
      return 0.12;
    case QRStyle.HIVE:
      return 0.15;
    case QRStyle.FLUID:
    case QRStyle.CIRCUIT:
      return 0.18;
    case QRStyle.SWISS:
      return 0.20;
    case QRStyle.STANDARD:
    case QRStyle.MODERN:
    case QRStyle.GRUNGE:
    default:
      return 0.25;
  }
}
