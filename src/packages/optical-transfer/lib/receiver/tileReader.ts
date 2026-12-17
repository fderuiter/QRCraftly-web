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

/**
 * The multi-code receiver (#1142). It reads the camera itself, frame by frame, instead of the
 * scanner's one-code loop: a full search finds every tile, then the frames after it read each
 * tile from its known corners (the fast path) until tracking is lost. Frames go to a pool of
 * decoder workers; when every worker is busy the camera frame is skipped, never queued.
 */
import {
  createSupervisedWorker,
  type SupervisedWorker,
  type SupervisedWorkerFailure,
  type WorkerLike,
} from '@/packages/core/worker';
import type { QrPoint, QrTile } from '@/packages/qr-decode';
import type { CameraFrameLoop, ScanCorners } from '@/packages/optical-scanner/client';
import { TILE_LAYOUTS, type TileLayout } from '../multicode/layout';
import { createDecoderPool, type DecoderPool } from '../multicode/pool';
import { TileTracker, createSymbolDedup, type Rect, type TileCrop } from '../multicode/tracker';
import type { TileCode, TileReadRequest, TileReadResponse } from './tileContracts';

/**
 * The layout a stream of codes of this version and count was sent with, or null when no layout
 * uses that version (a single-code stream): the reader then searches every frame.
 * @param version - QR version of the codes found.
 * @param found - How many were found in one frame.
 */
export function layoutForCodes(version: number, found: number): TileLayout | null {
  const candidates = Object.values(TILE_LAYOUTS)
    .filter((layout) => layout.version === version)
    .sort((a, b) => a.tiles - b.tiles);
  return candidates.find((layout) => layout.tiles >= found) ?? candidates.at(-1) ?? null;
}

