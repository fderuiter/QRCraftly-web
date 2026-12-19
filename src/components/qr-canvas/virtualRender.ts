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

import type { QRConfig, QRModules } from '@/packages/core/types';
import type { MazeData } from '@/packages/qr-matrix/maze';
import { drawQRInternal } from '@/packages/qr-matrix';

/** What a finished preview render reports: the module count and, when it could be drawn, a square copy for the scannability check. */
export interface RenderedInfo {
  moduleCount: number;
  virtualImageData?: ImageData;
  virtualImageBitmap?: ImageBitmap;
}

/** Everything the off-screen copy is drawn from. */
export interface VirtualRenderInput {
  modules: QRModules;
  config: QRConfig;
  logoImg: HTMLImageElement | null;
  borderLogoImg: HTMLImageElement | null;
  mazeData: MazeData | null;
  onRendered: (info: RenderedInfo) => void;
  /** Visible flat preview canvas to capture directly when no template chrome is drawn. */
  sourceCanvas?: HTMLCanvasElement | null;
}

/** A scheduled render. Cancelling it stops it before it runs or, once it runs, before it reports. */
export interface ScheduledRender {
  cancel: () => void;
}

type VirtualCanvas = HTMLCanvasElement | OffscreenCanvas;
type VirtualContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

let pooledCanvas: VirtualCanvas | null = null;

function computeVirtualSize(moduleCount: number): number {
  return Math.max(512, Math.min(1024, (moduleCount + 8) * 10));
}

function resizeIfNeeded(canvas: VirtualCanvas, virtualSize: number): void {
  if (canvas.width !== virtualSize || canvas.height !== virtualSize) {
    canvas.width = virtualSize;
    canvas.height = virtualSize;
  }
}

function isUsableContext(ctx: VirtualContext | null): ctx is VirtualContext {
  return ctx !== null && typeof ctx.fillRect === 'function' && typeof ctx.clearRect === 'function';
}

function getPooledCanvas(virtualSize: number): { canvas: VirtualCanvas; ctx: VirtualContext } | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    if (!(pooledCanvas instanceof OffscreenCanvas)) {
      pooledCanvas = new OffscreenCanvas(virtualSize, virtualSize);
    } else {
      resizeIfNeeded(pooledCanvas, virtualSize);
    }
    const ctx = pooledCanvas.getContext('2d', { willReadFrequently: true });
    return isUsableContext(ctx) ? { canvas: pooledCanvas, ctx } : null;
  }

  if (!(pooledCanvas instanceof HTMLCanvasElement)) {
    const el = document.createElement('canvas');
    el.width = virtualSize;
    el.height = virtualSize;
    pooledCanvas = el;
  } else {
    resizeIfNeeded(pooledCanvas, virtualSize);
  }
  const ctx = pooledCanvas.getContext('2d', { willReadFrequently: true });
  return isUsableContext(ctx) ? { canvas: pooledCanvas, ctx } : null;
}

function reportImageData(
  ctx: VirtualContext,
  virtualSize: number,
  moduleCount: number,
  onRendered: (info: RenderedInfo) => void,
  isCancelled: () => boolean
): void {
  if (isCancelled()) return;
  try {
    const imageData = ctx.getImageData(0, 0, virtualSize, virtualSize);
    if (isCancelled()) return;
    onRendered({ moduleCount, virtualImageData: imageData });
  } catch (err) {
    if (isCancelled()) return;
    console.error("Virtual rendering failed:", err);
    onRendered({ moduleCount });
  }
}

function captureFromPooledCanvas(
  vCanvas: VirtualCanvas,
  vCtx: VirtualContext,
  virtualSize: number,
  moduleCount: number,
  onRendered: (info: RenderedInfo) => void,
  isCancelled: () => boolean,
  allowBitmap: boolean
): void {
  if (allowBitmap && typeof globalThis.createImageBitmap === 'function') {
    try {
      createImageBitmap(vCanvas).then((imageBitmap) => {
        if (isCancelled()) {
          imageBitmap.close();
          return;
        }
        onRendered({ moduleCount, virtualImageBitmap: imageBitmap });
      }, (err: unknown) => {
        if (isCancelled()) return;
        console.error("createImageBitmap failed in virtual render:", err);
        reportImageData(vCtx, virtualSize, moduleCount, onRendered, isCancelled);
      });
      return;
    } catch (err) {
      if (isCancelled()) return;
      console.error("createImageBitmap failed in virtual render:", err);
    }
  }
  reportImageData(vCtx, virtualSize, moduleCount, onRendered, isCancelled);
}

