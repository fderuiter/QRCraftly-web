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

/**
 * Mosaic QR engine tests (issues #1014, #1017, #1018; ADR 0019).
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { planMosaic, rasterizeMosaic, DEFAULT_MOSAIC_OPTIONS, getMosaicSource, loadMosaicSource, type MosaicPlan, type MosaicMode, type MosaicSource } from '../mosaic';
import { getCachedMosaicPlan, renderMosaic, sampleMosaicGrid, resolveMosaicThresholds, isMosaicFunctionModule } from '../lib/mosaic';
import { storeMosaicSource, clearMosaicSourceCache } from '../lib/mosaicSource';
import { drawQRInternal, ensureRenderEngines } from '../index';
import { getLuminanceFromLinearRgb, SRGB_TO_LINEAR_LUT } from '@/packages/core/encoding';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import type { RenderSurface } from '../canvas';
import { qrReader } from '../../../../tests/fixtures/qrReader';
import { qrEncoder as QRCode } from '../../../../tests/fixtures/qrEncoder';
import type { QRConfig, QRModules, QRErrorCorrectionLevel } from '@/packages/core/types';

/** Encodes a payload with the real `qrcode` encoder. */
function encode(payload: string, ecl: QRErrorCorrectionLevel | 'L' | 'M' | 'Q' | 'H' = 'H'): QRModules {
  return QRCode.create(payload, { errorCorrectionLevel: ecl }).modules as unknown as QRModules;
}

/** Deterministic PRNG (mulberry32) so image fixtures never change between runs. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type FixtureImage = 'gradient' | 'noise' | 'black' | 'white' | 'checker' | 'stripes';

const FIXTURE_IMAGES: FixtureImage[] = ['gradient', 'noise', 'black', 'white', 'checker', 'stripes'];

/** Builds a synthetic RGBA test image (non-square on purpose, to exercise the cover crop). */
function makeImage(kind: FixtureImage, width = 240, height = 160): MosaicSource {
  const data = new Uint8ClampedArray(width * height * 4);
  const rand = prng(1013);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let r = 255;
      let g = 255;
      let b = 255;
      if (kind === 'gradient') {
        r = (x * 255) / width;
        g = (y * 255) / height;
        b = 128;
      } else if (kind === 'noise') {
        r = rand() * 255;
        g = rand() * 255;
        b = rand() * 255;
      } else if (kind === 'black') {
        r = g = b = 0;
      } else if (kind === 'checker') {
        r = g = b = ((x >> 3) + (y >> 3)) & 1 ? 255 : 0;
      } else if (kind === 'stripes') {
        const v = (x >> 4) & 1 ? 230 : 20;
        r = v;
        g = 255 - v;
        b = v / 2;
      }
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Box-blurs an RGBA image, a simple model of camera defocus. */
function boxBlur(source: MosaicSource, radius: number): MosaicSource {
  const { width, height, data } = source;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = Math.min(height - 1, Math.max(0, y + dy));
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = Math.min(width - 1, Math.max(0, x + dx));
          const j = (yy * width + xx) * 4;
          r += data[j];
          g += data[j + 1];
          b += data[j + 2];
          n++;
        }
      }
      const i = (y * width + x) * 4;
      out[i] = r / n;
      out[i + 1] = g / n;
      out[i + 2] = b / n;
      out[i + 3] = 255;
    }
  }
  return { width, height, data: out };
}

const lumAt = (plan: MosaicPlan, gy: number, gx: number) => {
  const grid = plan.moduleCount * plan.subdivisions;
  const o = (gy * grid + gx) * 3;
  return getLuminanceFromLinearRgb(
    SRGB_TO_LINEAR_LUT[plan.colors[o]],
    SRGB_TO_LINEAR_LUT[plan.colors[o + 1]],
    SRGB_TO_LINEAR_LUT[plan.colors[o + 2]],
  );
};

describe('resolveMosaicThresholds', () => {
  it('widens the dark/light gap as contrast rises and clamps out-of-range input', () => {
    const low = resolveMosaicThresholds(0);
    const high = resolveMosaicThresholds(1);
    expect(high.darkMax).toBeLessThan(low.darkMax);
    expect(high.lightMin).toBeGreaterThan(low.lightMin);
    expect(resolveMosaicThresholds(-5)).toEqual(low);
    expect(resolveMosaicThresholds(9)).toEqual(high);
    // Core contrast ratio stays at least about 5:1 even at the lowest setting.
    expect((low.lightMin + 0.05) / (low.darkMax + 0.05)).toBeGreaterThan(4.9);
    // Outer halftone cells are always looser than the core.
    expect(low.softDarkMax).toBeGreaterThan(low.darkMax);
    expect(low.softLightMin).toBeLessThan(low.lightMin);
  });
});