function boundsOf(corners: TileCode['corners']): Rect {
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function cornersOf(rect: Rect): QrTile['corners'] {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  return [{ x: rect.x, y: rect.y }, { x: right, y: rect.y }, { x: right, y: bottom }, { x: rect.x, y: bottom }];
}

/**
 * Computes the integer-clamped union bounding box of planned tile crops inside `(0, 0, frame.width, frame.height)`.
 * @param crops - Planned tile crops from `TileTracker`.
 * @param frame - Full camera frame dimensions.
 * @returns The clamped integer ROI rectangle, or null if no valid positive-area ROI exists.
 */
export function unionCropRoi(crops: readonly Pick<TileCrop, 'rect'>[], frame: { width: number; height: number }): Rect | null {
  if (crops.length === 0 || !Number.isFinite(frame.width) || !Number.isFinite(frame.height)) return null;
  const frameW = Math.floor(frame.width);
  const frameH = Math.floor(frame.height);
  if (frameW <= 0 || frameH <= 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { rect } of crops) {
    if (
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height) ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      continue;
    }
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return null;
  }
  const x = Math.max(0, Math.min(frameW, Math.floor(minX)));
  const y = Math.max(0, Math.min(frameH, Math.floor(minY)));
  const right = Math.max(x, Math.min(frameW, Math.ceil(maxX)));
  const bottom = Math.max(y, Math.min(frameH, Math.ceil(maxY)));
  const width = right - x;
  const height = bottom - y;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/**
 * Translates a QR symbol's four corner points by `(dx, dy)`.
 * @param corners - Four corners in order (TL, TR, BR, BL).
 * @param dx - Horizontal offset in pixels.
 * @param dy - Vertical offset in pixels.
 * @returns The translated corner tuple.
 */
export function offsetCorners(
  corners: readonly [QrPoint, QrPoint, QrPoint, QrPoint],
  dx: number,
  dy: number
): [QrPoint, QrPoint, QrPoint, QrPoint] {
  return [
    { x: corners[0].x + dx, y: corners[0].y + dy },
    { x: corners[1].x + dx, y: corners[1].y + dy },
    { x: corners[2].x + dx, y: corners[2].y + dy },
    { x: corners[3].x + dx, y: corners[3].y + dy },
  ];
}

/** What to read in the next frame: a full search, or these tiles from their corners. */
export interface TilePlan {
  /** Tile numbers, in the order of `tiles`. */
  numbers: number[];
  tiles: QrTile[];
  /** Union bounding box of the planned crops in integer frame pixels, or null if full-frame fallback is needed. */
  roi: Rect | null;
}

/**
 * The tracking state of one receiver, without any pixels or workers, so it can be tested on its
 * own. `plan` says what to read in a frame and `report` takes what came back.
 */
export class TileReadSession {
  private layout: TileLayout | null = null;
  private tracker: TileTracker | null = null;
  /** Last corners each tile was read at; a predicted tile has none until it first reads. */
  private corners = new Map<number, QrTile['corners']>();

  /** True while tiles are tracked and frames are read on the fast path. */
  public get isTracking(): boolean {
    return this.tracker?.isTracking ?? false;
  }

  /**
   * @param frame - Frame size in pixels.
   * @returns The tracked tiles to read, or null for a full search.
   */
  public plan(frame: { width: number; height: number }): TilePlan | null {
    const { tracker, layout } = this;
    if (!tracker || !layout) return null;
    const plan = tracker.plan(frame);
    if (plan.kind === 'search') return null;
    const positions = tracker.positions;
    const numbers = plan.crops.map((crop) => crop.tile);
    const tiles = numbers.map((tile) => {
      const rect = positions.get(tile);
      return { corners: this.corners.get(tile) ?? cornersOf(rect ?? { x: 0, y: 0, width: 0, height: 0 }), version: layout.version, level: 'L' as const };
    });
    return { numbers, tiles, roi: unionCropRoi(plan.crops, frame) };
  }

  /**
   * Takes what a frame read.
   * @param plan - The plan the frame was read with (null for a search).
   * @param codes - The worker's codes for it.
   * @returns The codes that read.
   */
  public report(plan: TilePlan | null, codes: ReadonlyArray<TileCode | null>): TileCode[] {
    const read = codes.filter((code): code is TileCode => code !== null);
    if (!plan) {
      this.reportSearch(read);
      return read;
    }
    if (!this.tracker) return read;
    const results = plan.numbers.map((tile, index) => {
      const code = codes[index] ?? null;
      if (code) this.corners.set(tile, code.corners);
      return { tile, ok: code !== null, rect: code ? boundsOf(code.corners) : undefined };
    });
    this.tracker.reportCrops(results);
    if (!this.tracker.isTracking) this.corners.clear();
    return read;
  }

  private reportSearch(read: TileCode[]): void {
    if (read.length === 0) return;
    const layout = layoutForCodes(read[0].version, read.length);
    if (!layout) {
      this.layout = null;
      this.tracker = null;
      this.corners.clear();
      return;
    }
    if (layout !== this.layout) {
      this.layout = layout;
      this.tracker = new TileTracker({ layout });
    }
    const tracker = this.tracker;
    if (!tracker) return;
    const tiles = read.filter((code) => code.version === layout.version);
    const rects = tiles.map((code) => boundsOf(code.corners));
    tracker.reportSearch(rects);
    this.corners.clear();
    // Found tiles keep their exact corners; predicted ones start from their box.
    for (const [tile, rect] of tracker.positions) {
      const index = rects.indexOf(rect);
      if (index >= 0) this.corners.set(tile, tiles[index].corners);
    }
  }
}

/** A decoder worker as the reader uses it. */
export interface TileWorker extends WorkerLike<TileReadRequest> {
  postMessage(message: TileReadRequest, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<TileReadResponse>) => void) | null;
  /** Set when the worker can report a crash (a real `Worker` can). */
  onerror?: ((event: ErrorEvent) => void) | null;
  /** Set when the worker can report a message it could not deserialize. */
  onmessageerror?: ((event: MessageEvent) => void) | null;
  terminate(): void;
}

/** How long one decode may take before its worker is treated as stuck (#1707). */
export const TILE_JOB_DEADLINE_MS = 3000;

/** Failures in a row (timeouts, crashes, failed starts or posts) before a slot is given up. */
export const MAX_TILE_SLOT_FAILURES = 3;

/** The parts of a video element the reader uses. */
export interface TileVideoSource {
  readonly readyState: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
}

export interface TileReaderOptions {
  /** The element the camera streams into. */
  getVideo: () => TileVideoSource | null;
  /** Decoder workers to run. */
  poolSize: number;
  /** Receives every code read once: repeats of a data frame are dropped. */
  onText: (text: string) => void;
  /** Receives where the first code of a frame sat, for the lock-on brackets. */
  onCorners?: (corners: ScanCorners) => void;
  /** Receives every code a camera frame read, repeats included, once per camera frame read (none is an empty list). */
  onFrameRead?: (codes: readonly TileCode[]) => void;
  /** Starts one decoder worker. */
  spawnWorker: () => TileWorker;
  /** Grabs the current camera frame, optionally cropped to `roi`. Defaults to `createImageBitmap`. */
  grab?: (video: TileVideoSource, roi?: Rect | null) => Promise<ImageBitmap>;
  /** Decode deadline per job in milliseconds; defaults to {@link TILE_JOB_DEADLINE_MS}. */
  jobDeadlineMs?: number;
  /** Called once a run when every worker slot has failed too often and no frame can be read. */
  onUnavailable?: () => void;
}

