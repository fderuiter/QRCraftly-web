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

import { createScannabilityWorker, runScannabilityOneShot } from '@/packages/scannability';
import { isFrameScannable } from '@/packages/scannability/scan';
import { TILE_QUIET_MODULES } from './multicode/layout';
import { fillModules } from './sender/fillModules';

/** Side length, in CSS pixels, of the canvas the handshake frame is rendered onto for checking. */
const DISPLAY_SIZE = 512;

/**
 * How long the Scannability Worker may take before the main-thread check runs instead.
 * Matches the 1500ms watchdog used by the other Scannability Worker clients.
 */
export const HANDSHAKE_WATCHDOG_MS = 1500;

/** Pixels of one rendered handshake frame, ready for a scannability check. */
export interface HandshakeCheckRequest {
  imageData: ImageData;
  width: number;
  height: number;
  moduleCount: number;
}

/** Capabilities the handshake gate runs on. Tests inject fakes; the app uses the defaults. */
export interface HandshakeVerifierDeps {
  /** Spawns a Scannability Worker, or returns null where workers are unavailable. */
  createWorker: () => Worker | null;
  /** Main-thread check used when the worker is unavailable, fails, or misses the watchdog. */
  checkOnMainThread: (request: HandshakeCheckRequest) => boolean | Promise<boolean>;
  /** Creates the canvas the frame is rendered onto. */
  createCanvas: () => HTMLCanvasElement;
  /** Watchdog in milliseconds before the main-thread check takes over. */
  watchdogMs: number;
}

/** Production capabilities: the real Scannability Worker and checker from `@/packages/scannability`. */
const defaultHandshakeVerifierDeps: HandshakeVerifierDeps = {
  createWorker: createScannabilityWorker,
  checkOnMainThread: isFrameScannable,
  createCanvas: () => document.createElement('canvas'),
  watchdogMs: HANDSHAKE_WATCHDOG_MS,
};

/** Signature of the handshake gate, so hooks can take an injected verifier. */
export type HandshakeFrameVerifier = (frame: { size: number; data: Uint8Array }) => Promise<boolean>;

/** Fixed transfer frame colours (#1307): square black modules on pure white, never styled. */
const TRANSFER_LIGHT = '#ffffff';
const TRANSFER_DARK = '#000000';

/**
 * Draws a transfer frame or key QR in the fixed black-on-white transfer look (#1307) with a
 * four-module quiet zone (`TILE_QUIET_MODULES`), filling a square of `size`.
 * @param ctx - The canvas context.
 * @param frame - The module matrix, row by row, non-zero for dark.
 * @param size - Side of the square, in the context's units.
 */
export function drawTransferFrame(ctx: CanvasRenderingContext2D, frame: { size: number; data: Uint8Array }, size: number): void {
  ctx.fillStyle = TRANSFER_LIGHT;
  ctx.fillRect(0, 0, size, size);
  if (frame.size <= 0) return;
  const totalModules = frame.size + 2 * TILE_QUIET_MODULES;
  // Integer module pitch (matching paintBeacon) avoids sub-pixel anti-aliasing seams between
  // adjacent rows on real 2D canvases (e.g. v7 45x45 frames at 512px where 512 / 53 is fractional).
  const floored = Math.floor(size / totalModules);
  const moduleSize = floored >= 1 ? floored : size / totalModules;
  const margin = floored >= 1 ? Math.floor((size - totalModules * moduleSize) / 2) : 0;
  const offset = margin + TILE_QUIET_MODULES * moduleSize;
  ctx.fillStyle = TRANSFER_DARK;
  fillModules(ctx, frame, offset, offset, moduleSize);
}

/**
 * Renders the frame and captures its pixels.
 * @returns The check request, or null when no 2D context is available.
 */
function renderHandshakeFrame(frame: { size: number; data: Uint8Array }, createCanvas: () => HTMLCanvasElement): HandshakeCheckRequest | null {
  const canvas = createCanvas();
  canvas.width = DISPLAY_SIZE;
  canvas.height = DISPLAY_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drawTransferFrame(ctx, frame, DISPLAY_SIZE);

  return {
    imageData: ctx.getImageData(0, 0, DISPLAY_SIZE, DISPLAY_SIZE),
    width: DISPLAY_SIZE,
    height: DISPLAY_SIZE,
    moduleCount: frame.size,
  };
}

/**
 * Runs a scannability check on the first frame before playback starts.
 * The Scannability Worker's answer is used whenever it arrives within the watchdog; the
 * main-thread check runs only if the worker is unavailable, errors, drops the request, or
 * misses the watchdog.
 * @param frame The raw module matrix data of the frame, drawn as {@link drawTransferFrame} draws it.
 * @param deps Injected worker factory, checker and canvas factory.
 * @returns A promise resolving to true if the frame is scannable, false otherwise.
 */
export async function verifyHandshakeFrame(
  frame: { size: number; data: Uint8Array },
  deps: HandshakeVerifierDeps = defaultHandshakeVerifierDeps
): Promise<boolean> {
  // Server-side rendering has no canvas; the browser re-runs the gate before playback.
  if (typeof document === 'undefined') return true;

  const request = renderHandshakeFrame(frame, deps.createCanvas);
  if (!request) return true;

  const fallback = async (): Promise<boolean> => {
    try {
      return await deps.checkOnMainThread(request);
    } catch {
      return false;
    }
  };

  const outcome = await runScannabilityOneShot(
    {
      imageData: request.imageData,
      width: request.width,
      height: request.height,
      moduleCount: request.moduleCount,
      configId: 'handshake-gate',
      mode: 'digital',
    },
    {
      spawn: deps.createWorker,
      timeoutMs: deps.watchdogMs,
    }
  );
  if (outcome.ok) return outcome.value.success;
  return fallback();
}