describe('isMosaicFunctionModule', () => {
  it('covers finders, format info, timing, alignment and version info', () => {
    const n = 45; // version 7
    expect(isMosaicFunctionModule(0, 0, n)).toBe(true);
    expect(isMosaicFunctionModule(8, 8, n)).toBe(true); // format info
    expect(isMosaicFunctionModule(0, n - 1, n)).toBe(true);
    expect(isMosaicFunctionModule(n - 1, 0, n)).toBe(true);
    expect(isMosaicFunctionModule(6, 20, n)).toBe(true); // timing row
    expect(isMosaicFunctionModule(20, 6, n)).toBe(true); // timing column
    expect(isMosaicFunctionModule(22, 22, n)).toBe(true); // alignment centre
    expect(isMosaicFunctionModule(0, n - 10, n)).toBe(true); // version info
    expect(isMosaicFunctionModule(n - 10, 0, n)).toBe(true);
    expect(isMosaicFunctionModule(14, 14, n)).toBe(false);
    expect(isMosaicFunctionModule(0, 41 - 11, 41)).toBe(false); // no version info below v7
  });
});

describe('sampleMosaicGrid', () => {
  it('centre-crops to a square and composites transparent pixels over white', () => {
    // 4x2 image: left and right columns red, middle columns blue; bottom row transparent.
    const data = new Uint8ClampedArray(4 * 2 * 4);
    for (let x = 0; x < 4; x++) {
      const top = x * 4;
      const [r, g, b] = x === 0 || x === 3 ? [255, 0, 0] : [0, 0, 255];
      data.set([r, g, b, 255], top);
      data.set([0, 0, 0, 0], (4 + x) * 4);
    }
    const out = sampleMosaicGrid({ width: 4, height: 2, data }, 2);
    // The crop keeps only the blue middle columns.
    expect(Array.from(out.slice(0, 6))).toEqual([0, 0, 255, 0, 0, 255]);
    // Transparent pixels read as white.
    expect(Array.from(out.slice(6, 12))).toEqual([255, 255, 255, 255, 255, 255]);
  });

  it('returns white for an empty image', () => {
    const out = sampleMosaicGrid({ width: 0, height: 0, data: new Uint8ClampedArray(0) }, 3);
    expect(out.every((v) => v === 255)).toBe(true);
  });

  it('computes exact RGB averages for opaque, transparent, and semi-transparent pixels', () => {
    // 4x4 image sampled into a 2x2 grid so each output cell averages a 2x2 pixel block:
    // - Top-left (0,0): 4 opaque pixels (alpha = 255)
    // - Top-right (0,1): 4 fully transparent pixels (alpha = 0) with non-zero RGB payload
    // - Bottom-left (1,0): 4 semi-transparent pixels (0 < alpha < 255) composited over white
    // - Bottom-right (1,1): mixed opaque, transparent, and semi-transparent pixels
    const data = new Uint8ClampedArray(4 * 4 * 4);
    const setPixel = (x: number, y: number, r: number, g: number, b: number, a: number) => {
      data.set([r, g, b, a], (y * 4 + x) * 4);
    };

    // Cell (0,0): opaque pixels -> average ([10+30+50+70]/4 = 40, [20+40+60+80]/4 = 50, [100+120+140+160]/4 = 130)
    setPixel(0, 0, 10, 20, 100, 255);
    setPixel(1, 0, 30, 40, 120, 255);
    setPixel(0, 1, 50, 60, 140, 255);
    setPixel(1, 1, 70, 80, 160, 255);

    // Cell (0,1): fully transparent pixels with arbitrary RGB -> composited over white => [255, 255, 255]
    setPixel(2, 0, 12, 34, 56, 0);
    setPixel(3, 0, 99, 10, 200, 0);
    setPixel(2, 1, 0, 0, 0, 0);
    setPixel(3, 1, 255, 128, 64, 0);

    // Cell (1,0): semi-transparent pixels
    // alpha = 51/255 = 0.2 -> invAlpha = 204; (0, 100, 255) -> (204, 224, 255)
    // alpha = 153/255 = 0.6 -> invAlpha = 102; (50, 150, 200) -> (132, 192, 222)
    // 2 of each -> average: R=(204+132)/2=168, G=(224+192)/2=208, B=(255+222)/2=238.5 -> Math.round = 239
    setPixel(0, 2, 0, 100, 255, 51);
    setPixel(1, 2, 50, 150, 200, 153);
    setPixel(0, 3, 0, 100, 255, 51);
    setPixel(1, 3, 50, 150, 200, 153);

    // Cell (1,1): mixed opaque + transparent + semi-transparent
    // (2,2): opaque (100, 40, 20, 255) -> (100, 40, 20)
    // (3,2): transparent (10, 20, 30, 0) -> (255, 255, 255)
    // (2,3): semi-transparent (0, 0, 0, 51) -> alpha=0.2, invAlpha=204 -> (204, 204, 204)
    // (3,3): semi-transparent (255, 0, 100, 204) -> alpha=0.8, invAlpha=51 -> (255, 51, 131)
    // Sum: R=814 (avg 203.5 -> 204), G=550 (avg 137.5 -> 138), B=610 (avg 152.5 -> 153)
    setPixel(2, 2, 100, 40, 20, 255);
    setPixel(3, 2, 10, 20, 30, 0);
    setPixel(2, 3, 0, 0, 0, 51);
    setPixel(3, 3, 255, 0, 100, 204);

    const out = sampleMosaicGrid({ width: 4, height: 4, data }, 2);
    expect(Array.from(out.slice(0, 3))).toEqual([40, 50, 130]);
    expect(Array.from(out.slice(3, 6))).toEqual([255, 255, 255]);
    expect(Array.from(out.slice(6, 9))).toEqual([168, 208, 239]);
    expect(Array.from(out.slice(9, 12))).toEqual([204, 138, 153]);
  });
});

