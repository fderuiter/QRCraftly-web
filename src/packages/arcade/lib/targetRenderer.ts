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

import { DEFAULT_CONFIG } from '@/packages/core/config';
import { type QRConfig, type QRModules, QRStyle, QRType } from '@/packages/core/types';
import { getLogoMetrics, hasRequiredRenderEngines, renderEyes, renderModules, renderRegisteredMaze, type MazeData, type RenderSurface } from '@/packages/qr-matrix';
import { getStyleAdaptiveMazePathWidth } from '@/packages/qr-matrix/maze-sizing';
import type { ArcadeTarget } from '../handoff';
import type { TargetMatrix } from './matrix';

const DEFAULT_MAZE_COLOR = '#3b82f6';
const MAX_LAYER_CACHE_ENTRIES = 8;

const matrixIds = new WeakMap<Uint8Array, number>();
const mazeIds = new WeakMap<MazeData, number>();
let nextObjectId = 1;

function getMatrixBufferId(modules: Uint8Array): number {
  const existing = matrixIds.get(modules);
  if (existing !== undefined) return existing;
  const assigned = nextObjectId++;
  matrixIds.set(modules, assigned);
  return assigned;
}

function getMazeDataId(mazeData: MazeData | null | undefined): string {
  if (mazeData === null) return 'null';
  if (mazeData === undefined) return 'auto';
  const existing = mazeIds.get(mazeData);
  if (existing !== undefined) return String(existing);
  const assigned = nextObjectId++;
  mazeIds.set(mazeData, assigned);
  return String(assigned);
}

/**
 * Adapts an arcade {@link TargetMatrix} to the {@link QRModules} interface used by `@/packages/qr-matrix`.
 * @param matrix - The encoded arcade matrix.
 * @returns A `QRModules` view over the matrix.
 */
export function targetMatrixToQrModules(matrix: TargetMatrix): QRModules {
  return {
    size: matrix.size,
    get: (row: number, col: number) =>
      row >= 0 && col >= 0 && row < matrix.size && col < matrix.size && matrix.modules[row * matrix.size + col] === 1,
  };
}

/**
 * Maps an {@link ArcadeTarget} to a {@link QRConfig} suitable for module, eye, and maze renderers.
 * Logos, gradients, background photos, mosaic tiles, borders, and outer frames are intentionally omitted.
 * @param target - Active arcade target configuration.
 * @param payload - Encoded payload string (defaults to `target.payload`).
 * @returns A normalized `QRConfig`.
 */
export function arcadeTargetToQrConfig(target: ArcadeTarget, payload: string = target.payload): QRConfig {
  const eyeColor = target.eyeColor || target.fgColor;
  const style = target.style ?? QRStyle.STANDARD;
  return {
    ...DEFAULT_CONFIG,
    type: QRType.TEXT,
    value: payload,
    errorCorrectionLevel: target.ecc,
    fgColor: target.fgColor,
    bgColor: target.bgColor,
    eyeColor,
    eyeFrameColor: eyeColor,
    eyeBallColor: eyeColor,
    style,
    logoUrl: null,
    isBorderEnabled: false,
    frameStyle: 'none',
    gradientType: 'none',
    isMazeEnabled: Boolean(target.isMazeEnabled),
    isMazeBridgesEnabled: target.isMazeBridgesEnabled !== false,
    mazePathWidth: getStyleAdaptiveMazePathWidth(style, target.mazePathWidth),
    mazeColor: target.mazeColor || DEFAULT_MAZE_COLOR,
    showMazeSolution: Boolean(target.showMazeSolution),
  };
}

/**
 * Builds the cache identity for an isolated pristine arcade target canvas layer.
 * Covers the matrix, colors, style, all five maze controls, maze readiness, engine readiness, and pixel size.
 * @param matrix - The encoded target matrix.
 * @param target - The arcade target settings.
 * @param pixelSize - Width and height of the offscreen layer in pixels.
 * @param mazeData - Precomputed maze data (or null when pending/disabled).
 * @returns A deterministic cache identifier.
 */
export function buildTargetLayerKey(
  matrix: TargetMatrix,
  target: ArcadeTarget,
  pixelSize: number,
  mazeData?: MazeData | null
): string {
  const style = target.style ?? QRStyle.STANDARD;
  const mazeEnabled = Boolean(target.isMazeEnabled);
  const mazeBridges = target.isMazeBridgesEnabled !== false;
  const mazeWidth = getStyleAdaptiveMazePathWidth(style, target.mazePathWidth);
  const mazeColor = target.mazeColor || DEFAULT_MAZE_COLOR;
  const showSolution = Boolean(target.showMazeSolution);
  const enginesReady = hasRequiredRenderEngines({ style, isMazeEnabled: mazeEnabled });
  return [
    getMatrixBufferId(matrix.modules),
    matrix.size,
    matrix.payload,
    matrix.ecc,
    target.fgColor,
    target.bgColor,
    target.eyeColor || target.fgColor,
    style,
    mazeEnabled ? '1' : '0',
    mazeBridges ? '1' : '0',
    mazeWidth.toFixed(4),
    mazeColor,
    showSolution ? '1' : '0',
    mazeEnabled ? getMazeDataId(mazeData) : 'off',
    enginesReady ? 'ready' : 'pending',
    pixelSize,
  ].join('|');
}

/**
 * Builds the `boardKey` used by `useEmpiricalScan` in both BlasterMode and SimulatorMode so any
 * target color, style, maze control, maze/engine readiness, reset, or encoder state change triggers a re-scan.
 * @param matrix - The encoded target matrix.
 * @param target - The arcade target settings.
 * @param resetCount - Heal/rebuild counter.
 * @param isEncoderReady - Whether the QR encoder has finished loading.
 * @param mazeRevision - Revision counter that advances when async maze data or optional style engines become ready or change.
 * @returns A deterministic board identity string.
 */
