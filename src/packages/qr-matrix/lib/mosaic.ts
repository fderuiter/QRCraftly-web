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
 * Mosaic QR engine (ADR 0019).
 *
 * Tiles a user-supplied image into the QR modules while every module keeps its
 * dark or light value. Nothing is flipped, so the error-correction budget is left
 * for the logo cutout and for real-world damage.
 *
 * - `tiles`: each module is one tile painted with the image colour under it.
 * - `halftone`: each module is split into 3x3 sub-cells. The centre sub-cell (where
 *   scanners sample) is held to the module's value; the eight outer sub-cells keep
 *   more of the image.
 *
 * Function patterns (finders, separators, timing, alignment, format and version
 * information) are always drawn as whole tiles at full contrast.
 */

import type { QRModules, MosaicMode } from '@/packages/core/types';
import { SRGB_TO_LINEAR_LUT, getLuminanceFromLinearRgb } from '@/packages/core/encoding';
import { isAlignmentPatternZone } from './utils';
import type { RenderSurface } from './surface';

/** Engine options. */
export interface MosaicOptions {
  /** Tile layout. */
  mode: MosaicMode;
  /** How hard module colours are pushed towards their dark or light value (0..1). */
  contrast: number;
}

/** A decoded RGBA image, like `ImageData`. */
export interface MosaicSource {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** The colour of every sub-cell of the mosaic. */
export interface MosaicPlan {
  /** QR modules per side. */
  moduleCount: number;
  /** Sub-cells per module side (1 for tiles, 3 for halftone). */
  subdivisions: number;
  /** RGB triplets, row-major over a `(moduleCount * subdivisions)` square grid. */
  colors: Uint8Array;
}

/** Relative-luminance limits a module colour must respect. */
export interface MosaicThresholds {
  /** Highest luminance allowed for a dark module core. */
  darkMax: number;
  /** Lowest luminance allowed for a light module core. */
  lightMin: number;
  /** Highest luminance allowed for the outer sub-cells of a dark module (halftone). */
  softDarkMax: number;
  /** Lowest luminance allowed for the outer sub-cells of a light module (halftone). */
  softLightMin: number;
}

export type { MosaicMode };

export const DEFAULT_MOSAIC_OPTIONS: MosaicOptions = { mode: 'halftone', contrast: 0.5 };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Maps the contrast setting to luminance limits.
 * At contrast 0 the core contrast ratio is about 5:1; at contrast 1 it is about 13:1.
 * @param contrast - Contrast setting (0..1).
 * @returns The luminance limits.
 */
export function resolveMosaicThresholds(contrast: number): MosaicThresholds {
  const t = clamp01(contrast);
  return {
    darkMax: lerp(0.08, 0.02, t),
    lightMin: lerp(0.6, 0.85, t),
    softDarkMax: lerp(0.25, 0.1, t),
    softLightMin: lerp(0.34, 0.55, t),
  };
}

/**
 * Whether a module belongs to a function pattern: finder patterns and their separators,
 * timing patterns, alignment patterns, format information and version information.
 * @param r - Row.
 * @param c - Column.
 * @param n - Modules per side.
 * @returns True for function-pattern modules.
 */
export function isMosaicFunctionModule(r: number, c: number, n: number): boolean {
  // Finder patterns, separators and the format information strips next to them.
  if (r <= 8 && c <= 8) return true;
  if (r <= 8 && c >= n - 8) return true;
  if (r >= n - 8 && c <= 8) return true;
  // Timing patterns.
  if (r === 6 || c === 6) return true;
  // Version information (version 7 and up).
  if (n >= 45) {
    if (r < 6 && c >= n - 11 && c < n - 8) return true;
    if (c < 6 && r >= n - 11 && r < n - 8) return true;
  }
  // Alignment patterns (5x5; the helper's zone includes a one-module margin).
  return isAlignmentPatternZone(r, c, n);
}

/**
 * Area-averages the image into a `grid` x `grid` RGB raster. The image is centre-cropped
 * to a square ("cover" fit) and composited over white.
 * @param source - Decoded RGBA image.
 * @param grid - Output cells per side.
 * @returns RGB triplets, row-major.
 */
export function sampleMosaicGrid(source: MosaicSource, grid: number): Uint8Array {
  const out = new Uint8Array(grid * grid * 3);
  const { width, height, data } = source;
  if (width <= 0 || height <= 0) {
    out.fill(255);
    return out;
  }

  const side = Math.min(width, height);
  const offX = (width - side) / 2;
  const offY = (height - side) / 2;
  const step = side / grid;

  for (let gy = 0; gy < grid; gy++) {
    const y0 = Math.floor(offY + gy * step);
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor(offY + (gy + 1) * step)));
    for (let gx = 0; gx < grid; gx++) {
      const x0 = Math.floor(offX + gx * step);
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor(offX + (gx + 1) * step)));
      let rs = 0;
      let gs = 0;
      let bs = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4;
          const rawAlpha = data[i + 3];
          if (rawAlpha === 255) {
            rs += data[i];
            gs += data[i + 1];
            bs += data[i + 2];
          } else if (rawAlpha === 0) {
            rs += 255;
            gs += 255;
            bs += 255;
          } else {
            const alpha = rawAlpha / 255;
            const invAlpha = 255 * (1 - alpha);
            rs += data[i] * alpha + invAlpha;
            gs += data[i + 1] * alpha + invAlpha;
            bs += data[i + 2] * alpha + invAlpha;
          }
          count++;
        }
      }
      const o = (gy * grid + gx) * 3;
      out[o] = Math.round(rs / count);
      out[o + 1] = Math.round(gs / count);
      out[o + 2] = Math.round(bs / count);
    }
  }
  return out;
}

