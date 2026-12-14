import { sameOriginWorker } from '@/packages/core/security';
import {
  attachWorkerListeners,
  createSupervisedWorker,
  type WorkerFailureKind,
} from '@/packages/core/worker';
import {
  isValidScannerResponse,
  type DecodedCode,
  type ScanDecoder,
  type ScannerRequest,
  cornersFromArray,
} from './contracts';

const MAX_CONSECUTIVE_RESTARTS = 3;

function spawnScannerWorker(): Worker {
  if (typeof window === 'undefined') {
    throw new Error('Web Worker can only be instantiated in browser environment');
  }
  const Worker = sameOriginWorker();
  return new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
}

const sharedSupervisor = createSupervisedWorker<unknown, Worker>({
  spawn: spawnScannerWorker,
  timeoutMs: 0,
  maxRestarts: MAX_CONSECUTIVE_RESTARTS,
});

/**
 * Retrieves or lazily instantiates the shared background Web Worker for optical scanning. Only
 * scans the platform's own detector cannot handle reach it; the worker decodes them with our
 * reader, `qr-decode` (#1178, ADR 0036).
 */
export function getScannerWorker(): Worker {
  if (typeof window === 'undefined') {
    throw new Error('Web Worker can only be instantiated in browser environment');
  }
  if (sharedSupervisor.exhausted) {
    sharedSupervisor.reset();
  }
  const worker = sharedSupervisor.ensureWorker();
  if (!worker) {
    throw new Error('Failed to spawn optical scanner worker');
  }
  return worker;
}

function disposeSharedWorker(): void {
  sharedSupervisor.retire(0);
}

/**
 * Terminates the shared scanner worker, releasing its memory, and clears the crash counter.
 * The next scan lazily provisions a fresh worker.
 * @internal
 */
export function terminateScannerWorker(): void {
  disposeSharedWorker();
  sharedSupervisor.reset();
}

/**
 * Terminates the current worker and provisions a fresh worker instance.
 * Returns null if the maximum consecutive restart limit has been reached.
 */
function recreateScannerWorker(kind: WorkerFailureKind, reason?: unknown): Worker | null {
  const failure = sharedSupervisor.reportFailure(kind, reason);

  if (failure.exhausted) {
    console.error(
      `Optical scanner worker exceeded max consecutive restarts (${failure.consecutiveFailures} > ${MAX_CONSECUTIVE_RESTARTS}). Halting auto-restart.`
    );
    return null;
  }

  console.warn(
    `Watchdog: Recreating optical scanner worker (Attempt ${failure.consecutiveFailures} of ${MAX_CONSECUTIVE_RESTARTS}).`
  );

  try {
    return sharedSupervisor.ensureWorker();
  } catch (err) {
    console.error('Failed to provision new scanner worker:', err);
    return null;
  }
}

export interface DispatchWorkerRequestOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface DispatchWorkerRequestResult {
  decoded: string | null;
  error?: string | null;
  /** The full decoded code, when one was found. */
  code?: DecodedCode | null;
  /** The decoder that read it. */
  decoder?: ScanDecoder;
}

/**
 * Posts one request to the shared worker and resolves with its answer (matched by `sequenceId`),
 * with a bounded watchdog timeout, worker recreation after a hang or crash, and clean listener
 * detachment. It never rejects: failures resolve with an `error` code.
 */
export function dispatchWorkerRequest(
  message: { sequenceId: number },
  transfer: Transferable[],
  options: DispatchWorkerRequestOptions = {}
): Promise<DispatchWorkerRequestResult> {
  const { timeoutMs = 1500, signal } = options;
  const { sequenceId } = message;

  return new Promise((resolve) => {
    let worker: Worker | null = null;
    try {
      worker = getScannerWorker();
    } catch {
      worker = null;
    }

    if (!worker || signal?.aborted) {
      resolve({ decoded: null, error: signal?.aborted ? 'ABORTED' : 'WORKER_UNAVAILABLE' });
      return;
    }

    let isDone = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let detachListeners: () => void = () => undefined;

    const finish = (result: DispatchWorkerRequestResult) => {
      if (isDone) return;
      isDone = true;
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      signal?.removeEventListener('abort', onAbort);
      detachListeners();
      resolve(result);
    };

    const handleFailure = (kind: 'error' | 'messageerror', err: unknown) => {
      if (isDone) return;
      console.warn('Worker error during scan request:', err);
      finish({ decoded: null, error: 'WORKER_ERROR' });
      recreateScannerWorker(kind, err);
    };

    const onAbort = () => finish({ decoded: null, error: 'ABORTED' });

    // Watchdog timeout to prevent unbounded hang
    timerId = setTimeout(() => {
      if (isDone) return;
      console.warn(`Watchdog: Off-thread scan request ${sequenceId} timed out after ${timeoutMs}ms.`);
      finish({ decoded: null, error: 'WATCHDOG_TIMEOUT' });
      recreateScannerWorker('timeout');
    }, timeoutMs);

    signal?.addEventListener('abort', onAbort);

    try {
      detachListeners = attachWorkerListeners(worker, {
        onMessage: (payload) => {
          if (!isValidScannerResponse(payload) || payload.sequenceId !== sequenceId) return;
          sharedSupervisor.markHealthy();
          const decoded = (payload.status === 'pass' ? payload.decodedData : null) ?? null;
          finish({
            decoded,
            error: payload.error ?? null,
            code:
              decoded === null
                ? null
                : { text: decoded, bytes: payload.decodedBytes ?? null, corners: cornersFromArray(payload.corners) },
            decoder: payload.decoder,
          });
        },
        onError: (err) => handleFailure('error', err),
        onMessageError: (err) => handleFailure('messageerror', err),
      });
      worker.postMessage(message, transfer);
    } catch (postErr) {
      console.error('Failed to postMessage to scanner worker:', postErr);
      finish({ decoded: null, error: 'DISPATCH_ERROR' });
    }
  });
}

/**
 * Callbacks the Camera Scanner Engine registers on the worker it drives.
 */
export interface ScannerWorkerHandlers {
  onMessage: (data: unknown) => void;
  onError: (reason: unknown) => void;
}

/**
 * The engine's private view of a scanner worker: post a camera frame, detach, or kill it.
 */
export interface ScannerWorkerHandle {
  /** Posts a camera frame request, transferring ownership of the listed objects. */
  postFrame: (request: ScannerRequest, transfer: Transferable[]) => void;
  /** Detaches the engine's listeners but leaves the worker running for other callers. */
  release: () => void;
  /** Detaches listeners and terminates the worker (used by watchdog recovery). */
  terminate: () => void;
}

/**
 * Creates a worker handle wired to the given handlers. Throws when no worker can be spawned
 * (for example under a strict CSP), which makes the engine fall back to main-thread decoding.
 */
export type ScannerWorkerFactory = (handlers: ScannerWorkerHandlers) => ScannerWorkerHandle;

/**
 * Default engine worker factory: attaches to the package's shared scanner worker so camera scanning
 * and file scanning reuse a single background thread.
 */
export const connectSharedScannerWorker: ScannerWorkerFactory = (handlers) => {
  const worker = getScannerWorker();
  const detach = attachWorkerListeners(worker, {
    onMessage: (data) => handlers.onMessage(data),
    onError: (event) => handlers.onError(event),
  });

  return {
    postFrame: (request, transfer) => worker.postMessage(request, transfer),
    release: detach,
    terminate: () => {
      detach();
      disposeSharedWorker();
      try {
        worker.terminate();
      } catch {
        // Already terminated by disposeSharedWorker.
      }
    },
  };
};
