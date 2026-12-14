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

import {
  createSupervisedWorker,
  runOneShotWorker,
  type OneShotWorkerOutcome,
  type SupervisedWorker,
  type SupervisedWorkerFailure,
  type WorkerClock,
  type WorkerLike,
} from '@/packages/core/worker';
import { SCANNABILITY_WATCHDOG_MS } from './evaluator/defaults';
import { assertWorkerRequest, isWorkerResponse, type WorkerRequest, type WorkerResponse } from './sharedContract';
import { createScannabilityWorker } from './workerFactory';

/** Configuration for {@link createScannabilityClient}. */
export interface ScannabilityClientOptions {
  /** Spawns a Scannability Worker; defaults to {@link createScannabilityWorker}. */
  spawn?: () => WorkerLike | null;
  /** Time and timer adapter; defaults to the system clock. */
  clock?: WorkerClock;
  /** Watchdog timeout in milliseconds per request; defaults to 1500ms (0 disables automatic watchdog). */
  timeoutMs?: number;
  /** Maximum consecutive restarts allowed before reporting exhaustion; defaults to 2. */
  maxRestarts?: number;
  /** Optional graceful retirement window in milliseconds (e.g. WebKit ImageBitmap transfer safety). */
  retireGraceMs?: number;
  /** Called for each validated response from the active worker generation. */
  onResponse?: (response: WorkerResponse, generation: number) => void;
  /** Called when the active worker posts a message that fails `isWorkerResponse`. */
  onInvalidResponse?: (raw: unknown, generation: number) => void;
  /** Called for late messages from a retired worker before it finishes retiring. */
  onRetiredResponse?: (data: unknown, generation: number) => void;
  /** Called whenever a worker failure occurs (`error`, `messageerror`, `timeout`, `post-error`, `spawn-error`). */
  onFailure?: (failure: SupervisedWorkerFailure) => void;
  /** Called once when consecutive failures exceed `maxRestarts`. */
  onExhausted?: (failure: SupervisedWorkerFailure) => void;
}

/**
 * Unified supervised client for the Scannability Worker.
 * Enforces `assertWorkerRequest` on outgoing frames, `isWorkerResponse` on incoming replies,
 * generation gating, `error`/`messageerror` handling, watchdogs, restart caps, and optional
 * graceful retirement.
 */
export type ScannabilityClient = Omit<SupervisedWorker<WorkerRequest>, 'nextSequence'>;

/**
 * Creates a supervised Scannability Worker client backed by `@/packages/core/worker`.
 */
export function createScannabilityClient(options: ScannabilityClientOptions = {}): ScannabilityClient {
  const supervisor = createSupervisedWorker<WorkerRequest, WorkerLike<WorkerRequest>>({
    spawn: options.spawn ?? createScannabilityWorker,
    clock: options.clock,
    timeoutMs: options.timeoutMs ?? SCANNABILITY_WATCHDOG_MS,
    maxRestarts: options.maxRestarts ?? 2,
    retireGraceMs: options.retireGraceMs,
    onMessage: ({ data, generation }) => {
      if (!isWorkerResponse(data)) {
        options.onInvalidResponse?.(data, generation);
        return;
      }
      options.onResponse?.(data, generation);
    },
    onRetiredMessage: options.onRetiredResponse,
    onFailure: options.onFailure,
    onExhausted: options.onExhausted,
  });

  return {
    get generation() {
      return supervisor.generation;
    },
    get sequence() {
      return supervisor.sequence;
    },
    get consecutiveFailures() {
      return supervisor.consecutiveFailures;
    },
    get exhausted() {
      return supervisor.exhausted;
    },
    get disposed() {
      return supervisor.disposed;
    },
    get inFlight() {
      return supervisor.inFlight;
    },
    ensureWorker: () => supervisor.ensureWorker(),
    post(request, transfer, postOptions) {
      assertWorkerRequest(request);
      return supervisor.post(request, transfer, postOptions);
    },
    markHealthy: (seq) => supervisor.markHealthy(seq),
    clearWatchdog: (seq) => supervisor.clearWatchdog(seq),
    armWatchdog: (seq, timeoutMs) => supervisor.armWatchdog(seq, timeoutMs),
    reportFailure: (kind, reason, seq) => supervisor.reportFailure(kind, reason, seq),
    retire: (graceMs) => supervisor.retire(graceMs),
    reset: () => supervisor.reset(),
    dispose: (disposeOptions) => supervisor.dispose(disposeOptions),
  };
}

/** Options for {@link runScannabilityOneShot}. */
export interface ScannabilityOneShotOptions {
  /** Spawns a Scannability Worker; defaults to {@link createScannabilityWorker}. */
  spawn?: () => WorkerLike | null;
  /** Optional transfer list passed to `postMessage`. */
  transfer?: Transferable[];
  /** Watchdog timeout in milliseconds; defaults to 1500ms. */
  timeoutMs?: number;
  /** Time and timer adapter; defaults to the system clock. */
  clock?: WorkerClock;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
}

/** A completed Scannability Worker verdict response. */
export type ScannabilityVerdictResponse = Extract<WorkerResponse, { success: boolean }>;

/**
 * Runs a single Scannability Worker check with request/response validation, `error` and
 * `messageerror` handling, watchdog timeout, and immediate worker termination on settlement.
 */
export function runScannabilityOneShot(
  request: WorkerRequest,
  options: ScannabilityOneShotOptions = {}
): Promise<OneShotWorkerOutcome<ScannabilityVerdictResponse>> {
  try {
    assertWorkerRequest(request);
  } catch (err) {
    return Promise.resolve({ ok: false, kind: 'post-error', reason: err });
  }

  return runOneShotWorker<ScannabilityVerdictResponse>({
    spawn: options.spawn ?? createScannabilityWorker,
    message: request,
    transfer: options.transfer,
    timeoutMs: options.timeoutMs ?? SCANNABILITY_WATCHDOG_MS,
    clock: options.clock,
    signal: options.signal,
    parseResponse: (data) => {
      if (isWorkerResponse(data) && 'success' in data) {
        return { accept: true, value: data };
      }
      return { accept: false, reject: true, reason: data };
    },
  });
}