/** Quantisation step for output channels; keeps the number of distinct fills (and SVG size) down. */
const QUANT = 8;
const QUANT_MASK = ~(QUANT - 1);
const QUANT_STEPS = 32; // 0, 8, 16, ..., 248

/**
 * Precomputed linear-light thresholds for each multiple of {@link QUANT} in 0..248.
 * Because `linearToSrgb` is strictly monotonic, quantising in linear light avoids `Math.pow`.
 */
const QUANT_LINEAR_THRESHOLDS = new Float64Array(QUANT_STEPS);
for (let i = 0; i < QUANT_STEPS; i++) {
  QUANT_LINEAR_THRESHOLDS[i] = SRGB_TO_LINEAR_LUT[i * QUANT];
}

/** Quantises a linear-light channel down to the nearest multiple of {@link QUANT} (0..248). */
function quantizeDarkLinear(v: number): number {
  if (v <= 0) return 0;
  let lo = 0;
  let hi = QUANT_STEPS - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (v >= QUANT_LINEAR_THRESHOLDS[mid]) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo * QUANT;
}

/** Quantises a linear-light channel up to the nearest multiple of {@link QUANT} (0..255). */
function quantizeLightLinear(v: number): number {
  if (v <= 0) return 0;
  if (v > QUANT_LINEAR_THRESHOLDS[QUANT_STEPS - 1]) return 255;
  let lo = 0;
  let hi = QUANT_STEPS - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (v <= QUANT_LINEAR_THRESHOLDS[mid]) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return lo * QUANT;
}

/**
 * Pushes an sRGB colour (0..255 channels) to a luminance limit while keeping its hue.
 * Dark colours are scaled down in linear light; light colours are mixed towards white.
 * @param rgb - Colour to adjust, modified in place.
 * @param offset - Index of the red channel in `rgb`.
 * @param dark - Whether the colour must be dark.
 * @param limit - Luminance ceiling (dark) or floor (light).
 */
function clampColor(rgb: Uint8Array, offset: number, dark: boolean, limit: number): void {
  const r0 = rgb[offset];
  const g0 = rgb[offset + 1];
  const b0 = rgb[offset + 2];
  const rl = SRGB_TO_LINEAR_LUT[r0];
  const gl = SRGB_TO_LINEAR_LUT[g0];
  const bl = SRGB_TO_LINEAR_LUT[b0];
  const lum = getLuminanceFromLinearRgb(rl, gl, bl);

  if (dark && lum > limit) {
    const k = limit / lum;
    rgb[offset] = quantizeDarkLinear(rl * k);
    rgb[offset + 1] = quantizeDarkLinear(gl * k);
    rgb[offset + 2] = quantizeDarkLinear(bl * k);
    return;
  }

  if (!dark && lum < limit) {
    const t = (limit - lum) / (1 - lum);
    rgb[offset] = quantizeLightLinear(rl + t * (1 - rl));
    rgb[offset + 1] = quantizeLightLinear(gl + t * (1 - gl));
    rgb[offset + 2] = quantizeLightLinear(bl + t * (1 - bl));
    return;
  }

  // Fast path: no luminance shift needed, quantise away from the limit directly.
  if (dark) {
    rgb[offset] = r0 & QUANT_MASK;
    rgb[offset + 1] = g0 & QUANT_MASK;
    rgb[offset + 2] = b0 & QUANT_MASK;
  } else {
    rgb[offset] = Math.min(255, (r0 + (QUANT - 1)) & QUANT_MASK);
    rgb[offset + 1] = Math.min(255, (g0 + (QUANT - 1)) & QUANT_MASK);
    rgb[offset + 2] = Math.min(255, (b0 + (QUANT - 1)) & QUANT_MASK);
  }
}

