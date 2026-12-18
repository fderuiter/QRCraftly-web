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

import type { QRConfig } from '@/packages/core/types';
import type { RenderImage, RenderSurface } from './surface';
import { fitImageInSquare } from './utils';

/**
 * Draws the background and pattern (such as dashed or dotted) of the outer border.
 *
 * @param ctx - The canvas 2D rendering context.
 * @param config - The QR configuration object specifying border style and colors.
 * @param displaySize - The size of the bordered QR box (the whole canvas unless a frame is drawn).
 * @param borderPx - The thickness of the border in pixels.
 */
export const renderBorder = (
  ctx: RenderSurface,
  config: QRConfig,
  displaySize: number,
  borderPx: number
) => {
  // Draw Border Background
  ctx.fillStyle = config.borderColor;
  ctx.fillRect(0, 0, displaySize, displaySize);

  // Draw Patterns based on style
  if (config.borderStyle === 'dashed' || config.borderStyle === 'dotted') {
    ctx.strokeStyle = config.bgColor; // Use background color for contrast
    ctx.lineWidth = borderPx * 0.2;
    if (config.borderStyle === 'dashed') {
      ctx.setLineDash([borderPx * 0.5, borderPx * 0.5]);
    } else {
      ctx.setLineDash([borderPx * 0.2, borderPx * 0.2]); // Dotted
    }
    ctx.strokeRect(borderPx * 0.5, borderPx * 0.5, displaySize - borderPx, displaySize - borderPx);
    ctx.setLineDash([]); // Reset
  } else if (config.borderStyle === 'double') {
    ctx.strokeStyle = config.bgColor;
    ctx.lineWidth = borderPx * 0.15;
    const offset = borderPx * 0.3;
    ctx.strokeRect(offset, offset, displaySize - offset * 2, displaySize - offset * 2);
  }
};

export const renderBorderDecoration = (
  ctx: RenderSurface,
  config: QRConfig,
  displaySize: number,
  borderPx: number,
  borderLogoImg: RenderImage | null
) => {
  const hasText = Boolean(config.borderText);
  const hasLogo = Boolean(config.borderLogoUrl && borderLogoImg);
  const textIsBottomCenter = config.borderTextPosition === 'bottom-center';
  const logoIsBottomCenter = config.borderLogoPosition !== 'bottom-right';

  const fontSize = borderPx * 0.4;
  const blSize = borderPx * 0.8;
  const bly = displaySize - borderPx + (borderPx - blSize) / 2;

  if (hasText && hasLogo && borderLogoImg && textIsBottomCenter && logoIsBottomCenter) {
    ctx.font = `bold ${fontSize}px sans-serif`;
    const fittedLogo = fitImageInSquare(borderLogoImg, 0, bly, blSize);
    const gap = borderPx * 0.25;
    const maxBandWidth = Math.max(0, displaySize - borderPx * 2);
    const rawTextWidth =
      typeof ctx.measureText === 'function'
        ? ctx.measureText(config.borderText).width
        : config.borderText.length * fontSize * 0.55;
    const maxTextWidth = Math.max(0, maxBandWidth - fittedLogo.width - gap);
    const textWidth = maxTextWidth > 0 ? Math.min(rawTextWidth, maxTextWidth) : rawTextWidth;
    const totalWidth = fittedLogo.width + gap + textWidth;
    const startX = (displaySize - totalWidth) / 2;
    const centerY = displaySize - borderPx / 2;

    ctx.drawImage(borderLogoImg, startX, fittedLogo.y, fittedLogo.width, fittedLogo.height);

    ctx.fillStyle = config.borderTextColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const textX = startX + fittedLogo.width + gap;
    if (maxTextWidth > 0 && rawTextWidth > maxTextWidth) {
      ctx.fillText(config.borderText, textX, centerY, maxTextWidth);
    } else {
      ctx.fillText(config.borderText, textX, centerY);
    }
    return;
  }

  if (hasText) {
    ctx.fillStyle = config.borderTextColor;
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const tx = displaySize / 2;
    const ty = textIsBottomCenter ? displaySize - borderPx / 2 : borderPx / 2;
    ctx.fillText(config.borderText, tx, ty);
  }

  if (hasLogo && borderLogoImg) {
    const blx =
      config.borderLogoPosition === 'bottom-right'
        ? displaySize - borderPx - blSize
        : (displaySize - blSize) / 2;
    const fitted = fitImageInSquare(borderLogoImg, blx, bly, blSize);
    ctx.drawImage(borderLogoImg, fitted.x, fitted.y, fitted.width, fitted.height);
  }
};