/** A started reader is the camera session's frame loop. */
export type TileReader = CameraFrameLoop;

interface Job {
  plan: TilePlan | null;
  roi: Rect | null;
  request: Omit<TileReadRequest, 'id'>;
}

interface Result {
  plan: TilePlan | null;
  roi: Rect | null;
  response: TileReadResponse;
}

/** One worker slot of a run, backed by a supervised worker. */
interface Slot {
  supervisor: SupervisedWorker<TileReadRequest, TileWorker>;
}

/** A job posted to a slot's worker generation. Settles exactly once. */
interface PendingJob {
  slot: Slot;
  workerGeneration: number;
  resolve: (response: TileReadResponse) => void;
  reject: (reason: Error) => void;
}

function isTileReadResponse(value: unknown): value is TileReadResponse {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'number';
}

function tileFailureMessage(kind: SupervisedWorkerFailure['kind']): string {
  switch (kind) {
    case 'error':
      return 'The decoder worker crashed.';
    case 'messageerror':
      return 'The decoder worker sent an unreadable reply.';
    case 'timeout':
      return 'The decoder worker did not answer.';
    case 'post-error':
      return 'The decoder worker did not take the frame.';
    case 'spawn-error':
      return 'The decoder worker did not start.';
  }
}

/** `HTMLVideoElement.HAVE_CURRENT_DATA`. */
const HAVE_CURRENT_DATA = 2;

/**
 * Creates the reader. Nothing runs and no worker starts until `start`.
 *
 * Each `start` begins a new generation (#1707). A decode job holds its slot's worker, a deadline
 * and the generation it was dispatched in, and settles exactly once. A reply, the deadline, a
 * worker error or `stop` settles it, so a silent or crashed worker never holds a slot forever. A
 * stuck worker is terminated and replaced on the slot's next job, up to
 * {@link MAX_TILE_SLOT_FAILURES} failures in a row; when every slot has given up, the reader stops
 * grabbing frames and calls `onUnavailable`. A frame grabbed for an older generation is closed,
 * never posted, and late replies from replaced workers are ignored.
 * @param options - Video source, pool size, callbacks and worker factory.
 * @returns The frame loop to hand to the camera session.
 */
