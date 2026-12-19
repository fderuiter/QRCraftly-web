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

import { type QRConfig, SocialFormat, TemplateStyle } from '@/packages/core/types';
import { validateConfigAsync } from '@/packages/qr-payload/contracts';
import { buildMatrix, drawQRInternal, ensureRenderEngines, loadQrEncoder, type QrEncoder } from '@/packages/qr-matrix';
import type { MazeData } from '@/packages/qr-matrix/maze';
import { getCachedAsset } from './assetCache';
import { drawWithTemplate } from './templateRenderer';
import { SOCIAL_DIMENSIONS } from './socialDimensions';
import { PayloadRejectedError } from './svgExport';

/** How long an export waits for a logo image before drawing without it. */
const IMAGE_LOAD_TIMEOUT_MS = 5000;

/** Optional pre-allocated resources reused across repeated `renderQRRaster` calls. */
export interface RenderQRRasterOptions {
  /** Canvas to draw onto and return instead of allocating a fresh one per call. */
  canvas?: HTMLCanvasElement;
  /** Pre-decoded center logo image; when defined (including `null`), skips loading `config.logoUrl`. */
  logoImg?: HTMLImageElement | null;
  /** Pre-decoded border logo image; when defined (including `null`), skips loading `config.borderLogoUrl`. */
  borderLogoImg?: HTMLImageElement | null;
  /** Pre-loaded QR encoder; avoids awaiting `loadQrEncoder()` on every call. */
  encoder?: QrEncoder;
}

/** Batch-preloaded encoder and decoded logo images for `renderQRRaster`. */
export interface PreloadedRasterAssets {
  encoder: QrEncoder;
  logoImg: HTMLImageElement | null;
  borderLogoImg: HTMLImageElement | null;
}

/** Loads an image for drawing, or resolves `null` when it cannot be loaded in time. */
function loadImage(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  const src = getCachedAsset(url) ?? url;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), IMAGE_LOAD_TIMEOUT_MS);
    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => finish(null);
    img.src = src;
    if (img.complete && img.naturalWidth > 0) finish(img);
  });
}

/**
 * Preloads the QR encoder, decoded center and border logo images (preferring cached
 * preflight data URIs), and any Mosaic source image once per batch.
 *
 * @param config - Shared styling configuration for the batch.
 */
export async function preloadRasterAssets(config: QRConfig): Promise<PreloadedRasterAssets> {
  const mosaicUrl = config.mosaicImageUrl;
  const [encoder, logoImg, borderLogoImg] = await Promise.all([
    loadQrEncoder(),
    loadImage(config.logoUrl),
    loadImage(config.isBorderEnabled ? config.borderLogoUrl : null),
    ensureRenderEngines(config),
    mosaicUrl
      ? import('@/packages/qr-matrix/mosaic').then(({ loadMosaicSource }) => loadMosaicSource(mosaicUrl))
      : null,
  ]);
  return { encoder, logoImg, borderLogoImg };
}

/**
 * Renders the code for `config` onto a canvas `width` pixels wide, with the same renderer
 * as the preview. Raster exports use this instead of copying the preview canvas, so a file
 * always encodes the current content (#1252) and is drawn at its full size (#1256).
 *
 * @param config - The configuration to draw.
 * @param width - Output width in pixels; the height follows the social format.
 * @param options - Optional reused canvas and preloaded encoder/logo assets for batch exports.
 * @throws PayloadRejectedError when the content fails validation, and the encoder's
 *   `QrEncodeError` when it cannot be encoded (for example when it is too long).
 */
export async function renderQRRaster(
  config: QRConfig,
  width: number,
  options?: RenderQRRasterOptions
): Promise<HTMLCanvasElement> {
  const violations = await validateConfigAsync(config);
  if (violations.length > 0) throw new PayloadRejectedError(violations);

  const encoder = options?.encoder ?? (await loadQrEncoder());
  const modules = buildMatrix(config, encoder);
  const moduleCount = modules.size;

  const needsLogo = options?.logoImg === undefined && Boolean(config.logoUrl);
  const needsBorderLogo = options?.borderLogoImg === undefined && Boolean(config.isBorderEnabled && config.borderLogoUrl);
  const mosaicUrl = config.mosaicImageUrl;

  let logoImg: HTMLImageElement | null = options?.logoImg ?? null;
  let borderLogoImg: HTMLImageElement | null = options?.borderLogoImg ?? null;

  const [loadedLogo, loadedBorderLogo] = await Promise.all([
    needsLogo ? loadImage(config.logoUrl) : logoImg,
    needsBorderLogo ? loadImage(config.borderLogoUrl) : borderLogoImg,
    ensureRenderEngines(config),
    mosaicUrl
      ? import('@/packages/qr-matrix/mosaic').then(({ getMosaicSource, loadMosaicSource }) =>
          getMosaicSource(mosaicUrl) ? null : loadMosaicSource(mosaicUrl)
        )
      : null,
  ]);
  logoImg = loadedLogo;
  borderLogoImg = loadedBorderLogo;

  let mazeData: MazeData | null = null;
  if (config.isMazeEnabled) {
    const { generateMaze, getCachedMaze, getMazeCacheKey, storeMaze } = await import('@/packages/qr-matrix/maze');
    const key = getMazeCacheKey(config, moduleCount, modules);
    mazeData = getCachedMaze(key) ?? null;
    if (!mazeData) {
      mazeData = generateMaze(modules, config, moduleCount);
      storeMaze(key, mazeData);
    }
  }

  const useTemplate = config.templateStyle !== TemplateStyle.NONE || config.socialFormat !== SocialFormat.SQUARE_1_1;
  const { width: frameWidth, height: frameHeight } = SOCIAL_DIMENSIONS[config.socialFormat] ?? { width: 1, height: 1 };
  const outWidth = Math.max(1, Math.round(width));
  const outHeight = useTemplate ? Math.max(1, Math.round((outWidth * frameHeight) / frameWidth)) : outWidth;

  const canvas = options?.canvas ?? document.createElement('canvas');
  if (canvas.width !== outWidth) canvas.width = outWidth;
  if (canvas.height !== outHeight) canvas.height = outHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available in this browser.');

  if (useTemplate) {
    drawWithTemplate(ctx, modules, config, { logoImg, borderLogoImg, width: outWidth, height: outHeight, moduleCount, mazeData });
  } else {
    ctx.clearRect(0, 0, outWidth, outHeight);
    drawQRInternal(ctx, modules, config, logoImg, borderLogoImg, outWidth, moduleCount, false, mazeData);
  }
  return canvas;
}
