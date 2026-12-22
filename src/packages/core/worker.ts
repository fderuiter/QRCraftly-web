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
 * Shared Web Worker lifecycle primitives for QRCraftly packages (ADR 0052).
 *
 * This module is a strict leaf in `src/packages/core` with zero imports outside `core`.
 * Call sites keep Vite's literal `sameOriginWorker()` + module-URL worker instantiation
 * inside their `spawn` factory so Trusted Types and Vite worker bundling remain intact.
 */

/** Injectable time and timer source for deterministic worker supervision tests. */
export interface WorkerClock {
  /** Monotonic timestamp in milliseconds. */
  now(): number;
  /** Schedules `callback` after `ms` milliseconds and returns a cancellable handle. */
  setTimeout(callback: () => void, ms: number): number;
  /** Cancels a handle returned by `setTimeout`. */
  clearTimeout(handle: number): void;
}

/** Default wall-clock adapter backed by `performance.now()` and global timers. */
export const systemWorkerClock: WorkerClock = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimeout: (callback, ms) => Number(globalThis.setTimeout(callback, ms)),
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
};

type WorkerEventListenerRegistrar = {
  (type: 'message', listener: (event: MessageEvent) => void): void;
  (type: 'error', listener: (event: Event) => void): void;
  (type: 'messageerror', listener: (event: Event) => void): void;
};

/**
 * Minimal structural surface of a Web Worker or headless test double.
 * Supports both `EventTarget` (`addEventListener`/`removeEventListener`) and property-based
 * (`onmessage`/`onerror`/`onmessageerror`) targets.
 */
export interface WorkerLike<TMessage = unknown> {
  /** Posts a message to the worker, optionally transferring ownership of `transfer`. */
  postMessage(message: TMessage, transfer?: Transferable[]): void;
  /** Terminates the worker thread. */
  terminate(): void;
  addEventListener?: WorkerEventListenerRegistrar;
  removeEventListener?: WorkerEventListenerRegistrar;
  onmessage?: ((event: never) => void) | null;
  onerror?: ((event: never) => void) | null;
  onmessageerror?: ((event: never) => void) | null;
}

/** Handlers registered on a worker via {@link attachWorkerListeners}. */
export interface WorkerListenerHandlers {
  /** Called for each `message` event with `event.data` and the original `MessageEvent`. */
  onMessage: (data: unknown, event: MessageEvent) => void;
  /** Called for each `error` event (and `messageerror` when `onMessageError` is omitted). */
  onError: (event: Event) => void;
  /** Optional handler for `messageerror` events; defaults to `onError`. */
  onMessageError?: (event: Event) => void;
}

/**
 * Attaches `message`, `error`, and `messageerror` listeners to any {@link WorkerLike} target
 * and returns an idempotent `detach` function.
 */
export function attachWorkerListeners<TMessage = unknown>(
  worker: WorkerLike<TMessage>,
  handlers: WorkerListenerHandlers
): () => void {
  const onMessage = (event: MessageEvent): void => {
    handlers.onMessage(event.data, event);
  };
  const onError = (event: Event): void => {
    handlers.onError(event);
  };
  const onMessageError = (event: Event): void => {
    (handlers.onMessageError ?? handlers.onError)(event);
  };

  const useEventTarget =
    typeof worker.addEventListener === 'function' && typeof worker.removeEventListener === 'function';

  if (useEventTarget) {
    worker.addEventListener?.('message', onMessage);
    worker.addEventListener?.('error', onError);
    worker.addEventListener?.('messageerror', onMessageError);
  } else {
    worker.onmessage = onMessage;
    worker.onerror = onError;
    worker.onmessageerror = onMessageError;
  }

  let detached = false;
  return () => {
    if (detached) return;
    detached = true;
    try {
      if (useEventTarget) {
        worker.removeEventListener?.('message', onMessage);
        worker.removeEventListener?.('error', onError);
        worker.removeEventListener?.('messageerror', onMessageError);
      } else {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
      }
    } catch {
      // Worker may already be torn down; ignore listener detachment errors.
    }
  };
}

