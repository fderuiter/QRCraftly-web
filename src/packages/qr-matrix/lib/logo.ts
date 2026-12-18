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
import { fitImageInSquare, type LayoutMetrics, type LogoMetrics } from './utils';
import type { RenderImage, RenderSurface } from './surface';

export const renderLogo = (
  ctx: RenderSurface,
  config: QRConfig,
  logoImg: RenderImage | null,
  layout: Pick<LayoutMetrics, 'drawX' | 'drawY' | 'drawSize'>,
  logoMetrics: LogoMetrics
) => {
  if (config.logoUrl && logoImg) {
    const { logoSizePx, logoPaddingPx } = logoMetrics;
    const centerX = layout.drawX + layout.drawSize / 2;
    const centerY = layout.drawY + layout.drawSize / 2;
    const lx = centerX - logoSizePx / 2;
    const ly = centerY - logoSizePx / 2;

    if (config.logoPaddingStyle !== 'none') {
      const bgColor = config.logoBackgroundColor || config.bgColor;
      if (bgColor && bgColor !== 'transparent') {
        drawLogoBackground(
          ctx,
          centerX,
          centerY,
          logoSizePx,
          logoPaddingPx,
          config.logoPaddingStyle,
          bgColor
        );
      }
    }

    const fitted = fitImageInSquare(logoImg, lx, ly, logoSizePx);
    ctx.drawImage(logoImg, fitted.x, fitted.y, fitted.width, fitted.height);
  }
};

/**
 * Draws a circular or rectangular logo background padding mask.
 * @param ctx The canvas context.
 * @param centerX The horizontal center of the QR matrix in display pixels.
 * @param centerY The vertical center of the QR matrix in display pixels.
 * @param logoSizePx The width/height of the logo.
 * @param logoPaddingPx The size of the padding around the logo.
 * @param paddingStyle The style of padding ('circle' or 'square').
 * @param backgroundColor The fill color.
 */
export const drawLogoBackground = (
  ctx: RenderSurface,
  centerX: number,
  centerY: number,
  logoSizePx: number,
  logoPaddingPx: number,
  paddingStyle: 'circle' | 'square' | string,
  backgroundColor: string
) => {
  if (!backgroundColor || backgroundColor === 'transparent') return;
  ctx.fillStyle = backgroundColor;
  if (paddingStyle === 'circle') {
    ctx.beginPath();
    const radius = (logoSizePx / 2) + logoPaddingPx;
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const lx = centerX - logoSizePx / 2;
    const ly = centerY - logoSizePx / 2;
    ctx.fillRect(lx - logoPaddingPx, ly - logoPaddingPx, logoSizePx + (logoPaddingPx * 2), logoSizePx + (logoPaddingPx * 2));
  }
};