describe('planMosaic', () => {
  const modules = encode('https://qrcraftly.com/mosaic', 'H');
  const n = modules.size;

  for (const kind of FIXTURE_IMAGES) {
    it(`keeps every core on the right side of its limit (${kind})`, () => {
      for (const contrast of [0, 0.5, 1]) {
        const th = resolveMosaicThresholds(contrast);
        for (const mode of ['tiles', 'halftone'] as const) {
          const plan = planMosaic(modules, makeImage(kind), { mode, contrast });
          const s = plan.subdivisions;
          const core = Math.floor(s / 2);
          for (let r = 0; r < n; r++) {
            for (let c = 0; c < n; c++) {
              const lum = lumAt(plan, r * s + core, c * s + core);
              if (modules.get(r, c)) expect(lum).toBeLessThanOrEqual(th.darkMax + 1e-9);
              else expect(lum).toBeGreaterThanOrEqual(th.lightMin - 1e-9);
            }
          }
        }
      }
    });
  }

  it('keeps the looser limit on halftone outer cells', () => {
    const th = resolveMosaicThresholds(DEFAULT_MOSAIC_OPTIONS.contrast);
    const plan = planMosaic(modules, makeImage('gradient'), DEFAULT_MOSAIC_OPTIONS);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const lum = lumAt(plan, r * 3, c * 3);
        if (modules.get(r, c)) expect(lum).toBeLessThanOrEqual(th.softDarkMax + 1e-9);
        else expect(lum).toBeGreaterThanOrEqual(th.softLightMin - 1e-9);
      }
    }
  });

  it('draws function patterns as solid tiles in halftone mode', () => {
    const plan = planMosaic(modules, makeImage('noise'), { mode: 'halftone', contrast: 0 });
    const grid = n * 3;
    for (const [r, c] of [[0, 0], [3, 3], [6, 12], [n - 1, 0]]) {
      const first = ((r * 3) * grid + c * 3) * 3;
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          const o = ((r * 3 + i) * grid + (c * 3 + j)) * 3;
          expect(Array.from(plan.colors.slice(o, o + 3))).toEqual(Array.from(plan.colors.slice(first, first + 3)));
        }
      }
    }
  });

  it('keeps the image hue', () => {
    // A saturated red image must stay red-dominant in both dark and light modules.
    const data = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < 64; i++) data.set([220, 30, 30, 255], i * 4);
    const plan = planMosaic(modules, { width: 8, height: 8, data }, { mode: 'tiles', contrast: 0.5 });
    for (let i = 0; i < plan.colors.length; i += 3) {
      expect(plan.colors[i]).toBeGreaterThanOrEqual(plan.colors[i + 1]);
      expect(plan.colors[i]).toBeGreaterThanOrEqual(plan.colors[i + 2]);
    }
  });

  it('uses the defaults when no options are given', () => {
    expect(planMosaic(modules, makeImage('white')).subdivisions).toBe(3);
  });

  it('stays pure and returns a fresh plan on each direct call', () => {
    const source = makeImage('gradient');
    const first = planMosaic(modules, source, DEFAULT_MOSAIC_OPTIONS);
    const second = planMosaic(modules, source, DEFAULT_MOSAIC_OPTIONS);
    expect(second).not.toBe(first);
    expect(second.colors).toEqual(first.colors);
  });
});

