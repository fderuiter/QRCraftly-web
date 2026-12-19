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

import { createScannabilityClient, isWorkerResponse, type ScannabilityClient, type WorkerResponse } from '@/packages/scannability';
import { DoubleBufferPool } from '@/packages/optical-scanner/scheduler';
import { isDangerousUrl } from '@/packages/core/security';
import type { SupervisedWorkerFailure, WorkerLike } from '@/packages/core/worker';
import type { MazeData } from '@/packages/qr-matrix/maze';
import type { ArcadeTarget } from '../handoff';
import type { TargetMatrix } from './matrix';
import { renderPristineArcadeTarget } from './targetRenderer';

export type { WorkerLike };

/** Side of the square frame handed to the scanners. */
export const SCAN_FRAME_SIZE = 256;

/**
 * Deadline for one scan, from capture to verdict. It covers the native detector and the worker,
 * so neither can hold the pipeline busy for longer (#1706).
 */
export const SCAN_WATCHDOG_MS = 1500;

/**
 * Worker failures (timeouts, crashes, failed posts) in a row before the pipeline stops replacing
 * the worker and reports `unavailable` instead of retrying forever.
 */
export const MAX_WORKER_FAILURES = 3;

/** Minimal `BarcodeDetector` surface. */
export interface DetectorLike {
  /** Decodes barcodes in an image. */
  detect: (source: ImageData) => Promise<ReadonlyArray<{ rawValue: string }>>;
}

/** Layer 2 (empirical) verdict. */
export type EmpiricalStatus = 'scannable' | 'corrupted' | 'unavailable';

/** Result of one empirical scan. */
export interface ScanOutcome {
  /** Verdict. */
  status: EmpiricalStatus;
  /** Decoded payload when scannable. */
  decoded: string | null;
  /** Which decoder produced the verdict. */
  engine: 'native' | 'worker' | 'none';
}

/** Dependencies of {@link EmpiricalScanPipeline}; all injectable so it runs headless. */
export interface EmpiricalScanOptions {
  /** Renders the current board into a {@link SCAN_FRAME_SIZE}² frame. */
  captureFrame: () => ImageData | null;
  /** Payload the board encodes (shown when the worker, which returns no text, succeeds). */
  expectedPayload: () => string;
  /** Whether the player is still firing; catch-up scans wait until input stops. */
  isInputActive: () => boolean;
  /** Receives each fresh verdict. Stale verdicts are never reported. */
  onResult: (outcome: ScanOutcome) => void;
  /** Native `BarcodeDetector`, tried first when present. */
  detector?: DetectorLike | null;
  /** Spawns the fallback Scannability Worker (lazily, on first use). */
  createWorker?: () => WorkerLike | null;
  /** Scan deadline in milliseconds; defaults to {@link SCAN_WATCHDOG_MS}. */
  deadlineMs?: number;
}

/** The one scan in flight: its token, the payload captured with its frame, and its decoder. */
interface Attempt {
  token: number;
  payload: string;
  engine: 'native' | 'worker';
  /** A newer board was requested while this scan ran, so its verdict is no longer current. */
  stale: boolean;
}

/**
 * Layer 2 of the dual-layer verification engine. Each request captures the damaged board,
 * then decodes it with the native `BarcodeDetector` when available, falling back to the
 * off-thread Scannability Worker with zero-copy `ArrayBuffer` transfer and a double-buffered
 * pool that recycles the returned buffers.
 *
 * Only one scan is in flight. Requests made while busy are coalesced into a single
 * "blocked" flag and mark the scan in flight stale, so its verdict (which describes an older
 * board) is never published; when it finishes and input has stopped, one catch-up scan runs
 * so the verdict always reflects the final board. Replies for superseded scans are discarded
 * by sequence token. The expected payload is read with the frame, so a worker success always
 * names the board it scanned.
 *
 * One deadline, started before any decoder call, bounds each scan (#1706). A native detector
 * that hangs is dropped for the worker; a worker that stalls, crashes or cannot be posted to is
 * replaced, up to {@link MAX_WORKER_FAILURES} times in a row, after which the verdict is
 * `unavailable`.
 */
export class EmpiricalScanPipeline {
  private readonly options: EmpiricalScanOptions;
  private readonly pool = new DoubleBufferPool(SCAN_FRAME_SIZE, SCAN_FRAME_SIZE);
  private readonly client: ScannabilityClient;
  private nativeFailed = false;
  private busy = false;
  private blocked = false;
  private sequence = 0;
  private attempt: Attempt | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  /**
   * Creates a pipeline.
   * @param options - Injected capture, decoders and callbacks.
   */
  constructor(options: EmpiricalScanOptions) {
    this.options = options;
    this.client = createScannabilityClient({
      spawn: () => {
        try {
          return this.options.createWorker?.() ?? null;
        } catch (err) {
          console.warn('The Scannability Worker could not start:', err);
          return null;
        }
      },
      timeoutMs: 0,
      maxRestarts: MAX_WORKER_FAILURES - 1,
      onResponse: (response) => this.handleWorkerResponse(response),
      onRetiredResponse: (data) => {
        if (isWorkerResponse(data) && 'buffer' in data && data.buffer instanceof ArrayBuffer) {
          this.pool.release(data.buffer);
        }
      },
      onFailure: (failure) => this.handleWorkerFailure(failure),
    });
  }

