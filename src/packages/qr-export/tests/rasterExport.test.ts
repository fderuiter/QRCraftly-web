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

// @vitest-environment jsdom
/**
 * The PNG path decodes (#1610): renderQRRaster draws the real export into a software canvas,
 * and our own decoder must read back exactly the payload, at every size the download menu
 * offers. A renderer that draws nothing, or the wrong payload, fails here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { qrReader } from '../../../../tests/fixtures/qrReader';
import { RasterContext, toContext } from '../../../../tests/fixtures/rasterContext';
import { QRErrorCorrectionLevel, SocialFormat, TemplateStyle, type QRConfig } from '@/packages/core/types';
import { clearMosaicSourceCache, storeMosaicSource } from '@/packages/qr-matrix/mosaic';
import { clearAssetCache, preloadRasterAssets, renderQRRaster, setCachedAsset, SOCIAL_DIMENSIONS } from '../index';
import { EXPORT_CASES } from './exportCases';

/** The sizes in the download menu (ExportOptions: screen, print, poster). */
const SIZE_PRESETS = [512, 2048, 4096];

/** Tracks image URLs requested by `loadImage` during each test. */
let loadedImageSrcs: string[];

/** A logo image that loads at once; the software canvas draws it as an opaque grey square. */
class LoadedImage {
  crossOrigin = '';
  naturalWidth = 64;
  naturalHeight = 64;
  complete = false;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(value: string) {
    loadedImageSrcs.push(value);
    queueMicrotask(() => this.onload?.());
  }
}

let rasters: Map<HTMLCanvasElement, RasterContext>;

beforeEach(() => {
  rasters = new Map();
  loadedImageSrcs = [];
  clearAssetCache();
  clearMosaicSourceCache();
  vi.stubGlobal('Image', LoadedImage);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const existing = rasters.get(this);
    if (existing && existing.canvas.width === this.width && existing.canvas.height === this.height) {
      return toContext(existing);
    }
    const raster = new RasterContext(this.width, this.height);
    rasters.set(this, raster);
    return toContext(raster);
  } as never);
});