function downscaleIntoPooledCanvas(
  sourceCanvas: HTMLCanvasElement,
  virtualSize: number,
  moduleCount: number,
  onRendered: (info: RenderedInfo) => void,
  isCancelled: () => boolean,
  allowBitmap: boolean
): void {
  if (isCancelled()) return;
  try {
    const pooled = getPooledCanvas(virtualSize);
    if (!pooled || typeof pooled.ctx.drawImage !== 'function') {
      onRendered({ moduleCount });
      return;
    }
    pooled.ctx.clearRect(0, 0, virtualSize, virtualSize);
    pooled.ctx.drawImage(sourceCanvas, 0, 0, virtualSize, virtualSize);
    captureFromPooledCanvas(pooled.canvas, pooled.ctx, virtualSize, moduleCount, onRendered, isCancelled, allowBitmap);
  } catch (err) {
    if (isCancelled()) return;
    console.error("Virtual rendering failed:", err);
    onRendered({ moduleCount });
  }
}

function captureFlatCanvas(
  sourceCanvas: HTMLCanvasElement,
  virtualSize: number,
  moduleCount: number,
  onRendered: (info: RenderedInfo) => void,
  isCancelled: () => boolean
): void {
  if (sourceCanvas.width <= 0 || sourceCanvas.height <= 0) {
    if (!isCancelled()) {
      onRendered({ moduleCount });
    }
    return;
  }

  if (typeof globalThis.createImageBitmap === 'function') {
    try {
      createImageBitmap(sourceCanvas, {
        resizeWidth: virtualSize,
        resizeHeight: virtualSize,
      }).then((imageBitmap) => {
        if (isCancelled()) {
          imageBitmap.close();
          return;
        }
        onRendered({ moduleCount, virtualImageBitmap: imageBitmap });
      }, () => {
        if (isCancelled()) return;
        downscaleIntoPooledCanvas(sourceCanvas, virtualSize, moduleCount, onRendered, isCancelled, true);
      });
      return;
    } catch {
      if (isCancelled()) return;
      downscaleIntoPooledCanvas(sourceCanvas, virtualSize, moduleCount, onRendered, isCancelled, true);
      return;
    }
  }

  downscaleIntoPooledCanvas(sourceCanvas, virtualSize, moduleCount, onRendered, isCancelled, false);
}

/**
 * Captures a square scan copy for `onRendered` as an `ImageBitmap` (or `ImageData` where bitmaps
 * are unavailable). When `sourceCanvas` is provided (flat preview mode), captures and downscales
 * directly from the visible canvas without redrawing; otherwise draws the code without its
 * template into a pooled off-screen square canvas. Any failure still reports the module count,
 * so the caller always hears back.
 *
 * `isCancelled` is asked again once the bitmap is ready (#1708): a copy whose design was replaced
 * while it was captured reports nothing and its bitmap is closed, so old pixels never reach the
 * scan check as the new design's.
 * @param input - What to draw or capture and where to report it.
 * @param isCancelled - Whether the caller has moved on to another design.
 */
export function renderVirtualCopy(
  { modules, config, logoImg, borderLogoImg, mazeData, onRendered, sourceCanvas }: VirtualRenderInput,
  isCancelled: () => boolean = () => false
): void {
  try {
    const virtualSize = computeVirtualSize(modules.size);

    if (sourceCanvas) {
      captureFlatCanvas(sourceCanvas, virtualSize, modules.size, onRendered, isCancelled);
      return;
    }

    const pooled = getPooledCanvas(virtualSize);
    if (!pooled) {
      onRendered({ moduleCount: modules.size });
      return;
    }

    pooled.ctx.clearRect(0, 0, virtualSize, virtualSize);
    drawQRInternal(pooled.ctx, modules, config, logoImg, borderLogoImg, virtualSize, modules.size, true, mazeData);
    captureFromPooledCanvas(pooled.canvas, pooled.ctx, virtualSize, modules.size, onRendered, isCancelled, true);
  } catch (err) {
    console.error("Virtual rendering failed:", err);
    onRendered({ moduleCount: modules.size });
  }
}

/**
 * Runs {@link renderVirtualCopy} when the browser is idle (within 100 ms), or after 50 ms
 * where `requestIdleCallback` is missing, so the visible preview paints first.
 */
export function scheduleVirtualRender(input: VirtualRenderInput): ScheduledRender {
  let cancelled = false;
  const isCancelled = () => cancelled;
  const run = () => {
    if (!cancelled) renderVirtualCopy(input, isCancelled);
  };
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    const handle = window.requestIdleCallback(run, { timeout: 100 });
    return {
      cancel: () => {
        cancelled = true;
        if (typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
          window.cancelIdleCallback(handle);
        }
      },
    };
  }
  const handle = setTimeout(run, 50);
  return {
    cancel: () => {
      cancelled = true;
      clearTimeout(handle);
    },
  };
}