function terminateWorkerSafely<TMessage>(worker: WorkerLike<TMessage>): void {
  try {
    worker.terminate();
  } catch {
    // Already terminated or unavailable.
  }
}

function postToWorker<TMessage>(
  worker: WorkerLike<TMessage>,
  message: TMessage,
  transfer?: Transferable[]
): void {
  if (transfer !== undefined) {
    worker.postMessage(message, transfer);
  } else {
    worker.postMessage(message);
  }
}

/** Reason a supervised worker failed or was retired. */
export type WorkerFailureKind = 'error' | 'messageerror' | 'timeout' | 'post-error' | 'spawn-error';

/** Details emitted when a supervised worker fails. */
export interface SupervisedWorkerFailure {
  kind: WorkerFailureKind;
  generation: number;
  sequence: number;
  consecutiveFailures: number;
  exhausted: boolean;
  reason?: unknown;
}

/**
 * Formats a {@link SupervisedWorkerFailure} into a user-facing error message.
 * Preserves explicit messages on `Error`, `ErrorEvent`, or message-bearing reason objects,
 * and falls back to a concise description prefixed by `workerLabel`.
 * @param failure - The supervised worker failure event.
 * @param workerLabel - Display label for the worker (defaults to `'Background worker'`).
 * @returns Human-readable failure message.
 */
export function formatSupervisedWorkerFailure(
  failure: SupervisedWorkerFailure,
  workerLabel = 'Background worker'
): string {
  const { reason, kind } = failure;
  if (reason instanceof Error && reason.message) return reason.message;
  if (typeof ErrorEvent !== 'undefined' && reason instanceof ErrorEvent && reason.message) return reason.message;
  if (
    typeof reason === 'object' &&
    reason !== null &&
    'message' in reason &&
    typeof reason.message === 'string' &&
    reason.message
  ) {
    return reason.message;
  }
  if (kind === 'messageerror') return `${workerLabel} sent an unreadable message.`;
  if (kind === 'post-error') return `${workerLabel} could not receive the message.`;
  if (kind === 'spawn-error') return `${workerLabel} could not start.`;
  return `${workerLabel} error.`;
}

/** A message received from the active worker generation. */
export interface SupervisedWorkerMessage {
  data: unknown;
  event: MessageEvent;
  generation: number;
  sequence: number;
}

/** Configuration for {@link createSupervisedWorker}. */
export interface SupervisedWorkerOptions<
  TMessage = unknown,
  TWorker extends WorkerLike<TMessage> = WorkerLike<TMessage>,
> {
  /** Spawns a fresh worker instance, or returns null when Web Workers are unavailable. */
  spawn: () => TWorker | null;
  /** Time and timer adapter; defaults to {@link systemWorkerClock}. */
  clock?: WorkerClock;
  /** Watchdog timeout in milliseconds per in-flight request (0 disables automatic watchdog). */
  timeoutMs: number;
  /** Maximum consecutive restarts allowed before reporting permanent exhaustion. */
  maxRestarts: number;
  /**
   * Optional graceful retirement window in milliseconds. When positive and a request is in flight,
   * retiring waits for the in-flight worker to answer, error, or hit the grace deadline before
   * terminating it (prevents WebKit crashes during active `ImageBitmap` transfers).
   */
  retireGraceMs?: number;
  /** Called for messages from the active worker generation. */
  onMessage?: (message: SupervisedWorkerMessage) => void;
  /** Called for late messages from a retired worker before it finishes retiring. */
  onRetiredMessage?: (data: unknown, generation: number) => void;
  /** Called whenever a failure occurs on the active worker. */
  onFailure?: (failure: SupervisedWorkerFailure) => void;
  /** Called once when consecutive failures exceed `maxRestarts`. */
  onExhausted?: (failure: SupervisedWorkerFailure) => void;
}

