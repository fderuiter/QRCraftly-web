/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

import { type QRConfig, SocialFormat, TemplateStyle } from '@/packages/core/types';
import { SOCIAL_DIMENSIONS } from '@/packages/qr-export/social';

/**
 * Interface representing the computed dimensions and pixel scaling properties for a canvas.
 */
export interface CanvasDimensions {
  useTemplate: boolean;
  displayWidth: number;
  displayHeight: number;
  pixelWidth: number;
  pixelHeight: number;
  pixelRatio: number;
}

/**
 * Calculates display dimensions and physical pixel dimensions for a canvas based on
 * template configuration, base display size, and device pixel ratio.
 *
 * @param config - Configuration object containing template style and social format options.
 * @param size - Base display resolution size in CSS pixels.
 * @param customPixelRatio - Optional explicit pixel ratio. If omitted, defaults to window.devicePixelRatio or 1.
 * @returns Object containing template status, display dimensions, pixel dimensions, and resolved pixel ratio.
 */
export function calculateCanvasDimensions(
  config: Pick<QRConfig, 'templateStyle' | 'socialFormat'>,
  size: number,
  customPixelRatio?: number
): CanvasDimensions {
  const pixelRatio =
    customPixelRatio ??
    (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

  const useTemplate =
    config.templateStyle !== TemplateStyle.NONE ||
    config.socialFormat !== SocialFormat.SQUARE_1_1;

  const displayWidth = size;
  let displayHeight = size;

  if (useTemplate) {
    const { width: fw, height: fh } = SOCIAL_DIMENSIONS[config.socialFormat];
    displayHeight = Math.round((size * fh) / fw);
  }

  return {
    useTemplate,
    displayWidth,
    displayHeight,
    pixelWidth: displayWidth * pixelRatio,
    pixelHeight: displayHeight * pixelRatio,
    pixelRatio,
  };
}
