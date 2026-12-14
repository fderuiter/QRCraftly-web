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

/*
 * The worker connection (#1601): creating the Scannability Worker via the unified
 * ScannabilityClient, posting frames to it, handling its answers and errors, and retiring it
 * gracefully without killing it mid-frame (WebKit ImageBitmap transfer safety).
 */
import type { SupervisedWorkerFailure, WorkerLike } from '@/packages/core/worker';
import type { PixelFrame } from '../checker';
import type { ScannabilityCanvas } from '../evaluator';
import { releaseImageHandle } from '../imageHandle';
import type { WorkerRequest, WorkerResponse } from '../sharedContract';
import { createScannabilityClient, type ScannabilityClient } from '../workerClient';
import type { ScannabilityWorkerFactory } from '../workerFactory';
import { applyResult, conclude, dropIfOutdated, reportFailure, settle, update } from './answer';
import { SCANNABILITY_WATCHDOG_MS } from './defaults';
import { armWatchdog, clearWatchdog, endFlight, releaseBusy, runTrailing } from './flight';
import { convertBitmap, readCanvasPixels } from './pixels';
import type { EvaluatorState, Flight } from './state';

/** Adapts an injected `ScannabilityWorkerFactory` to the `WorkerLike` interface. */
function adaptFactory(factory: ScannabilityWorkerFactory): () => WorkerLike | null {
  return () => {
    let onMessage: ((event: MessageEvent) => void) | null = null;
    let onError: ((event: Event) => void) | null = null;
    const handle = factory({
      onMessage: (data) => {
        onMessage?.(new MessageEvent('message', { data }));
      },
      onError: (reason) => {
        const event = reason instanceof Event ? reason : new Event('error');
        onError?.(event);
      },
    });
    if (!handle) return null;
    const adapter: {
      postMessage: (message: unknown, transfer?: Transferable[]) => void;
      terminate: () => void;
      onmessage: ((event: MessageEvent) => void) | null;
      onerror: ((event: Event) => void) | null;
    } = {
      postMessage: (message, transfer) => handle.post(message, transfer ?? []),
      terminate: () => handle.terminate(),
      onmessage: null,
      onerror: null,
    };
    onMessage = (event) => adapter.onmessage?.(event);
    onError = (event) => adapter.onerror?.(event);
    return adapter;
  };
}

function getOrCreateClient(s: EvaluatorState): ScannabilityClient {
  if (s.worker.client) return s.worker.client;
  const spawnFromFactory = adaptFactory(s.worker.create);
  const client = createScannabilityClient({
    spawn: () => {
      try {
        return spawnFromFactory();
      } catch (err) {
        console.error('Failed to initialize the Scannability Worker, using the main thread:', err);
        return null;
      }
    },
    clock: s.clock,
    timeoutMs: 0,
    maxRestarts: Number.MAX_SAFE_INTEGER,
    retireGraceMs: SCANNABILITY_WATCHDOG_MS,
    onResponse: (response) => handleResponse(s, response),
    onInvalidResponse: (raw) => handleInvalidResponse(s, raw),
    onFailure: (failure) => handleWorkerFailure(s, failure),
  });
  s.worker.client = client;
  return client;
}

/** Ensures a worker generation is active and returns its generation id, or null if unavailable. */
export function getWorker(s: EvaluatorState): number | null {
  const w = s.worker;
  if (s.destroyed || w.unsupported) return null;
  const client = getOrCreateClient(s);
  if (!client.ensureWorker()) {
    w.unsupported = true;
    return null;
  }
  return client.generation;
}

export function dropWorker(s: EvaluatorState): void {
  s.worker.client?.retire(0);
}

/**
 * Terminates the worker once its in-flight frame is answered, or after the watchdog
 * window. Killing a worker while it draws a transferred ImageBitmap can crash WebKit's
 * web process on hosts without GPU sync support, taking the whole page down.
 */
export function retireWorker(s: EvaluatorState): void {
  const client = s.worker.client;
  s.worker.client = null;
  if (!client) return;
  if (s.flight.busy && !client.inFlight) {
    client.armWatchdog(s.flight.sequence, 0);
  }
  client.dispose({ graceful: s.flight.busy });
}

/** Posts one frame for request `seq`, transferring its buffer or bitmap. */
function buildRequest(
  seq: number,
  moduleCount: number | undefined,
  quietZoneModules: number | undefined,
  frame: PixelFrame | ImageBitmap,
  size: ScannabilityCanvas
): { request: WorkerRequest; transfer: Transferable[] } {
  const base = {
    width: size.width,
    height: size.height,
    configId: String(seq),
    moduleCount,
    quietZoneModules,
  };
  if ('data' in frame) {
    const buffer = frame.data.buffer;
    return {
      request: { ...base, imageData: frame },
      transfer: buffer instanceof ArrayBuffer ? [buffer] : [],
    };
  }
  return {
    request: { ...base, imageBitmap: frame },
    transfer: [frame],
  };
}