afterEach(() => {
  clearAssetCache();
  clearMosaicSourceCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Renders the PNG export of `config` and decodes it. */
async function decodeRaster(config: QRConfig, width: number): Promise<string | undefined> {
  const canvas = await renderQRRaster(config, width);
  const raster = rasters.get(canvas);
  if (!raster) throw new Error('renderQRRaster drew on no canvas');
  const useTemplate = config.templateStyle !== TemplateStyle.NONE || config.socialFormat !== SocialFormat.SQUARE_1_1;
  const aspect = SOCIAL_DIMENSIONS[config.socialFormat] ?? { width: 1, height: 1 };
  const expectedHeight = useTemplate ? Math.max(1, Math.round((width * aspect.height) / aspect.width)) : width;
  expect(raster.canvas).toEqual({ width, height: expectedHeight });
  return qrReader.read(raster.data, width, expectedHeight)[0]?.text;
}

describe('PNG export decodes back to its payload (#1610)', () => {
  it.each(SIZE_PRESETS)('at %i px', async (width) => {
    const config = EXPORT_CASES[0].config;
    expect(await decodeRaster(config, width)).toBe(config.value);
  }, 60_000);

  it.each(EXPORT_CASES)('for ', async ({ config }) => {
    expect(await decodeRaster(config, 1024)).toBe(config.value);
  }, 60_000);

  it('decodes template and non-square social format exports', async () => {
    const config: QRConfig = {
      ...EXPORT_CASES[0].config,
      value: 'https://qrcraftly.com/template-story',
      templateStyle: TemplateStyle.SOLID_FRAME,
      socialFormat: SocialFormat.STORY_9_16,
    };
    expect(await decodeRaster(config, 540)).toBe(config.value);
  }, 60_000);

  it('decodes center and border logos using cached preflight assets once per batch', async () => {
    const remoteLogo = 'https://example.com/center-logo.png';
    const remoteBorderLogo = 'https://example.com/border-logo.png';
    const cachedCenter = 'data:image/png;base64,CENTER';
    const cachedBorder = 'data:image/png;base64,BORDER';
    setCachedAsset(remoteLogo, cachedCenter);
    setCachedAsset(remoteBorderLogo, cachedBorder);

    const config: QRConfig = {
      ...EXPORT_CASES[0].config,
      value: 'https://qrcraftly.com/preloaded-logos',
      errorCorrectionLevel: QRErrorCorrectionLevel.H,
      logoUrl: remoteLogo,
      isBorderEnabled: true,
      borderLogoUrl: remoteBorderLogo,
    };

    const assets = await preloadRasterAssets(config);
    expect(loadedImageSrcs).toEqual([cachedCenter, cachedBorder]);

    const sharedCanvas = document.createElement('canvas');
    const canvas = await renderQRRaster(config, 512, { canvas: sharedCanvas, ...assets });
    expect(canvas).toBe(sharedCanvas);
    // Preloaded images are reused without decoding again per row.
    expect(loadedImageSrcs).toEqual([cachedCenter, cachedBorder]);

    const raster = rasters.get(canvas);
    if (!raster) throw new Error('renderQRRaster drew on no canvas');
    expect(qrReader.read(raster.data, 512, 512)[0]?.text).toBe(config.value);
  }, 60_000);

  it('decodes Mosaic styled QR codes', async () => {
    const mosaicUrl = 'data:image/png;base64,MOSAIC';
    const width = 4;
    const height = 4;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 32;
      pixels[i + 1] = 64;
      pixels[i + 2] = 96;
      pixels[i + 3] = 255;
    }
    storeMosaicSource(mosaicUrl, { width, height, data: pixels });

    const config: QRConfig = {
      ...EXPORT_CASES[0].config,
      value: 'https://qrcraftly.com/mosaic-raster',
      mosaicImageUrl: mosaicUrl,
      mosaicMode: 'halftone',
    };
    expect(await decodeRaster(config, 512)).toBe(config.value);
  }, 60_000);

  it('reuses a single canvas across rows and clears transparent backgrounds between rows', async () => {
    const baseConfig: QRConfig = {
      ...EXPORT_CASES[0].config,
      bgColor: 'transparent',
    };
    const assets = await preloadRasterAssets(baseConfig);
    const sharedCanvas = document.createElement('canvas');

    const firstPayload = 'https://qrcraftly.com/batch-row-1';
    const secondPayload = 'https://qrcraftly.com/batch-row-2-longer-payload-for-different-matrix';

    const firstCanvas = await renderQRRaster({ ...baseConfig, value: firstPayload }, 512, {
      canvas: sharedCanvas,
      ...assets,
    });
    expect(firstCanvas).toBe(sharedCanvas);

    // Paint a sentinel dark pixel in the quiet zone corner to verify the next row clears the canvas.
    const firstRaster = rasters.get(sharedCanvas);
    if (!firstRaster) throw new Error('renderQRRaster drew on no canvas');
    firstRaster.data[0] = 0;
    firstRaster.data[1] = 0;
    firstRaster.data[2] = 0;
    firstRaster.data[3] = 255;

    const secondCanvas = await renderQRRaster({ ...baseConfig, value: secondPayload }, 512, {
      canvas: sharedCanvas,
      ...assets,
    });
    expect(secondCanvas).toBe(sharedCanvas);

    const secondRaster = rasters.get(sharedCanvas);
    if (!secondRaster) throw new Error('renderQRRaster drew on no canvas');
    // Corner quiet zone pixel must be cleared back to blank (255) on transparent background, not bleeding from row 1.
    expect(secondRaster.data[0]).toBe(255);
    expect(qrReader.read(secondRaster.data, 512, 512)[0]?.text).toBe(secondPayload);
  }, 60_000);
});