  /** @returns Whether a scan is in flight. */
  get isBusy(): boolean {
    return this.busy;
  }

  /** @returns Whether a request arrived while busy and still needs a catch-up scan. */
  get hasPendingCatchUp(): boolean {
    return this.blocked;
  }

  /** Requests a scan of the current board (coalesced while one is in flight). */
  request(): void {
    if (this.disposed) return;
    if (this.busy) {
      this.blocked = true;
      if (this.attempt) this.attempt.stale = true;
      return;
    }
    void this.run();
  }

  /** Runs the pending catch-up scan once input has stopped. */
  settle(): void {
    if (!this.disposed && this.blocked && !this.busy && !this.options.isInputActive()) void this.run();
  }

  /** Stops the worker and ignores any late replies. */
  dispose(): void {
    this.disposed = true;
    this.clearWatchdog();
    this.attempt = null;
    this.blocked = false;
    this.client.dispose();
    this.pool.clear();
  }

  private async run(): Promise<void> {
    this.busy = true;
    this.blocked = false;
    const token = ++this.sequence;
    const frame = this.options.captureFrame();
    if (!frame) {
      this.busy = false;
      return;
    }
    const attempt: Attempt = { token, payload: this.options.expectedPayload(), engine: 'native', stale: false };
    this.attempt = attempt;
    // The deadline starts before any decoder call, so a hung detector is bounded too.
    this.startWatchdog(attempt);

    const detector = this.nativeFailed ? null : this.options.detector;
    if (detector) {
      try {
        const codes = await detector.detect(frame);
        const decoded = codes[0]?.rawValue ?? '';
        const ok = decoded.length > 0 && !isDangerousUrl(decoded);
        this.finish(token, { status: ok ? 'scannable' : 'corrupted', decoded: ok ? decoded : null, engine: 'native' });
        return;
      } catch (err) {
        if (!this.isCurrent(token)) return;
        console.warn('Native BarcodeDetector failed, using the Scannability Worker:', err);
      }
    }

    attempt.engine = 'worker';
    if (!this.client.ensureWorker()) {
      this.finish(token, { status: 'unavailable', decoded: null, engine: 'none' });
      return;
    }

    let buffer = this.pool.acquire();
    if (buffer.byteLength !== frame.data.length) buffer = new ArrayBuffer(frame.data.length);
    const data = new Uint8ClampedArray(buffer);
    data.set(frame.data);
    const request = {
      imageData: { data, width: frame.width, height: frame.height },
      buffer,
      width: frame.width,
      height: frame.height,
      configId: String(token),
      mode: 'digital' as const,
    };
    this.client.post(request, [buffer], { sequence: token, timeoutMs: 0 });
  }

  private isCurrent(token: number): boolean {
    return !this.disposed && this.attempt?.token === token;
  }

  /**
   * Retires the current scan after its worker stalled, crashed or refused the frame. The worker
   * is replaced for the next scan, up to {@link MAX_WORKER_FAILURES} in a row; after that the
   * pipeline reports `unavailable` instead of retrying.
   */
  private handleWorkerFailure(failure: SupervisedWorkerFailure): void {
    if (failure.kind === 'post-error') {
      console.warn('The Scannability Worker could not take the frame:', failure.reason);
    } else if (failure.kind === 'error' || failure.kind === 'messageerror') {
      console.warn('The Scannability Worker failed:', failure.reason);
    }
    const attempt = this.attempt;
    if (this.disposed || !attempt || attempt.engine !== 'worker') return;
    if (failure.exhausted) {
      this.finish(attempt.token, { status: 'unavailable', decoded: null, engine: 'none' });
      return;
    }
    this.retry();
  }

  /** Ends the current scan without a verdict and schedules one fresh scan. */
  private retry(): void {
    this.clearWatchdog();
    this.attempt = null;
    this.busy = false;
    this.blocked = true;
    this.settle();
  }

  private handleWorkerResponse(response: WorkerResponse): void {
    if ('buffer' in response && response.buffer instanceof ArrayBuffer) this.pool.release(response.buffer);
    const attempt = this.attempt;
    if (this.disposed || !attempt || response.configId !== String(attempt.token)) {
      // A superseded scan answered late: its verdict describes an old board.
      return;
    }
    if ('dropped' in response || 'retryWithImageData' in response) {
      this.retry();
      return;
    }
    this.client.markHealthy(attempt.token);
    this.finish(attempt.token, {
      status: response.success ? 'scannable' : 'corrupted',
      decoded: response.success ? attempt.payload : null,
      engine: 'worker',
    });
  }