/**
 * Posts a frame for a request, failing the request if the frame is refused.
 * @returns Whether the frame was posted.
 */
export function postOrFail(
  s: EvaluatorState,
  ownerGeneration: number,
  target: Pick<Flight, 'seq' | 'moduleCount' | 'quietZoneModules'>,
  frame: PixelFrame | ImageBitmap,
  size: ScannabilityCanvas,
  ownedBitmap?: ImageBitmap
): boolean {
  const client = s.worker.client;
  if (!client || client.generation !== ownerGeneration) {
    releaseImageHandle(ownedBitmap);
    return false;
  }
  try {
    const { request, transfer } = buildRequest(target.seq, target.moduleCount, target.quietZoneModules, frame, size);
    const posted = client.post(request, transfer, { sequence: target.seq, timeoutMs: 0 });
    if (posted === null) {
      releaseImageHandle(ownedBitmap);
      conclude(s, target.seq, 'fail');
      return false;
    }
    return true;
  } catch (err) {
    console.error('Outgoing worker request validation failed:', err);
    releaseImageHandle(ownedBitmap);
    conclude(s, target.seq, 'fail');
    return false;
  }
}

function handleWorkerFailure(s: EvaluatorState, failure: SupervisedWorkerFailure): void {
  if (failure.kind === 'post-error') {
    console.error('Outgoing worker request validation failed:', failure.reason);
    return;
  }
  if (s.destroyed) return;
  const seq = s.flight.sequence;
  console.error('Worker error, transitioning immediately to fail state:', failure.reason);
  endFlight(s, seq);
  clearWatchdog(s);
  if (s.flight.trailing) {
    update(s, { recovery: true });
    reportFailure(s, 'WORKER_ERROR');
    runTrailing(s);
    return;
  }
  if (dropIfOutdated(s, seq)) {
    update(s, { recovery: true });
    reportFailure(s, 'WORKER_ERROR');
    return;
  }
  update(s, { status: 'fail', recovery: true });
  reportFailure(s, 'WORKER_ERROR');
  settle(s, seq, true);
}

function handleInvalidResponse(s: EvaluatorState, raw: unknown): void {
  if (s.destroyed) return;
  const seq = s.flight.sequence;
  console.error('Worker response validation failed:', raw);
  s.worker.client?.clearWatchdog(seq);
  endFlight(s, seq);
  clearWatchdog(s);
  if (!dropIfOutdated(s, seq)) update(s, { status: 'fail' });
  reportFailure(s, 'VALIDATION_ERROR');
  settle(s, seq, true);
}

function handleResponse(s: EvaluatorState, data: WorkerResponse): void {
  if (s.destroyed) return;
  const seq = s.flight.sequence;
  const { configId } = data;
  // Untracked messages carry no request identity; ignore them without touching flight state.
  if (!configId) return;

  // Superseded ACK: release backpressure; only the current request falls back to idle.
  if ('dropped' in data && data.dropped) {
    s.worker.client?.clearWatchdog();
    releaseBusy(s);
    if (runTrailing(s)) return;
    if (configId === String(seq)) conclude(s, seq, 'idle');
    return;
  }

  // Late result for an older request: release backpressure, keep the current status.
  if (configId !== String(seq)) {
    s.worker.client?.clearWatchdog();
    releaseBusy(s);
    runTrailing(s);
    return;
  }

  clearWatchdog(s, seq);

  if ('retryWithImageData' in data && data.retryWithImageData) {
    // Worker Degradation Cache: this worker cannot draw bitmaps, so send pixels from now on.
    s.worker.offscreenDegraded = true;
    // Resend the request's own frame (the worker hands its bitmap back); the preview canvas
    // is only a fallback for a worker that did not.
    const pixels = ('imageBitmap' in data && data.imageBitmap ? convertBitmap(s, data.imageBitmap) : null) ?? readCanvasPixels(s);
    if (!pixels) {
      conclude(s, seq, 'fail');
      return;
    }
    const { current } = s.flight;
    const ownerGeneration = s.worker.client?.generation ?? 0;
    if (postOrFail(s, ownerGeneration, { seq, moduleCount: current?.moduleCount, quietZoneModules: current?.quietZoneModules }, pixels, pixels)) {
      armWatchdog(s, seq);
    }
    return;
  }

  if (!('success' in data)) return;
  if (s.flight.startedAt !== null) {
    s.flight.lastLatency = s.clock.now() - s.flight.startedAt;
  }
  s.worker.client?.markHealthy(seq);
  endFlight(s, seq);
  s.flight.consecutiveTimeouts = 0;
  if (runTrailing(s)) return;
  applyResult(s, seq, data, true);
}