/**
 * Grades a copy of a pre-sampled RGB grid against the QR module matrix and contrast thresholds,
 * never mutating the caller's sampled buffer in place.
 * @param modules - The QR module matrix.
 * @param sampled - Pre-sampled RGB triplets over the `(modules.size * subdivisions)` square grid.
 * @param subdivisions - Sub-cells per module side (1 for tiles, 3 for halftone).
 * @param contrast - Contrast setting (0..1).
 * @returns The graded mosaic plan.
 */
function gradeMosaicColors(
  modules: QRModules,
  sampled: Uint8Array,
  subdivisions: number,
  contrast: number
): MosaicPlan {
  const n = modules.size;
  const s = subdivisions;
  const grid = n * s;
  const colors = new Uint8Array(sampled);
  const th = resolveMosaicThresholds(contrast);
  const core = Math.floor(s / 2);

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const dark = !!modules.get(r, c);
      const whole = s === 1 || isMosaicFunctionModule(r, c, n);
      const coreLimit = dark ? th.darkMax : th.lightMin;

      // Function patterns are solid: clamp only the core sub-cell and copy it across the module.
      if (whole && s > 1) {
        const src = ((r * s + core) * grid + (c * s + core)) * 3;
        clampColor(colors, src, dark, coreLimit);
        const cr = colors[src];
        const cg = colors[src + 1];
        const cb = colors[src + 2];
        for (let i = 0; i < s; i++) {
          const rowBase = (r * s + i) * grid + c * s;
          for (let j = 0; j < s; j++) {
            const dst = (rowBase + j) * 3;
            colors[dst] = cr;
            colors[dst + 1] = cg;
            colors[dst + 2] = cb;
          }
        }
      } else {
        const softLimit = dark ? th.softDarkMax : th.softLightMin;
        for (let i = 0; i < s; i++) {
          const rowBase = (r * s + i) * grid + c * s;
          for (let j = 0; j < s; j++) {
            const limit = whole || (i === core && j === core) ? coreLimit : softLimit;
            clampColor(colors, (rowBase + j) * 3, dark, limit);
          }
        }
      }
    }
  }

  return { moduleCount: n, subdivisions: s, colors };
}

/**
 * Plans the colour of every mosaic sub-cell.
 * @param modules - The QR module matrix.
 * @param source - The decoded image.
 * @param options - Engine options.
 * @returns The mosaic plan.
 */
export function planMosaic(
  modules: QRModules,
  source: MosaicSource,
  options: MosaicOptions = DEFAULT_MOSAIC_OPTIONS
): MosaicPlan {
  const s = options.mode === 'halftone' ? 3 : 1;
  const grid = modules.size * s;
  const sampled = sampleMosaicGrid(source, grid);
  return gradeMosaicColors(modules, sampled, s, options.contrast);
}

/** Maximum number of distinct `(mode, contrast)` plans retained per `(modules, source)` pair. */
const MAX_CACHED_PLANS_PER_SOURCE = 24;

/** Maximum number of distinct sampled grid sizes retained per `source`. */
const MAX_CACHED_GRIDS_PER_SOURCE = 8;

const sampledGridCache = new WeakMap<MosaicSource, Map<number, Uint8Array>>();

const mosaicPlanCache = new WeakMap<QRModules, WeakMap<MosaicSource, Map<string, MosaicPlan>>>();

/**
 * Returns a cached sampled RGB grid for `(source, grid)`, sampling and storing on a miss.
 * @param source - The decoded image.
 * @param grid - Output cells per side.
 * @returns Cached RGB triplets, row-major. Must not be mutated by callers.
 */
function getCachedSampledGrid(source: MosaicSource, grid: number): Uint8Array {
  let byGrid = sampledGridCache.get(source);
  if (!byGrid) {
    byGrid = new Map();
    sampledGridCache.set(source, byGrid);
  }

  const cached = byGrid.get(grid);
  if (cached) {
    byGrid.delete(grid);
    byGrid.set(grid, cached);
    return cached;
  }

  const sampled = sampleMosaicGrid(source, grid);
  byGrid.set(grid, sampled);
  if (byGrid.size > MAX_CACHED_GRIDS_PER_SOURCE) {
    const oldest = byGrid.keys().next().value;
    if (oldest !== undefined) {
      byGrid.delete(oldest);
    }
  }
  return sampled;
}