/** Per-post options for {@link SupervisedWorker.post}. */
export interface SupervisedWorkerPostOptions {
  /** Explicit sequence token; allocates a new monotonic token when omitted. */
  sequence?: number;
  /** Overrides the default `timeoutMs` for this request (0 disables watchdog for this request). */
  timeoutMs?: number;
  /** Optional `AbortSignal` that cancels waiting/watchdog without counting as a worker crash. */
  signal?: AbortSignal;
  /** Called if `signal` aborts while this request is active. */
  onAbort?: () => void;
}

/** Managed long-lived Web Worker with generation gating, watchdog timers, and restart caps. */
export interface SupervisedWorker<
  TMessage = unknown,
  TWorker extends WorkerLike<TMessage> = WorkerLike<TMessage>,
> {
  /** Monotonic worker generation counter (increments on each successful spawn). */
  readonly generation: number;
  /** Monotonic request sequence token counter. */
  readonly sequence: number;
  /** Consecutive failures since the last healthy response. */
  readonly consecutiveFailures: number;
  /** True once failures exceed `maxRestarts` or workers are unavailable. */
  readonly exhausted: boolean;
  /** True after {@link dispose} has been called. */
  readonly disposed: boolean;
  /** True while a request is in flight (between `post`/`armWatchdog` and `markHealthy`/`clearWatchdog`/failure). */
  readonly inFlight: boolean;
  /** Returns the active worker, spawning lazily if needed, or null when exhausted/disposed/unavailable. */
  ensureWorker(): TWorker | null;
  /** Allocates and returns the next monotonic sequence token. */
  nextSequence(): number;
  /**
   * Posts a message to the active worker (spawning lazily if needed) and arms the watchdog.
   * Returns the request sequence token, or null if aborted, unavailable, exhausted, or `postMessage` threw.
   */
  post(message: TMessage, transfer?: Transferable[], options?: SupervisedWorkerPostOptions): number | null;
  /** Marks the worker healthy: resets `consecutiveFailures` to 0 and clears the matching watchdog. */
  markHealthy(sequence?: number): void;
  /** Clears the active watchdog (if matching `sequence` or omitted) without changing `consecutiveFailures`. */
  clearWatchdog(sequence?: number): void;
  /** Arms or re-arms the watchdog for `sequence` (defaulting to the current sequence). */
  armWatchdog(sequence?: number, timeoutMs?: number): void;
  /**
   * Records a failure (terminating or retiring the active worker, incrementing `consecutiveFailures`,
   * and marking `exhausted` past `maxRestarts`).
   */
  reportFailure(kind: WorkerFailureKind, reason?: unknown, sequence?: number): SupervisedWorkerFailure;
  /** Retires the current worker (gracefully if `graceMs`/`retireGraceMs` > 0 and a request is in flight). */
  retire(graceMs?: number): void;
  /** Resets `consecutiveFailures` and `exhausted` state for a fresh session. */
  reset(): void;
  /** Disposes the supervisor, clearing timers and terminating (or gracefully retiring) workers. */
  dispose(options?: { graceful?: boolean }): void;
}

interface WorkerRecord<TMessage, TWorker extends WorkerLike<TMessage>> {
  worker: TWorker;
  generation: number;
  detach: () => void;
}

interface RetiringRecord<TMessage, TWorker extends WorkerLike<TMessage>> extends WorkerRecord<TMessage, TWorker> {
  timerHandle: number | null;
}

interface ActiveWatchdog {
  handle: number | null;
  sequence: number;
  detachAbort: (() => void) | null;
}

/**
 * Creates a supervised Web Worker lifecycle manager with monotonic sequence tokens,
 * worker generation gating, bounded watchdogs, consecutive restart caps, and optional
 * graceful retirement.
 */
export function createSupervisedWorker<
  TMessage = unknown,
  TWorker extends WorkerLike<TMessage> = WorkerLike<TMessage>,