describe('getCachedMosaicPlan', () => {
  const modules = encode('https://qrcraftly.com/mosaic-cache', 'H');

  it('returns the same plan instance on cache hits and normalizes out-of-range contrast', () => {
    const source = makeImage('gradient');
    const first = getCachedMosaicPlan(modules, source, { mode: 'halftone', contrast: 0.5 });
    const second = getCachedMosaicPlan(modules, source, { mode: 'halftone', contrast: 0.5 });
    expect(second).toBe(first);

    const lowZero = getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: 0 });
    const lowClamped = getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: -2 });
    expect(lowClamped).toBe(lowZero);

    const highOne = getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: 1 });
    const highClamped = getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: 3 });
    expect(highClamped).toBe(highOne);
  });

  it('invalidates when modules, source, mode, or contrast changes', () => {
    const sourceA = makeImage('gradient');
    const sourceB = makeImage('gradient');
    const otherModules = encode('https://qrcraftly.com/other', 'H');

    const base = getCachedMosaicPlan(modules, sourceA, { mode: 'halftone', contrast: 0.5 });
    expect(getCachedMosaicPlan(otherModules, sourceA, { mode: 'halftone', contrast: 0.5 })).not.toBe(base);
    expect(getCachedMosaicPlan(modules, sourceB, { mode: 'halftone', contrast: 0.5 })).not.toBe(base);
    expect(getCachedMosaicPlan(modules, sourceA, { mode: 'tiles', contrast: 0.5 })).not.toBe(base);
    expect(getCachedMosaicPlan(modules, sourceA, { mode: 'halftone', contrast: 0.75 })).not.toBe(base);
  });

  it('keeps a full 21-step contrast sweep cached and evicts the oldest entry past 24', () => {
    const source = makeImage('stripes');
    const first = getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: 0.01 });

    // Sweep all 21 steps of the Scan Contrast slider (0..1 in 0.05 increments): all stay cached.
    const sweep: MosaicPlan[] = [];
    for (let step = 0; step <= 20; step++) {
      sweep.push(getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: step * 0.05 }));
    }
    for (let step = 0; step <= 20; step++) {
      expect(getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: step * 0.05 })).toBe(sweep[step]);
    }
    // 22 entries total so far (first + 21 sweep steps), so the first entry is still cached.
    expect(getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: 0.01 })).toBe(first);

    // Refreshing `first` made `sweep[0]` the oldest. Insert 3 more distinct contrast values (25 total > 24).
    const extraContrasts = [0.011, 0.012, 0.013];
    const extra = extraContrasts.map((contrast) => getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast }));

    // The newest entries and `first` remain cached.
    expect(getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: 0.013 })).toBe(extra[2]);
    expect(getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: 0.01 })).toBe(first);
    // The oldest entry (`sweep[0]`, contrast 0) was evicted and must be recomputed.
    const recomputed = getCachedMosaicPlan(modules, source, { mode: 'tiles', contrast: 0 });
    expect(recomputed).not.toBe(sweep[0]);
    expect(recomputed.colors).toEqual(sweep[0].colors);
  });

  it('reuses the cached sampled grid across contrast misses without corrupting cached RGB values', () => {
    const reference = makeImage('gradient');
    const source = makeImage('gradient');

    // Warm the sampled grid cache for (source, modules.size * 3).
    const atLow = getCachedMosaicPlan(modules, source, { mode: 'halftone', contrast: 0 });
    expect(atLow.colors).toEqual(planMosaic(modules, reference, { mode: 'halftone', contrast: 0 }).colors);

    // Mutate source pixels in place: contrast misses on the same (source, grid) must reuse the cached
    // sampled grid rather than re-running sampleMosaicGrid over source.data.
    source.data.fill(0);

    const atHigh = getCachedMosaicPlan(modules, source, { mode: 'halftone', contrast: 1 });
    expect(atHigh.colors).toEqual(planMosaic(modules, reference, { mode: 'halftone', contrast: 1 }).colors);

    // Grading at extreme contrast (0 and 1) must never mutate the cached sampled RGB buffer in place.
    const atMid = getCachedMosaicPlan(modules, source, { mode: 'halftone', contrast: 0.5 });
    expect(atMid.colors).toEqual(planMosaic(modules, reference, { mode: 'halftone', contrast: 0.5 }).colors);

    // Direct planMosaic remains pure and reads the current source.data rather than the cache.
    const directMutated = planMosaic(modules, source, { mode: 'halftone', contrast: 0.5 });
    expect(directMutated.colors).not.toEqual(atMid.colors);
  });
});