/**
 * Returns a cached {@link MosaicPlan} for `(modules, source, options)`, computing and storing
 * one on a miss. Cache entries are held weakly by `modules` and `source`, and bounded per source
 * so dragging contrast never grows memory unboundedly.
 * @param modules - The QR module matrix.
 * @param source - The decoded image.
 * @param options - Engine options.
 * @returns The cached or newly computed mosaic plan.
 */
export function getCachedMosaicPlan(
  modules: QRModules,
  source: MosaicSource,
  options: MosaicOptions = DEFAULT_MOSAIC_OPTIONS
): MosaicPlan {
  let bySource = mosaicPlanCache.get(modules);
  if (!bySource) {
    bySource = new WeakMap();
    mosaicPlanCache.set(modules, bySource);
  }

  let byOptions = bySource.get(source);
  if (!byOptions) {
    byOptions = new Map();
    bySource.set(source, byOptions);
  }

  const normalizedContrast = clamp01(options.contrast);
  const optionKey = `${options.mode}:${normalizedContrast}`;
  const cached = byOptions.get(optionKey);
  if (cached) {
    // Refresh recency for LRU eviction.
    byOptions.delete(optionKey);
    byOptions.set(optionKey, cached);
    return cached;
  }

  const s = options.mode === 'halftone' ? 3 : 1;
  const sampled = getCachedSampledGrid(source, modules.size * s);
  const plan = gradeMosaicColors(modules, sampled, s, normalizedContrast);
  byOptions.set(optionKey, plan);
  if (byOptions.size > MAX_CACHED_PLANS_PER_SOURCE) {
    const oldest = byOptions.keys().next().value;
    if (oldest !== undefined) {
      byOptions.delete(oldest);
    }
  }
  return plan;
}

interface ScratchSurface {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  imageData: ImageData;
  grid: number;
  offscreenCtor: unknown;
}

let pooledScratch: ScratchSurface | null = null;

function hasImageDataApi(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null
): ctx is OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D {
  return !!ctx && typeof ctx.createImageData === 'function' && typeof ctx.putImageData === 'function';
}

function buildScratchSurface(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  scratchCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null,
  size: number,
  offscreenCtor: typeof OffscreenCanvas | null
): ScratchSurface | null {
  if (!hasImageDataApi(scratchCtx)) return null;
  return {
    canvas,
    ctx: scratchCtx,
    imageData: scratchCtx.createImageData(size, size),
    grid: size,
    offscreenCtor,
  };
}

/**
 * Creates a `size` x `size` scratch 2D canvas and `ImageData` buffer for raster blitting,
 * or returns `null` when 2D canvas creation is unavailable (such as in jsdom or non-DOM test environments).
 * @param size - Side length in pixels.
 * @returns Scratch canvas, 2D context, and `ImageData` buffer, or `null`.
 */
function createScratchSurface(size: number): ScratchSurface | null {
  const offscreenCtor = typeof OffscreenCanvas !== 'undefined' ? OffscreenCanvas : null;
  if (offscreenCtor) {
    try {
      const canvas = new offscreenCtor(size, size);
      const surface = buildScratchSurface(canvas, canvas.getContext('2d'), size, offscreenCtor);
      if (surface) return surface;
    } catch {
      // Fall through to HTMLCanvasElement or vector fallback.
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const surface = buildScratchSurface(canvas, canvas.getContext('2d'), size, offscreenCtor);
      if (surface) return surface;
    } catch {
      // Fall through to vector fallback.
    }
  }
  return null;
}

/**
 * Acquires the pooled `grid` x `grid` scratch canvas and `ImageData` buffer, resizing and
 * recreating `ImageData` only when `grid` changes and zeroing the buffer before reuse.
 */
function acquireScratchSurface(grid: number): ScratchSurface | null {
  const currentOffscreenCtor = typeof OffscreenCanvas !== 'undefined' ? OffscreenCanvas : null;
  if (pooledScratch && pooledScratch.offscreenCtor === currentOffscreenCtor) {
    if (pooledScratch.grid !== grid) {
      pooledScratch.canvas.width = grid;
      pooledScratch.canvas.height = grid;
      pooledScratch.imageData = pooledScratch.ctx.createImageData(grid, grid);
      pooledScratch.grid = grid;
    } else {
      pooledScratch.imageData.data.fill(0);
    }
    return pooledScratch;
  }
  pooledScratch = createScratchSurface(grid);
  return pooledScratch;
}