>(options: SupervisedWorkerOptions<TMessage, TWorker>): SupervisedWorker<TMessage, TWorker> {
  const clock = options.clock ?? systemWorkerClock;
  const maxRestarts = Math.max(0, Math.floor(options.maxRestarts));
  const defaultTimeoutMs = Math.max(0, options.timeoutMs);
  const defaultRetireGraceMs = Math.max(0, options.retireGraceMs ?? 0);

  let generation = 0;
  let sequence = 0;
  let consecutiveFailures = 0;
  let exhausted = false;
  let disposed = false;
  let inFlight = false;
  let active: WorkerRecord<TMessage, TWorker> | null = null;
  let watchdog: ActiveWatchdog | null = null;
  const retiring = new Set<RetiringRecord<TMessage, TWorker>>();

  const clearWatchdogInternal = (seq?: number): void => {
    if (!watchdog) return;
    if (seq !== undefined && watchdog.sequence !== seq) return;
    if (watchdog.handle !== null) {
      clock.clearTimeout(watchdog.handle);
    }
    watchdog.detachAbort?.();
    watchdog = null;
    inFlight = false;
  };

  const finishRetire = (record: RetiringRecord<TMessage, TWorker>): void => {
    if (!retiring.has(record)) return;
    retiring.delete(record);
    if (record.timerHandle !== null) {
      clock.clearTimeout(record.timerHandle);
      record.timerHandle = null;
    }
    record.detach();
    terminateWorkerSafely(record.worker);
  };

  const terminateActiveImmediate = (): void => {
    const current = active;
    active = null;
    if (!current) return;
    current.detach();
    terminateWorkerSafely(current.worker);
  };

  const retireActive = (graceMs: number): void => {
    const current = active;
    active = null;
    if (!current) return;
    if (graceMs <= 0 || !inFlight) {
      current.detach();
      terminateWorkerSafely(current.worker);
      return;
    }
    const record: RetiringRecord<TMessage, TWorker> = {
      ...current,
      timerHandle: null,
    };
    retiring.add(record);
    record.timerHandle = clock.setTimeout(() => finishRetire(record), graceMs);
  };

  const findRetiring = (gen: number): RetiringRecord<TMessage, TWorker> | undefined => {
    for (const rec of retiring) {
      if (rec.generation === gen) return rec;
    }
    return undefined;
  };

  const recordFailure = (kind: WorkerFailureKind, reason?: unknown, seq = sequence): SupervisedWorkerFailure => {
    const gen = active?.generation ?? generation;
    clearWatchdogInternal();
    terminateActiveImmediate();
    consecutiveFailures += 1;
    const nowExhausted = consecutiveFailures > maxRestarts;
    if (nowExhausted) exhausted = true;
    const failure: SupervisedWorkerFailure = {
      kind,
      generation: gen,
      sequence: seq,
      consecutiveFailures,
      exhausted: nowExhausted,
      reason,
    };
    if (!disposed) {
      options.onFailure?.(failure);
      if (nowExhausted) {
        options.onExhausted?.(failure);
      }
    }
    return failure;
  };

  const armWatchdogInternal = (
    seq: number,
    timeoutMs: number,
    signal?: AbortSignal,
    onAbort?: () => void
  ): void => {
    clearWatchdogInternal();
    inFlight = true;
    let detachAbort: (() => void) | null = null;
    if (signal) {
      const handleAbort = (): void => {
        if (watchdog?.sequence !== seq) return;
        clearWatchdogInternal(seq);
        onAbort?.();
      };
      signal.addEventListener('abort', handleAbort, { once: true });
      detachAbort = () => signal.removeEventListener('abort', handleAbort);
    }
    const handle =
      timeoutMs > 0
        ? clock.setTimeout(() => {
            if (disposed || watchdog?.sequence !== seq) return;
            recordFailure('timeout', new Error(`Worker timed out after ${timeoutMs} ms`), seq);
          }, timeoutMs)
        : null;
    watchdog = { handle, sequence: seq, detachAbort };
  };

  const ensureWorker = (): TWorker | null => {
    if (disposed || exhausted) return null;
    if (active) return active.worker;

    let spawned: TWorker | null;
    try {
      spawned = options.spawn();
    } catch (err) {
      recordFailure('spawn-error', err);
      return null;
    }

    if (!spawned) {
      exhausted = true;
      return null;
    }

    generation += 1;
    const myGen = generation;
    const detach = attachWorkerListeners(spawned, {
      onMessage: (data, event) => {
        const retiringRecord = findRetiring(myGen);
        if (retiringRecord) {
          options.onRetiredMessage?.(data, myGen);
          finishRetire(retiringRecord);
          return;
        }
        if (disposed || !active || active.generation !== myGen) return;
        options.onMessage?.({ data, event, generation: myGen, sequence });
      },
      onError: (event) => {
        const retiringRecord = findRetiring(myGen);
        if (retiringRecord) {
          finishRetire(retiringRecord);
          return;
        }
        if (disposed || !active || active.generation !== myGen) return;
        recordFailure('error', event);
      },
      onMessageError: (event) => {
        const retiringRecord = findRetiring(myGen);
        if (retiringRecord) {
          finishRetire(retiringRecord);
          return;
        }
        if (disposed || !active || active.generation !== myGen) return;
        recordFailure('messageerror', event);
      },
    });

    active = { worker: spawned, generation: myGen, detach };
    return spawned;
  };

  return {
    get generation() {
      return generation;
    },
    get sequence() {
      return sequence;
    },
    get consecutiveFailures() {
      return consecutiveFailures;
    },
    get exhausted() {
      return exhausted;
    },
    get disposed() {
      return disposed;
    },
    get inFlight() {
      return inFlight;
    },
    ensureWorker,
    nextSequence() {
      sequence += 1;
      return sequence;
    },
    post(message, transfer, postOptions) {
      if (disposed || exhausted) return null;
      if (postOptions?.signal?.aborted) {
        postOptions.onAbort?.();
        return null;
      }
      const worker = ensureWorker();
      if (!worker) return null;

      const seq = postOptions?.sequence ?? ++sequence;
      if (seq > sequence) sequence = seq;
      const timeout = postOptions?.timeoutMs ?? defaultTimeoutMs;
      armWatchdogInternal(seq, timeout, postOptions?.signal, postOptions?.onAbort);

      try {
        postToWorker(worker, message, transfer);
        return seq;
      } catch (err) {
        recordFailure('post-error', err, seq);
        return null;
      }
    },
    markHealthy(seq) {
      consecutiveFailures = 0;
      clearWatchdogInternal(seq);
    },
    clearWatchdog(seq) {
      clearWatchdogInternal(seq);
    },
    armWatchdog(seq = sequence, timeoutMs = defaultTimeoutMs) {
      if (disposed) return;
      armWatchdogInternal(seq, timeoutMs);
    },
    reportFailure(kind, reason, seq) {
      return recordFailure(kind, reason, seq);
    },
    retire(graceMs = defaultRetireGraceMs) {
      retireActive(graceMs);
    },
    reset() {
      if (disposed) return;
      consecutiveFailures = 0;
      exhausted = false;
    },
    dispose(disposeOptions) {
      if (disposed) return;
      disposed = true;
      const shouldGracefullyRetire = Boolean(disposeOptions?.graceful) && defaultRetireGraceMs > 0 && inFlight;
      if (shouldGracefullyRetire) {
        retireActive(defaultRetireGraceMs);
        clearWatchdogInternal();
        return;
      }
      clearWatchdogInternal();
      terminateActiveImmediate();
      for (const rec of [...retiring]) {
        finishRetire(rec);
      }
    },
  };
}