  private finish(token: number, outcome: ScanOutcome): void {
    if (!this.isCurrent(token)) return;
    const stale = this.attempt?.stale ?? false;
    this.clearWatchdog();
    this.attempt = null;
    this.busy = false;
    // A newer board is owed a scan: this verdict describes an older one.
    if (!stale) this.options.onResult(outcome);
    this.settle();
  }

  private startWatchdog(attempt: Attempt): void {
    this.clearWatchdog();
    this.watchdog = setTimeout(() => {
      this.watchdog = null;
      if (!this.isCurrent(attempt.token)) return;
      if (attempt.engine === 'native') {
        // A detector that never answers is not asked again; the worker takes over.
        console.warn('Native BarcodeDetector did not answer, using the Scannability Worker.');
        this.nativeFailed = true;
        this.retry();
        return;
      }
      this.client.reportFailure('timeout', undefined, attempt.token);
    }, this.options.deadlineMs ?? SCAN_WATCHDOG_MS);
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) {
      clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }
}

/** A 2D context subset the frame painter needs. */
export interface FramePainter {
  /** Fill colour. */
  fillStyle: string | CanvasGradient | CanvasPattern;
  /** Fills a rectangle. */
  fillRect: (x: number, y: number, w: number, h: number) => void;
}

/**
 * Paints a binary board into a square scan frame with a quiet zone. Only module state is
 * painted (no particles, reticle or shake), so the verdict reflects damage, not effects.
 * @param ctx - Target context, sized `px`².
 * @param px - Frame side in pixels.
 * @param cells - Cells along one side of the board.
 * @param quietCells - Quiet-zone width in cells.
 * @param isDark - Whether a cell is dark.
 * @param colors - Foreground and background colours.
 * @param colors.fg - Dark cell colour.
 * @param colors.bg - Light cell and quiet zone colour.
 * @publicApi
 */
export function paintScanFrame(
  ctx: FramePainter,
  px: number,
  cells: number,
  quietCells: number,
  isDark: (row: number, col: number) => boolean,
  colors: { fg: string; bg: string }
): void {
  const cell = px / (cells + quietCells * 2);
  const offset = quietCells * cell;
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = colors.fg;
  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      if (isDark(row, col)) ctx.fillRect(offset + col * cell, offset + row * cell, cell + 0.5, cell + 0.5);
    }
  }
}

/** Options for {@link paintStyledScanFrame}. */
export interface StyledScanFrameOptions {
  /** Target QR matrix. */
  matrix: TargetMatrix;
  /** Target style, colors, and maze settings. */
  target: ArcadeTarget;
  /** Precomputed maze data (or `null` when pending/disabled). */
  mazeData?: MazeData | null;
  /** Quiet-zone width in QR modules on each side (defaults to 4). */
  quietModules?: number;
  /** Optional pre-rendered pristine target layer to composite instead of re-rendering. */
  pristineLayer?: HTMLCanvasElement | null;
  /** Optional callback to paint current micro-cell or macro-module damage over the QR region. */
  paintDamage?: (ctx: CanvasRenderingContext2D, offset: number, qrPx: number) => void;
}

/**
 * Paints a square empirical scan frame with quiet zone, styled QR modules, finder eyes, optional
 * maze overlay, and current damage (excluding arena effects like particles, reticles, or shake).
 * @param ctx - Target 2D context, sized `px`².
 * @param px - Frame side in pixels.
 * @param options - Matrix, target styling/maze settings, cached layer, and damage painter.
 */
export function paintStyledScanFrame(
  ctx: CanvasRenderingContext2D,
  px: number,
  options: StyledScanFrameOptions
): void {
  const { matrix, target, mazeData, quietModules = 4, pristineLayer, paintDamage } = options;
  const totalModules = matrix.size + quietModules * 2;
  const cell = totalModules > 0 ? px / totalModules : px;
  const offset = quietModules * cell;
  const qrPx = matrix.size * cell;

  ctx.fillStyle = target.bgColor;
  ctx.fillRect(0, 0, px, px);

  if (pristineLayer) {
    ctx.drawImage(pristineLayer, offset, offset, qrPx, qrPx);
  } else if (target.isMazeEnabled && typeof document !== 'undefined') {
    const isolated = document.createElement('canvas');
    const side = Math.max(1, Math.round(qrPx));
    isolated.width = side;
    isolated.height = side;
    const isolatedCtx = isolated.getContext('2d');
    if (isolatedCtx) {
      isolatedCtx.clearRect(0, 0, side, side);
      renderPristineArcadeTarget(isolatedCtx, matrix, target, 0, 0, side, mazeData);
      ctx.drawImage(isolated, offset, offset, qrPx, qrPx);
    } else {
      renderPristineArcadeTarget(ctx, matrix, target, offset, offset, qrPx, mazeData);
    }
  } else {
    renderPristineArcadeTarget(ctx, matrix, target, offset, offset, qrPx, mazeData);
  }

  paintDamage?.(ctx, offset, qrPx);
}
