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

import { assertWorkerRequest, assertWorkerResponse } from './sharedContract';
import { loadQrReader } from '@/packages/qr-decode';
import { scannabilitySteps, type OpticalScratchBuffers, type PixelFrame } from './checker';
import { enablePrintKernel } from './opticalSimKernel';
import { releaseImageHandle } from './imageHandle';

let latestConfigId: string | undefined;
let cachedCanvas: OffscreenCanvas | null = null;
let cachedCtx: OffscreenCanvasRenderingContext2D | null = null;
const scratch: OpticalScratchBuffers = {};

const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

declare const self: {
  onmessage: ((e: MessageEvent<unknown>) => void | Promise<void>) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

const postWorkerMessage = (message: unknown, transfer?: Transferable[]) => {
  if (transfer && transfer.length > 0) {
    self.postMessage(message, transfer);
  } else {
    self.postMessage(message);
  }
};

const acknowledgeDroppedRequest = (configId: string) => {
  const response = { configId, dropped: true as const };
  assertWorkerResponse(response);
  postWorkerMessage(response);
};

/**
 * Asks the main thread to resend the frame as pixels, handing the undrawable bitmap back so
 * it can convert the same frame instead of reading the whole preview canvas (#1258).
 */
const requestImageDataRetry = (configId: string, imageBitmap: ImageBitmap) => {
  const response = { configId, retryWithImageData: true as const, imageBitmap };
  assertWorkerResponse(response);
  postWorkerMessage(response, [imageBitmap]);
};

/**
 * Draws a transferred ImageBitmap into a cached OffscreenCanvas and reads its pixels.
 * Throws where OffscreenCanvas 2D is unavailable; the caller asks the main thread for ImageData.
 */
function extractPixels(imageBitmap: ImageBitmap, width: number, height: number): PixelFrame {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas is not supported in this environment');
  }
  if (!cachedCanvas || cachedCanvas.width !== width || cachedCanvas.height !== height) {
    cachedCanvas = new OffscreenCanvas(width, height);
    cachedCtx = cachedCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!cachedCtx) {
    throw new Error('Failed to get 2d context on OffscreenCanvas');
  }
  cachedCtx.clearRect(0, 0, width, height);
  cachedCtx.drawImage(imageBitmap, 0, 0);
  const extracted = cachedCtx.getImageData(0, 0, width, height);
  return { data: extracted.data, width, height };
}

function isImageBitmapLike(value: unknown): value is ImageBitmap {
  return typeof value === 'object' && value !== null;
}

/**
 * Handles incoming messages to process QR code scannability off the main UI thread.
 *
 * The check itself is `scannabilitySteps`, the same implementation the main-thread fallback runs.
 * This handler only adds transport concerns: request validation, ImageBitmap extraction,
 * cooperative cancellation of superseded requests between steps, and buffer recycling.
 * @param e - The message event containing worker request data.
 */
self.onmessage = async (e: MessageEvent<unknown>) => {
  let configId: string | undefined;
  let imageBitmap: ImageBitmap | undefined;
  let sequenceId: number | undefined;
  let reqBuffer: ArrayBuffer | undefined;

  const isStale = () => configId !== undefined && latestConfigId !== configId;

  try {
    if (e.data && typeof e.data === 'object') {
      if ('configId' in e.data && typeof e.data.configId === 'string') {
        configId = e.data.configId;
      }
      if ('imageBitmap' in e.data && isImageBitmapLike(e.data.imageBitmap)) {
        imageBitmap = e.data.imageBitmap;
      }
      if ('sequenceId' in e.data && typeof e.data.sequenceId === 'number') {
        sequenceId = e.data.sequenceId;
      }
      if ('buffer' in e.data && e.data.buffer instanceof ArrayBuffer) {
        reqBuffer = e.data.buffer;
      }
    }

    if (configId !== undefined) {
      latestConfigId = configId;
    }

    // Yield immediately to let incoming messages register and cancel stale requests
    await yieldToEventLoop();

    if (configId !== undefined && isStale()) {
      releaseImageHandle(imageBitmap);
      imageBitmap = undefined;
      acknowledgeDroppedRequest(configId);
      return;
    }

    assertWorkerRequest(e.data);
    const { imageData: reqImageData, width, height, moduleCount, quietZoneModules, mode } = e.data;

    let frame: PixelFrame;
    if (imageBitmap) {
      try {
        frame = extractPixels(imageBitmap, width, height);
      } catch {
        if (configId !== undefined) {
          // Ownership moves back to the main thread, so the finally block must not close it.
          const returned = imageBitmap;
          imageBitmap = undefined;
          requestImageDataRetry(configId, returned);
          return;
        }
        throw new Error('Worker image extraction failed');
      } finally {
        releaseImageHandle(imageBitmap);
        imageBitmap = undefined;
      }
    } else if (reqImageData) {
      frame = { data: reqImageData.data, width, height };
    } else {
      throw new Error('Neither imageData nor imageBitmap provided');
    }

    if (mode !== 'digital') {
      // Not awaited: the first checks run the TypeScript simulation while the Rust port loads, so it
      // never delays a verdict. Both give the same bytes, so the verdict cannot change when it lands.
      void enablePrintKernel();
    }
    const steps = scannabilitySteps(await loadQrReader(), frame, moduleCount, scratch, quietZoneModules, mode);
    let step = configId !== undefined && isStale() ? null : steps.next();
    while (step && !step.done) {
      // Yield between stages so a newer request can supersede this one
      await yieldToEventLoop();
      step = isStale() ? null : steps.next();
    }

    if (!step || isStale()) {
      if (configId !== undefined) acknowledgeDroppedRequest(configId);
      return;
    }

    // Hand the pooled ArrayBuffer back to the main thread (zero-copy double buffering)
    const recycled = reqBuffer && reqBuffer.byteLength > 0 ? reqBuffer : undefined;
    const response = { ...step.value, configId, sequenceId, buffer: recycled };
    assertWorkerResponse(response);
    postWorkerMessage(response, recycled ? [recycled] : undefined);
  } catch (err) {
    releaseImageHandle(imageBitmap);
    imageBitmap = undefined;

    if (configId !== undefined && isStale()) {
      acknowledgeDroppedRequest(configId);
      return;
    }
    const isValidationError =
      err instanceof Error &&
      (err.message.includes('Worker request') || err.message.includes('Worker response'));
    const response = {
      success: false,
      physicalReady: false,
      error: isValidationError ? 'VALIDATION_ERROR' : 'CRASH',
      configId,
      sequenceId,
      buffer: reqBuffer,
    };
    try {
      assertWorkerResponse(response);
      postWorkerMessage(response, reqBuffer ? [reqBuffer] : undefined);
    } catch {
      postWorkerMessage({
        success: false,
        physicalReady: false,
        error: 'CRASH',
        configId,
        sequenceId,
      });
    }
  }
};