/** Result of parsing an incoming message in {@link runOneShotWorker}. */
export type OneShotParseResult<TResult> =
  | { accept: true; value: TResult }
  | { accept: false; reject?: boolean; reason?: unknown };

/** Settlement outcome of {@link runOneShotWorker}. */
export type OneShotWorkerOutcome<TResult> =
  | { ok: true; value: TResult }
  | {
      ok: false;
      kind: 'unavailable' | 'aborted' | 'timeout' | 'error' | 'messageerror' | 'post-error' | 'rejected';
      reason?: unknown;
    };

/** Configuration for {@link runOneShotWorker}. */
export interface OneShotWorkerOptions<
  TResult,
  TMessage = unknown,
  TWorker extends WorkerLike<TMessage> = WorkerLike<TMessage>,
> {
  /** Spawns a worker for this single request, or returns null when unavailable. */
  spawn: () => TWorker | null;
  /** Payload to post to the worker. */
  message: TMessage;
  /** Optional transfer list passed to `postMessage`. */
  transfer?: Transferable[];
  /** Watchdog timeout in milliseconds. */
  timeoutMs: number;
  /** Time and timer adapter; defaults to {@link systemWorkerClock}. */
  clock?: WorkerClock;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
  /** Validates and maps the worker's response message. */
  parseResponse: (data: unknown, event: MessageEvent) => OneShotParseResult<TResult>;
}