export function createTileReader(options: TileReaderOptions): TileReader {
  const size = Math.max(1, Math.floor(options.poolSize));
  const deadlineMs = options.jobDeadlineMs ?? TILE_JOB_DEADLINE_MS;
  const grab =
    options.grab ??
    ((video: TileVideoSource, roi?: Rect | null) => {
      if (typeof HTMLVideoElement === 'undefined' || !(video instanceof HTMLVideoElement)) {
        return Promise.reject(new Error('No camera frame to grab.'));
      }
      if (roi && roi.width > 0 && roi.height > 0) {
        return createImageBitmap(video, roi.x, roi.y, roi.width, roi.height);
      }
      return createImageBitmap(video);
    });
  let slots: Slot[] = [];
  let pool: DecoderPool<Job> | null = null;
  let session = new TileReadSession();
  let dedup = createSymbolDedup();
  let running = false;
  let generation = 0;
  let unavailableReported = false;
  let handle: { video: TileVideoSource; id: number } | { video: null; id: number } | null = null;
  let frameId = 0;
  let requestId = 0;
  let grabbing = false;
  const pending = new Map<number, PendingJob>();

  const failSlotJobs = (slot: Slot, reason: string): void => {
    for (const [id, job] of pending) {
      if (job.slot !== slot) continue;
      pending.delete(id);
      job.reject(new Error(reason));
    }
  };

  const createSlot = (): Slot => {
    const slot: Slot = {
      supervisor: createSupervisedWorker<TileReadRequest, TileWorker>({
        spawn: () => options.spawnWorker(),
        timeoutMs: deadlineMs,
        maxRestarts: MAX_TILE_SLOT_FAILURES - 1,
        onMessage: ({ data, generation: workerGeneration }) => {
          if (!isTileReadResponse(data)) return;
          const job = pending.get(data.id);
          // A reply from a worker generation that no longer owns the job is ignored.
          if (!job || job.slot !== slot || job.workerGeneration !== workerGeneration) return;
          pending.delete(data.id);
          slot.supervisor.markHealthy(data.id);
          job.resolve(data);
        },
        onFailure: (failure) => {
          failSlotJobs(slot, tileFailureMessage(failure.kind));
        },
      }),
    };
    return slot;
  };

  const allSlotsFailed = (): boolean => slots.length > 0 && slots.every((slot) => slot.supervisor.exhausted);

  /** The pool's runner for one generation: it never posts an older generation's frame. */
  const runFor =
    (owner: number) =>
    (job: Job, index: number): Promise<Result> =>
      new Promise<Result>((resolve, reject) => {
        const slot = slots[index];
        if (owner !== generation || !slot || slot.supervisor.exhausted) {
          job.request.image.close();
          reject(new Error(owner !== generation ? 'The reader stopped.' : 'No decoder worker is available.'));
          return;
        }
        const worker = slot.supervisor.ensureWorker();
        if (!worker) {
          job.request.image.close();
          reject(new Error('The decoder worker did not start.'));
          return;
        }
        const id = ++requestId;
        const workerGeneration = slot.supervisor.generation;
        pending.set(id, { slot, workerGeneration, resolve: (response) => resolve({ plan: job.plan, roi: job.roi, response }), reject });
        const posted = slot.supervisor.post({ ...job.request, id }, [job.request.image], {
          sequence: id,
          timeoutMs: deadlineMs,
        });
        if (posted === null) {
          // The frame was not transferred, so it is still ours to close.
          job.request.image.close();
        }
      });

  const resultFor =
    (owner: number) =>
    ({ plan, roi, response }: Result): void => {
      if (!running || owner !== generation) return;
      const fullFrameCodes = roi
        ? response.codes.map((code) => (code ? { ...code, corners: offsetCorners(code.corners, roi.x, roi.y) } : null))
        : response.codes;
      const codes = session.report(plan, fullFrameCodes);
      if (codes.length > 0) {
        const [first] = codes;
        options.onCorners?.([first.corners[0], first.corners[1], first.corners[2], first.corners[3]]);
      }
      options.onFrameRead?.(codes);
      for (const code of codes) {
        if (dedup.accept(code.text)) options.onText(code.text);
      }
    };

  const onFrame = async (): Promise<void> => {
    const video = options.getVideo();
    const active = pool;
    if (!video || !active || grabbing || video.readyState < HAVE_CURRENT_DATA || video.videoWidth === 0) return;
    if (allSlotsFailed()) {
      if (!unavailableReported) {
        unavailableReported = true;
        options.onUnavailable?.();
      }
      return;
    }
    // Every worker busy: skip this camera frame rather than queue a stale one.
    if (active.stats().inFlight >= size) return;
    const owner = generation;
    grabbing = true;
    try {
      const frame = { width: video.videoWidth, height: video.videoHeight };
      const plan = session.plan(frame);
      const roi = plan?.roi ?? null;
      const image = await grab(video, roi);
      // Stopped, or stopped and started again, while grabbing: this frame belongs to no run.
      if (!running || owner !== generation || active !== pool) {
        image.close();
        return;
      }
      const appliedRoi = roi && image.width === roi.width && image.height === roi.height ? roi : null;
      const requestTiles = plan
        ? appliedRoi
          ? plan.tiles.map((tile) => ({ ...tile, corners: offsetCorners(tile.corners, -appliedRoi.x, -appliedRoi.y) }))
          : plan.tiles
        : null;
      active.submit(++frameId, [{ plan, roi: appliedRoi, request: { image, tiles: requestTiles } }]);
    } catch {
      // A frame that cannot be grabbed (the stream just stopped) is skipped.
    } finally {
      if (owner === generation) grabbing = false;
    }
  };

  const schedule = (): void => {
    if (!running) return;
    const video = options.getVideo();
    const tick = () => {
      void onFrame();
      schedule();
    };
    if (video?.requestVideoFrameCallback) {
      handle = { video, id: video.requestVideoFrameCallback(tick) };
    } else {
      handle = { video: null, id: requestAnimationFrame(tick) };
    }
  };

  return {
    start() {
      if (running) return;
      running = true;
      generation += 1;
      grabbing = false;
      unavailableReported = false;
      session = new TileReadSession();
      dedup = createSymbolDedup();
      // Workers start lazily, one per slot, so a failed start is retried on that slot's next job.
      slots = Array.from({ length: size }, () => createSlot());
      for (const slot of slots) slot.supervisor.ensureWorker();
      pool = createDecoderPool<Job, Result>({
        size,
        run: runFor(generation),
        onResult: resultFor(generation),
        onDrop: (job) => job.request.image.close(),
      });
      schedule();
    },
    stop() {
      running = false;
      generation += 1;
      if (handle?.video) handle.video.cancelVideoFrameCallback?.(handle.id);
      else if (handle) cancelAnimationFrame(handle.id);
      handle = null;
      // Settle every job still waiting, so the pool frees its slots and nothing waits forever.
      for (const job of pending.values()) {
        job.reject(new Error('The reader stopped.'));
      }
      pending.clear();
      for (const slot of slots) slot.supervisor.dispose();
      slots = [];
      pool = null;
    },
  };
}