describe('renderMosaic', () => {
  const recorder = () => {
    const rects: number[][] = [];
    const fills: string[] = [];
    const ctx = {
      fillStyle: '',
      beginPath: vi.fn(),
      rect: vi.fn((...args: number[]) => rects.push(args)),
      fill: vi.fn(function (this: { fillStyle: string }) {
        fills.push(this.fillStyle);
      }),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
    };
    return { ctx: ctx as unknown as RenderSurface, rects, fills };
  };

  it('covers the whole module area exactly once and fills each colour once on vector contexts', () => {
    const modules = encode('hello', 'M');
    const plan = planMosaic(modules, makeImage('gradient'), DEFAULT_MOSAIC_OPTIONS);
    const { ctx, rects, fills } = recorder();
    renderMosaic(ctx, plan, 10, 10, 3);
    const area = rects.reduce((sum, [, , w, h]) => sum + w * h, 0);
    expect(area).toBeCloseTo((modules.size * 3) ** 2, 6);
    expect(new Set(fills).size).toBe(fills.length);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('merges same-colour runs', () => {
    const modules = encode('hello', 'M');
    const plan = planMosaic(modules, makeImage('black'), { mode: 'tiles', contrast: 1 });
    const { ctx, rects } = recorder();
    renderMosaic(ctx, plan, 0, 0, 1);
    expect(rects.length).toBeLessThan(modules.size * modules.size);
  });

  it('leaves skipped modules empty on vector contexts', () => {
    const modules = encode('hello', 'M');
    const plan = planMosaic(modules, makeImage('gradient'), { mode: 'tiles', contrast: 0.5 });
    const { ctx, rects } = recorder();
    renderMosaic(ctx, plan, 0, 0, 1, (r, c) => r === 10 && c === 10);
    const area = rects.reduce((sum, [, , w, h]) => sum + w * h, 0);
    expect(area).toBeCloseTo(modules.size ** 2 - 1, 6);
    expect(rects.some(([x, y]) => x === 10 && y === 10)).toBe(false);
  });

  it('blits via ImageData with imageSmoothingEnabled=false and skipModule transparency on raster contexts', () => {
    const modules = encode('hello', 'M');
    const plan = planMosaic(modules, makeImage('gradient'), DEFAULT_MOSAIC_OPTIONS);
    const grid = plan.moduleCount * plan.subdivisions;

    let capturedImageData: { width: number; height: number; data: Uint8ClampedArray } | null = null;
    const putImageData = vi.fn((img: { width: number; height: number; data: Uint8ClampedArray }) => {
      capturedImageData = img;
    });
    const createImageData = vi.fn((w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
    }));

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext(type: string) {
        if (type !== '2d') return null;
        return { createImageData, putImageData };
      }
    }

    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    try {
      let smoothingDuringDraw: boolean | undefined;
      const drawImage = vi.fn(function (this: { imageSmoothingEnabled?: boolean }) {
        smoothingDuringDraw = this.imageSmoothingEnabled;
      });
      const fill = vi.fn();
      const save = vi.fn();
      const restore = vi.fn();
      const ctx = {
        imageSmoothingEnabled: true,
        getImageData: vi.fn(),
        save,
        restore,
        drawImage,
        fill,
        beginPath: vi.fn(),
        rect: vi.fn(),
        fillStyle: '',
      } as unknown as RenderSurface;

      renderMosaic(ctx, plan, 12, 16, 4, (r, c) => r === 10 && c === 10);

      expect(createImageData).toHaveBeenCalledWith(grid, grid);
      expect(putImageData).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledTimes(1);
      expect(restore).toHaveBeenCalledTimes(1);
      expect(smoothingDuringDraw).toBe(false);
      expect(drawImage).toHaveBeenCalledTimes(1);
      expect(drawImage).toHaveBeenCalledWith(
        expect.any(FakeOffscreenCanvas),
        12,
        16,
        plan.moduleCount * 4,
        plan.moduleCount * 4
      );
      expect(fill).not.toHaveBeenCalled();

      if (!capturedImageData) {
        throw new Error('Expected putImageData to receive an ImageData buffer');
      }
      const rgba = (capturedImageData as { width: number; height: number; data: Uint8ClampedArray }).data;
      // All 3x3 sub-cells of skipped module (10, 10) must be transparent (alpha = 0).
      for (let i = 0; i < plan.subdivisions; i++) {
        for (let j = 0; j < plan.subdivisions; j++) {
          const idx = ((10 * plan.subdivisions + i) * grid + (10 * plan.subdivisions + j)) * 4;
          expect(rgba[idx + 3]).toBe(0);
        }
      }
      // Non-skipped cell (0, 0) must match plan.colors with alpha = 255.
      expect(rgba[0]).toBe(plan.colors[0]);
      expect(rgba[1]).toBe(plan.colors[1]);
      expect(rgba[2]).toBe(plan.colors[2]);
      expect(rgba[3]).toBe(255);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('falls back to the vector run-merging path when scratch canvas creation returns null', () => {
    const modules = encode('hello', 'M');
    const plan = planMosaic(modules, makeImage('black'), { mode: 'tiles', contrast: 1 });

    class NullContextOffscreenCanvas {
      getContext() {
        return null;
      }
    }

    vi.stubGlobal('OffscreenCanvas', NullContextOffscreenCanvas);
    try {
      const rects: number[][] = [];
      const fills: string[] = [];
      const drawImage = vi.fn();
      const ctx = {
        fillStyle: '',
        getImageData: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn((...args: number[]) => rects.push(args)),
        fill: vi.fn(function (this: { fillStyle: string }) {
          fills.push(this.fillStyle);
        }),
        drawImage,
        save: vi.fn(),
        restore: vi.fn(),
      } as unknown as RenderSurface;

      renderMosaic(ctx, plan, 0, 0, 1);

      expect(drawImage).not.toHaveBeenCalled();
      expect(fills.length).toBeGreaterThan(0);
      expect(rects.length).toBeLessThan(modules.size * modules.size);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reuses the pooled scratch canvas and ImageData across same-size renders, zeroes skipped cells, and resizes on grid change', () => {
    const smallModules = encode('small', 'M');
    const largeModules = encode('https://qrcraftly.com/a-much-longer-payload-for-larger-qr-version', 'H');
    const smallPlan = planMosaic(smallModules, makeImage('gradient'), { mode: 'tiles', contrast: 0.7 });
    const largePlan = planMosaic(largeModules, makeImage('gradient'), { mode: 'tiles', contrast: 0.7 });
    expect(largePlan.moduleCount).toBeGreaterThan(smallPlan.moduleCount);

    let constructedCount = 0;
    const createImageData = vi.fn((w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
    }));
    let lastBlitted: Uint8ClampedArray | null = null;
    const putImageData = vi.fn((img: { data: Uint8ClampedArray }) => {
      lastBlitted = img.data.slice();
    });

    class PooledOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        constructedCount++;
        this.width = w;
        this.height = h;
      }
      getContext(type: string) {
        if (type !== '2d') return null;
        return { createImageData, putImageData };
      }
    }

    vi.stubGlobal('OffscreenCanvas', PooledOffscreenCanvas);
    try {
      const drawImage = vi.fn();
      const ctx = {
        imageSmoothingEnabled: true,
        getImageData: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        drawImage,
        fill: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn(),
        fillStyle: '',
      } as unknown as RenderSurface;

      // First render: allocates 1 canvas and 1 ImageData
      renderMosaic(ctx, smallPlan, 0, 0, 2);
      expect(constructedCount).toBe(1);
      expect(createImageData).toHaveBeenCalledTimes(1);
      expect(lastBlitted?.[3]).toBe(255);

      // Second render at same grid with module (0, 0) skipped: reuses both canvas and ImageData and zeroes (0, 0)
      renderMosaic(ctx, smallPlan, 0, 0, 2, (r, c) => r === 0 && c === 0);
      expect(constructedCount).toBe(1);
      expect(createImageData).toHaveBeenCalledTimes(1);
      expect(drawImage.mock.calls[0][0]).toBe(drawImage.mock.calls[1][0]);
      expect(lastBlitted?.[3]).toBe(0);

      // Third render at a larger grid: reuses the same canvas (resized) and reallocates ImageData
      renderMosaic(ctx, largePlan, 0, 0, 2);
      expect(constructedCount).toBe(1);
      expect(createImageData).toHaveBeenCalledTimes(2);
      expect(createImageData).toHaveBeenLastCalledWith(largePlan.moduleCount, largePlan.moduleCount);
      expect(drawImage.mock.calls[2][0]).toBe(drawImage.mock.calls[0][0]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('rasterizeMosaic', () => {
  it('adds a white quiet zone around the modules', () => {
    const modules = encode('hello', 'M');
    const plan = planMosaic(modules, makeImage('black'), { mode: 'tiles', contrast: 1 });
    const img = rasterizeMosaic(plan, 2, 4);
    expect(img.width).toBe((modules.size + 8) * 2);
    expect(Array.from(img.data.slice(0, 4))).toEqual([255, 255, 255, 255]);
    // The top-left finder corner is dark.
    const o = (8 * img.width + 8) * 4;
    expect(img.data[o]).toBeLessThan(64);
  });
});

describe('mosaic source cache', () => {
  beforeEach(() => clearMosaicSourceCache());

  it('stores, returns and evicts the oldest decoded image', async () => {
    const img = makeImage('white', 2, 2);
    for (let i = 0; i < 5; i++) storeMosaicSource(`data:image/png;base64,${i}`, img);
    expect(getMosaicSource('data:image/png;base64,0')).toBeUndefined();
    expect(getMosaicSource('data:image/png;base64,4')).toBe(img);
    expect(getMosaicSource(null)).toBeUndefined();
    await expect(loadMosaicSource('data:image/png;base64,4')).resolves.toBe(img);
  });

  it('resolves null when the image cannot be decoded', async () => {
    await expect(loadMosaicSource('data:image/png;base64,broken')).resolves.toBeNull();
  });
});

describe('drawQRInternal with a mosaic', () => {
  const url = 'data:image/png;base64,mosaic-test';
  const config: QRConfig = { ...(DEFAULT_CONFIG as QRConfig), mosaicImageUrl: url, mosaicMode: 'tiles', mosaicContrast: 1 };
  const modules = encode('https://qrcraftly.com/', 'H');

  beforeAll(async () => {
    await ensureRenderEngines({ mosaicImageUrl: url });
  });

  beforeEach(() => clearMosaicSourceCache());

  function makeRecordingSurface() {
    const fills: string[] = [];
    const ops: string[] = [];
    let currentFill = '';
    const surface = {
      get fillStyle() {
        return currentFill;
      },
      set fillStyle(v: string) {
        currentFill = v;
        if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) fills.push(v.toLowerCase());
      },
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      font: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      save() {},
      restore() {},
      beginPath() {},
      closePath() {},
      moveTo(x: number, y: number) { ops.push(`M${x.toFixed(2)},${y.toFixed(2)}`); },
      lineTo(x: number, y: number) { ops.push(`L${x.toFixed(2)},${y.toFixed(2)}`); },
      arc(x: number, y: number, r: number) { ops.push(`A${x.toFixed(2)},${y.toFixed(2)},${r.toFixed(2)}`); },
      quadraticCurveTo() {},
      bezierCurveTo() {},
      rect(x: number, y: number, w: number, h: number) { ops.push(`R${currentFill}:${x.toFixed(2)},${y.toFixed(2)},${w.toFixed(2)},${h.toFixed(2)}`); },
      fillRect(x: number, y: number, w: number, h: number) { ops.push(`FR${currentFill}:${x.toFixed(2)},${y.toFixed(2)},${w.toFixed(2)},${h.toFixed(2)}`); },
      clearRect() {},
      strokeRect() {},
      fill() { ops.push(`F${currentFill}`); },
      stroke() {},
      clip() {},
      translate() {},
      scale() {},
      rotate() {},
      drawImage() {},
      fillText() {},
      measureText: () => ({ width: 0 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    } as unknown as RenderSurface;
    return { surface, fills, snapshot: () => ops.join('|') };
  }

  it('renders the mosaic instead of the pattern and eyes once the image is decoded', () => {
    storeMosaicSource(url, makeImage('stripes'));
    const rec = makeRecordingSurface();
    drawQRInternal(rec.surface, modules, config, null, null, 300, modules.size, true);
    const fills = new Set(rec.fills);
    // Stripes produce several tinted colours rather than the plain two-colour pattern.
    expect(fills.size).toBeGreaterThan(3);
  });

  it('falls back to the normal pattern while the image is not decoded', () => {
    const rec = makeRecordingSurface();
    drawQRInternal(rec.surface, modules, config, null, null, 300, modules.size, true);
    const fills = new Set(rec.fills);
    expect(fills.size).toBeLessThanOrEqual(3);
  });

  it('reuses the cached mosaic plan across repaints and invalidates when the source is replaced', () => {
    const source = makeImage('stripes');
    storeMosaicSource(url, source);

    const rec1 = makeRecordingSurface();
    drawQRInternal(rec1.surface, modules, config, null, null, 300, modules.size, false);
    const firstOut = rec1.snapshot();

    // Mutate source pixels in place without replacing the source object: a cache hit ignores the mutation.
    source.data.fill(0);
    const rec2 = makeRecordingSurface();
    drawQRInternal(rec2.surface, modules, config, null, null, 300, modules.size, true);
    expect(rec2.snapshot()).toBe(firstOut);

    // Replacing the source via storeMosaicSource invalidates the cache by object identity.
    storeMosaicSource(url, makeImage('black'));
    const rec3 = makeRecordingSurface();
    drawQRInternal(rec3.surface, modules, config, null, null, 300, modules.size, false);
    expect(rec3.snapshot()).not.toBe(firstOut);
  });
});

/**
 * Scannability verification for Mosaic QR (issue #1017).
 *
 * Mosaics are planned with the production engine, rasterised without a canvas and
 * decoded with our real decoder (#1178), clean and after a blur that models camera defocus.
 */
const PAYLOADS = [
  'https://qrcraftly.com/',
  'WIFI:T:WPA;S:Studio Guest;P:correct horse battery staple;;',
  'Mosaic QR keeps every module polarity. '.repeat(8),
];

const decode = (img: MosaicSource) =>
  qrReader.read(new Uint8ClampedArray(img.data), img.width, img.height, { inverted: true })[0]?.text ?? null;

describe('Mosaic QR decodes', () => {
  const modes: MosaicMode[] = ['tiles', 'halftone'];
  const contrasts = [DEFAULT_MOSAIC_OPTIONS.contrast, 1];

  for (const mode of modes) {
    for (const contrast of contrasts) {
      it(`${mode} at contrast ${contrast}: every payload, EC level and image decodes`, () => {
        const failures: string[] = [];
        for (const payload of PAYLOADS) {
          for (const ecl of ['M', 'H'] as const) {
            const modules = encode(payload, ecl);
            for (const kind of FIXTURE_IMAGES) {
              const plan = planMosaic(modules, makeImage(kind), { mode, contrast });
              const raster = rasterizeMosaic(plan, 6);
              if (decode(raster) !== payload) failures.push(`clean ${kind} ${ecl} v${(modules.size - 17) / 4}`);
              const blurred = boxBlur(raster, 1);
              if (decode(blurred) !== payload) failures.push(`blurred ${kind} ${ecl} v${(modules.size - 17) / 4}`);
            }
          }
        }
        expect(failures).toEqual([]);
      }, 30_000);
    }
  }

  it('decodes at the smallest halftone raster (one pixel per sub-cell)', () => {
    const payload = PAYLOADS[0];
    for (const kind of FIXTURE_IMAGES) {
      const plan = planMosaic(encode(payload), makeImage(kind), DEFAULT_MOSAIC_OPTIONS);
      const raster = rasterizeMosaic(plan, 3);
      expect(decode(raster)).toBe(payload);
    }
  });
});