/**
 * Runs a single request on a dedicated one-shot Web Worker.
 * Settles **exactly once** across `message`, `error`, `messageerror`, `postMessage` failure,
 * `AbortSignal`, and watchdog timeout, then detaches all listeners and terminates the worker.
 */
export function runOneShotWorker<
  TResult,
  TMessage = unknown,
  TWorker extends WorkerLike<TMessage> = WorkerLike<TMessage>,
>(options: OneShotWorkerOptions<TResult, TMessage, TWorker>): Promise<OneShotWorkerOutcome<TResult>> {
  const clock = options.clock ?? systemWorkerClock;

  if (options.signal?.aborted) {
    return Promise.resolve({ ok: false, kind: 'aborted' });
  }

  let worker: TWorker | null;
  try {
    worker = options.spawn();
  } catch (err) {
    return Promise.resolve({ ok: false, kind: 'unavailable', reason: err });
  }
  if (!worker) {
    return Promise.resolve({ ok: false, kind: 'unavailable' });
  }

  const activeWorker = worker;
  return new Promise<OneShotWorkerOutcome<TResult>>((resolve) => {
    let settled = false;
    let timerHandle: number | null = null;
    let detachListeners: () => void = () => undefined;

    const onAbort = (): void => {
      settle({ ok: false, kind: 'aborted' });
    };

    const settle = (outcome: OneShotWorkerOutcome<TResult>): void => {
      if (settled) return;
      settled = true;
      if (timerHandle !== null) {
        clock.clearTimeout(timerHandle);
        timerHandle = null;
      }
      options.signal?.removeEventListener('abort', onAbort);
      detachListeners();
      terminateWorkerSafely(activeWorker);
      resolve(outcome);
    };

    detachListeners = attachWorkerListeners(activeWorker, {
      onMessage: (data, event) => {
        let parsed: OneShotParseResult<TResult>;
        try {
          parsed = options.parseResponse(data, event);
        } catch (err) {
          settle({ ok: false, kind: 'rejected', reason: err });
          return;
        }
        if (parsed.accept) {
          settle({ ok: true, value: parsed.value });
        } else if (parsed.reject) {
          settle({ ok: false, kind: 'rejected', reason: parsed.reason });
        }
      },
      onError: (event) => settle({ ok: false, kind: 'error', reason: event }),
      onMessageError: (event) => settle({ ok: false, kind: 'messageerror', reason: event }),
    });

    if (options.timeoutMs > 0) {
      timerHandle = clock.setTimeout(
        () => settle({ ok: false, kind: 'timeout', reason: new Error(`Worker timed out after ${options.timeoutMs} ms`) }),
        options.timeoutMs
      );
    }

    options.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      postToWorker(activeWorker, options.message, options.transfer);
    } catch (err) {
      settle({ ok: false, kind: 'post-error', reason: err });
    }
  });
}
