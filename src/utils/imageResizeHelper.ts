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

import { sameOriginWorker } from '@/packages/core/security';
import { runOneShotWorker } from '@/packages/core/worker';
import { clampImageDimensions } from './imageDimensions';

// Persistent module-level cached canvas and context for main thread fallback to prevent GC/memory allocation churn
let mainThreadCachedCanvas: HTMLCanvasElement | null = null;
let mainThreadCachedCtx: CanvasRenderingContext2D | null = null;

const getRecycledMainThreadCanvas = (width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } => {
  if (typeof document === 'undefined') {
    throw new Error('Canvas fallback is only available in browser environments');
  }
  if (!mainThreadCachedCanvas) {
    mainThreadCachedCanvas = document.createElement('canvas');
  }
  mainThreadCachedCanvas.width = width;
  mainThreadCachedCanvas.height = height;
  mainThreadCachedCtx = mainThreadCachedCanvas.getContext('2d');
  if (!mainThreadCachedCtx) {
    throw new Error('Failed to get 2D context on main thread');
  }
  mainThreadCachedCtx.clearRect(0, 0, width, height);
  return { canvas: mainThreadCachedCanvas, ctx: mainThreadCachedCtx };
};

/**
 * Checks whether the current device is considered a low-tier hardware device
 * based on hardwareConcurrency and deviceMemory.
 */
export const isLowTierDevice = (): boolean => {
  if (typeof navigator === 'undefined') return false;

  // Rule 1: Check hardwareConcurrency (< 4 is low-tier)
  if (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency < 4) {
    return true;
  }

  // Rule 2: Check deviceMemory (< 4 GB is low-tier)
  // `navigator.deviceMemory` (Chromium only) is not in TypeScript's DOM lib.
  const deviceMemory = 'deviceMemory' in navigator ? navigator.deviceMemory : undefined;
  if (typeof deviceMemory === 'number' && deviceMemory < 4) {
    return true;
  }

  return false;
};

/**
 * Determines whether off-thread bitmap rendering / worker is supported by the environment.
 */
export const isOffThreadSupported = (): boolean => {
  return typeof window !== 'undefined' &&
    'Worker' in window &&
    'OffscreenCanvas' in window &&
    'createImageBitmap' in window;
};

/** How long a resize worker may take before the caller falls back to the main thread (#1612). */
export const OFF_THREAD_TIMEOUT_MS = 15_000;

type ResizeWorkerReply =
  | { kind: 'dataUrl'; dataUrl: string }
  | { kind: 'blob'; blob: Blob };

const readBlobAsDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const result = event.target?.result;
      if (typeof result === 'string') {
        resolve(result);
      } else {
        reject(new Error('Failed to convert blob to data url on main thread'));
      }
    };
    reader.onerror = () => {
      reject(new Error('Failed to convert blob to data url on main thread'));
    };
    reader.readAsDataURL(blob);
  });

/**
 * Resizes a raster image on a background worker thread. Rejects if the worker fails, answers
 * with something unusable, or has not answered within `timeoutMs`; the worker is then stopped,
 * so the caller can fall back to the main thread instead of waiting forever.
 */
export const processImageOffThread = async (
  file: File | Blob,
  maxDim: number,
  timeoutMs = OFF_THREAD_TIMEOUT_MS
): Promise<string> => {
  const outcome = await runOneShotWorker<ResizeWorkerReply, { file: File | Blob; maxDim: number }>({
    spawn: () => {
      const Worker = sameOriginWorker();
      return new Worker(new URL('./imageResizeWorker.ts', import.meta.url), { type: 'module' });
    },
    message: { file, maxDim },
    timeoutMs,
    parseResponse: (data) => {
      if (typeof data !== 'object' || data === null) {
        return { accept: false, reject: true, reason: new Error('Invalid worker response structure') };
      }
      if ('success' in data && data.success) {
        if ('dataUrl' in data && typeof data.dataUrl === 'string' && data.dataUrl) {
          return { accept: true, value: { kind: 'dataUrl', dataUrl: data.dataUrl } };
        }
        if ('blob' in data && data.blob instanceof Blob) {
          return { accept: true, value: { kind: 'blob', blob: data.blob } };
        }
        return { accept: false, reject: true, reason: new Error('Invalid worker response structure') };
      }
      const message =
        'error' in data && typeof data.error === 'string' && data.error
          ? data.error
          : 'Worker resize failed';
      return { accept: false, reject: true, reason: new Error(message) };
    },
  });

  if (outcome.ok) {
    return outcome.value.kind === 'dataUrl'
      ? outcome.value.dataUrl
      : readBlobAsDataUrl(outcome.value.blob);
  }
  if (outcome.kind === 'timeout') {
    throw new Error(`Worker resize timed out after ${timeoutMs} ms`);
  }
  if (outcome.kind === 'messageerror') {
    throw new Error('Worker resize message could not be deserialized');
  }
  throw outcome.reason ?? new Error('Worker resize failed');
};

/**
 * Fallback to resize raster image on the main thread using recycled canvas context.
 */
export const processImageOnMainThread = (file: File | Blob, maxDim: number): Promise<string> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const { width, height } = clampImageDimensions(
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        maxDim
      );

      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        reject(new Error('Image has invalid or zero dimensions.'));
        return;
      }

      try {
        const { canvas, ctx } = getRecycledMainThreadCanvas(width, height);
        ctx.drawImage(img, 0, 0, width, height);

        // Export as optimized WebP image
        let dataUrl = canvas.toDataURL('image/webp', 0.8);
        if (!dataUrl.startsWith('data:image/webp')) {
          // Fallback if browser doesn't support WebP canvas export
          dataUrl = canvas.toDataURL('image/png');
        }
        if (!dataUrl || dataUrl === 'data:,' || !dataUrl.startsWith('data:image/')) {
          reject(new Error('Failed to encode the uploaded image.'));
          return;
        }
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      }
    };

    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };

    img.src = objectUrl;
  });
};
