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

import type { QRConfig, QRModules } from '@/packages/core/types';
import { calculateLayout, getLogoMetrics, getIsCoveredByLogo } from './utils';
import { createModuleGradient, renderModules, type ModuleRenderOptions } from './modules';
import { renderEyes } from './eyes';
import { renderLogo } from './logo';
import type { MazeData } from './maze';
import { getBorderEngine, getFrameEngine, getMazeEngine, getMosaicEngine } from './engineStore';
import type { RenderImage, RenderSurface } from './surface';

/**
 * Renders the QR code onto the canvas.
 * This function handles module generation, styling, and logo embedding.
 */
export const drawQR = (
  ctx: CanvasRenderingContext2D,
  modules: QRModules,
  config: QRConfig,
  logoImg: HTMLImageElement | null,
  borderLogoImg: HTMLImageElement | null,
  size: number,
  mazeData?: MazeData | null,
  options?: ModuleRenderOptions
) => {
  const canvas = ctx.canvas;

  // Setup scaling
  const pixelRatio = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
  const displaySize = size;
  const rawSize = displaySize * pixelRatio;

  // Set the actual resolution of the canvas
  canvas.width = rawSize;
  canvas.height = rawSize;

  // Clear canvas initially
  ctx.clearRect(0, 0, rawSize, rawSize);

  try {
    const moduleCount = modules.size;

    ctx.scale(pixelRatio, pixelRatio);

    drawQRInternal(
      ctx,
      modules,
      config,
      logoImg,
      borderLogoImg,
      displaySize,
      moduleCount,
      false,
      mazeData,
      options
    );

  } catch (err) {
    console.warn("QR generation failed:", err);
  }
};

/**
 * Core rendering logic shared between the canvas and SVG export paths.
 * Works in logical display-pixel coordinates (no HiDPI scaling applied).
 *
 * @param ctx   Any context that satisfies the canvas 2D drawing API subset used here.
 * @param modules  The raw QR module data.
 * @param config   The QR configuration.
 * @param logoImg  Pre-loaded logo image (or null).
 * @param borderLogoImg Pre-loaded border-logo image (or null).
 * @param displaySize  The logical size in pixels to draw into.
 * @param moduleCount  Number of modules (rows/cols) in the QR grid.
 * @param isVirtual Whether rendering in virtual/offscreen mode.
 * @param mazeData Optional pre-computed maze overlay data.
 * @param options Optional module rendering options.
 */
export const drawQRInternal = (
  ctx: RenderSurface,
  modules: QRModules,
  config: QRConfig,
  logoImg: RenderImage | null,
  borderLogoImg: RenderImage | null,
  displaySize: number,
  moduleCount: number,
  isVirtual: boolean = false,
  mazeData?: MazeData | null,
  options?: ModuleRenderOptions
) => {
  const canFill = ctx && typeof ctx.fillRect === 'function';
  if (!canFill) {
    return;
  }

  // Modules are cut out for the logo only when there is a logo image to draw there, so a
  // logo that failed to load never leaves an empty hole in the code (#1257).
  if (config.logoUrl && !logoImg) {
    config = { ...config, logoUrl: null };
  }

  // 1. Calculate Layout
  const layout = calculateLayout(config, displaySize, moduleCount);
  const { drawX, drawY, drawSize, cellSize, borderPx, quietPx } = layout;

  // 2. Calculate Logo Metrics
  const logoMetrics = getLogoMetrics(config, moduleCount, cellSize);

  // 3. Render Backgrounds, Frame & Border, back to front, so the full-canvas
  // background never paints over the frame or CTA badge.
  const isBackgroundFilled = config.bgColor !== 'transparent' && !config.isLuminanceMaskingEnabled;
  if (isBackgroundFilled) {
    ctx.fillStyle = config.bgColor;
    ctx.fillRect(0, 0, displaySize, displaySize);
  }

  if (config.frameStyle && config.frameStyle !== 'none') {
    getFrameEngine()?.renderFrame(ctx, config, displaySize, layout);
  }

  // The border surrounds the QR box only, which is the whole canvas when there is no frame.
  const hasBorder = config.isBorderEnabled && config.borderSize > 0;
  const borderEngine = hasBorder ? getBorderEngine() : null;
  const boxX = drawX - quietPx - borderPx;
  const boxY = drawY - quietPx - borderPx;
  const boxSize = drawSize + (quietPx + borderPx) * 2;
  if (hasBorder) {
    if (borderEngine) {
      ctx.save();
      ctx.translate(boxX, boxY);
      borderEngine.renderBorder(ctx, config, boxSize, borderPx);
      ctx.restore();
    }
    // Fill the background over the quiet zone and the modules, inside the border band
    if (isBackgroundFilled) {
      ctx.fillStyle = config.bgColor;
      ctx.fillRect(drawX - quietPx, drawY - quietPx, drawSize + quietPx * 2, drawSize + quietPx * 2);
    }
  }

  // 4. Render Modules (or the Mosaic QR tiles, which include the finder patterns)
  const mosaicEngine = config.mosaicImageUrl ? getMosaicEngine() : null;
  const mosaicSource = mosaicEngine ? mosaicEngine.getMosaicSource(config.mosaicImageUrl) : undefined;
  let sharedRenderOptions: ModuleRenderOptions | undefined = options;
  if (mosaicEngine && mosaicSource) {
    const plan = mosaicEngine.getCachedMosaicPlan(modules, mosaicSource, {
      mode: config.mosaicMode ?? mosaicEngine.DEFAULT_MOSAIC_OPTIONS.mode,
      contrast: config.mosaicContrast ?? mosaicEngine.DEFAULT_MOSAIC_OPTIONS.contrast,
    });
    mosaicEngine.renderMosaic(ctx, plan, drawX, drawY, cellSize, getIsCoveredByLogo(config, moduleCount, logoMetrics));
  } else {
    const moduleGradient = (!options?.fgColorDark && !config.fgColorDark && config.gradientType && config.gradientType !== 'none')
      ? (options?.moduleGradient !== undefined ? options.moduleGradient : createModuleGradient(ctx, config, drawX, drawY, drawSize))
      : null;
    sharedRenderOptions = { ...options, moduleGradient };
    renderModules(ctx, modules, config, drawX, drawY, cellSize, moduleCount, logoMetrics, isVirtual, sharedRenderOptions);
  }

  // 4b. Render Maze (if enabled)
  if (config.isMazeEnabled) {
    getMazeEngine()?.renderMaze(ctx, modules, config, drawX, drawY, cellSize, moduleCount, mazeData);
  }

  // 5. Render Eyes
  if (!mosaicSource) {
    renderEyes(ctx, config, drawX, drawY, cellSize, moduleCount, sharedRenderOptions);
  }

  // 6. Render Center Logo
  renderLogo(ctx, config, logoImg, layout, logoMetrics);

  // 7. Render Border Decorations
  if (hasBorder && borderEngine) {
    ctx.save();
    ctx.translate(boxX, boxY);
    borderEngine.renderBorderDecoration(ctx, config, boxSize, borderPx, borderLogoImg);
    ctx.restore();
  }
};