export function buildArcadeBoardKey(
  matrix: TargetMatrix,
  target: ArcadeTarget,
  resetCount: number,
  isEncoderReady: boolean,
  mazeRevision: number = 0
): string {
  const style = target.style ?? QRStyle.STANDARD;
  const mazeEnabled = Boolean(target.isMazeEnabled);
  const mazeBridges = target.isMazeBridgesEnabled !== false;
  const mazeWidth = getStyleAdaptiveMazePathWidth(style, target.mazePathWidth);
  const mazeColor = target.mazeColor || DEFAULT_MAZE_COLOR;
  const showSolution = Boolean(target.showMazeSolution);
  return [
    matrix.payload,
    matrix.ecc,
    target.fgColor,
    target.bgColor,
    target.eyeColor || target.fgColor,
    style,
    mazeEnabled ? '1' : '0',
    mazeBridges ? '1' : '0',
    mazeWidth.toFixed(4),
    mazeColor,
    showSolution ? '1' : '0',
    String(mazeRevision),
    String(resetCount),
    isEncoderReady ? 'ready' : 'blank',
  ].join('|');
}

/**
 * Renders pristine styled QR modules, optional playable maze overlay, and finder eyes onto a surface.
 * Callers should render onto an isolated transparent offscreen canvas so `applyMazeHaloMask`
 * (`destination-out`) clears only overlapping maze corridors without punching holes into any backdrop.
 * @param ctx - Destination drawing surface.
 * @param matrix - Target QR matrix.
 * @param target - Target colors, style, and maze settings.
 * @param drawX - X offset of the QR matrix in surface coordinates.
 * @param drawY - Y offset of the QR matrix in surface coordinates.
 * @param qrSize - Width and height of the QR matrix in surface coordinates.
 * @param mazeData - Precomputed maze data (pass `null` while async computation is pending).
 */
export function renderPristineArcadeTarget(
  ctx: RenderSurface,
  matrix: TargetMatrix,
  target: ArcadeTarget,
  drawX: number,
  drawY: number,
  qrSize: number,
  mazeData?: MazeData | null
): void {
  if (matrix.size <= 0 || qrSize <= 0) return;
  const modules = targetMatrixToQrModules(matrix);
  const config = arcadeTargetToQrConfig(target, matrix.payload);
  const cellSize = qrSize / matrix.size;
  const logoMetrics = getLogoMetrics(config, matrix.size, cellSize);

  renderModules(ctx, modules, config, drawX, drawY, cellSize, matrix.size, logoMetrics, false);
  if (config.isMazeEnabled && mazeData !== null) {
    renderRegisteredMaze(ctx, modules, config, drawX, drawY, cellSize, matrix.size, mazeData);
  }
  renderEyes(ctx, config, drawX, drawY, cellSize, matrix.size);
}

/**
 * Bounded LRU cache of isolated offscreen canvases holding pristine styled QR modules, finder eyes,
 * and optional maze overlays. Compositing this layer over a solid `target.bgColor` plate keeps
 * `applyMazeHaloMask` (`destination-out`) isolated from arena backgrounds and sustains 60fps animation.
 */
export class ArcadeTargetLayerCache {
  private readonly entries = new Map<string, HTMLCanvasElement>();
  private readonly createCanvas: () => HTMLCanvasElement | null;
  private readonly maxEntries: number;

  /**
   * Creates a pristine layer cache.
   * @param createCanvas - Factory for offscreen canvas elements (defaults to `document.createElement('canvas')`).
   * @param maxEntries - Maximum cached layers retained in memory.
   */
  constructor(
    createCanvas: () => HTMLCanvasElement | null = () => (typeof document !== 'undefined' ? document.createElement('canvas') : null),
    maxEntries: number = MAX_LAYER_CACHE_ENTRIES
  ) {
    this.createCanvas = createCanvas;
    this.maxEntries = Math.max(1, maxEntries);
  }

  /** @returns Number of cached layers currently retained. */
  get size(): number {
    return this.entries.size;
  }

  /**
   * Returns a cached offscreen canvas for the given target state, rendering and caching it on a miss.
   * @param matrix - Target QR matrix.
   * @param target - Target colors, style, and maze settings.
   * @param pixelSize - Side length of the offscreen canvas in pixels.
   * @param mazeData - Precomputed maze data (or `null` when disabled/pending).
   * @returns The offscreen canvas, or `null` when no 2D canvas context is available.
   */
  getOrRender(
    matrix: TargetMatrix,
    target: ArcadeTarget,
    pixelSize: number,
    mazeData?: MazeData | null
  ): HTMLCanvasElement | null {
    const safeSize = Math.max(1, Math.round(pixelSize));
    const cacheId = buildTargetLayerKey(matrix, target, safeSize, mazeData);
    const cached = this.entries.get(cacheId);
    if (cached) {
      // Refresh LRU recency.
      this.entries.delete(cacheId);
      this.entries.set(cacheId, cached);
      return cached;
    }

    const canvas = this.createCanvas();
    if (!canvas) return null;
    canvas.width = safeSize;
    canvas.height = safeSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, safeSize, safeSize);
    renderPristineArcadeTarget(ctx, matrix, target, 0, 0, safeSize, mazeData);

    this.entries.set(cacheId, canvas);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return canvas;
  }

  /** Releases all cached offscreen canvases. */
  clear(): void {
    this.entries.clear();
  }
}