/**
 * Draws a mosaic plan onto any canvas-like 2D context (canvas or `SvgContext`).
 * On raster Canvas 2D contexts, blits a `grid` x `grid` `ImageData` with nearest-neighbor scaling;
 * on `SvgContext` or fallback contexts, merges same-colour horizontal runs into one path per colour.
 * @param ctx - Target context.
 * @param plan - The mosaic plan.
 * @param drawX - Left edge of the module area.
 * @param drawY - Top edge of the module area.
 * @param cellSize - Module size in context units.
 * @param skipModule - Optional predicate for modules to leave empty (e.g. under a logo).
 */
export function renderMosaic(
  ctx: RenderSurface,
  plan: MosaicPlan,
  drawX: number,
  drawY: number,
  cellSize: number,
  skipModule?: (r: number, c: number) => boolean
): void {
  const { moduleCount: n, subdivisions: s, colors } = plan;
  const grid = n * s;
  if (grid <= 0) {
    return;
  }

  if (typeof ctx.getImageData === 'function') {
    const scratch = acquireScratchSurface(grid);
    if (scratch) {
      const { imageData } = scratch;
      const rgba = imageData.data;
      for (let y = 0; y < grid; y++) {
        const r = Math.floor(y / s);
        for (let x = 0; x < grid; x++) {
          if (skipModule?.(r, Math.floor(x / s))) {
            continue;
          }
          const src = (y * grid + x) * 3;
          const dst = (y * grid + x) * 4;
          rgba[dst] = colors[src];
          rgba[dst + 1] = colors[src + 1];
          rgba[dst + 2] = colors[src + 2];
          rgba[dst + 3] = 255;
        }
      }
      scratch.ctx.putImageData(imageData, 0, 0);
      ctx.save();
      try {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(scratch.canvas, drawX, drawY, n * cellSize, n * cellSize);
      } finally {
        ctx.restore();
      }
      return;
    }
  }

  const sub = cellSize / s;
  const runs = new Map<number, number[]>();

  for (let y = 0; y < grid; y++) {
    const r = Math.floor(y / s);
    let x = 0;
    while (x < grid) {
      const o = (y * grid + x) * 3;
      if (skipModule?.(r, Math.floor(x / s))) {
        x++;
        continue;
      }
      const r0 = colors[o];
      const g0 = colors[o + 1];
      const b0 = colors[o + 2];
      let end = x + 1;
      while (
        end < grid &&
        colors[(y * grid + end) * 3] === r0 &&
        colors[(y * grid + end) * 3 + 1] === g0 &&
        colors[(y * grid + end) * 3 + 2] === b0 &&
        !skipModule?.(r, Math.floor(end / s))
      ) {
        end++;
      }
      const packed = (r0 << 16) | (g0 << 8) | b0;
      let list = runs.get(packed);
      if (!list) {
        list = [];
        runs.set(packed, list);
      }
      list.push(x, y, end - x);
      x = end;
    }
  }

  for (const [packed, list] of runs) {
    ctx.fillStyle = `#${packed.toString(16).padStart(6, '0')}`;
    ctx.beginPath();
    for (let i = 0; i < list.length; i += 3) {
      ctx.rect(drawX + list[i] * sub, drawY + list[i + 1] * sub, list[i + 2] * sub, sub);
    }
    ctx.fill();
  }
}

/**
 * Rasterises a mosaic plan into an RGBA buffer with a light quiet zone.
 * Used to verify that a mosaic decodes without a canvas.
 * @param plan - The mosaic plan.
 * @param pixelsPerModule - Output pixels per module side (a multiple of `plan.subdivisions` is sharpest).
 * @param quietZone - Quiet zone width in modules (4 per ISO/IEC 18004).
 * @returns An `ImageData`-like RGBA image.
 */
export function rasterizeMosaic(plan: MosaicPlan, pixelsPerModule: number, quietZone: number = 4): MosaicSource {
  const { moduleCount: n, subdivisions: s, colors } = plan;
  const grid = n * s;
  const size = (n + quietZone * 2) * pixelsPerModule;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  const origin = quietZone * pixelsPerModule;
  const span = n * pixelsPerModule;

  for (let py = 0; py < span; py++) {
    const gy = Math.min(grid - 1, Math.floor((py * s) / pixelsPerModule));
    for (let px = 0; px < span; px++) {
      const gx = Math.min(grid - 1, Math.floor((px * s) / pixelsPerModule));
      const o = (gy * grid + gx) * 3;
      const d = ((origin + py) * size + origin + px) * 4;
      data[d] = colors[o];
      data[d + 1] = colors[o + 1];
      data[d + 2] = colors[o + 2];
    }
  }
  return { width: size, height: size, data };
}
