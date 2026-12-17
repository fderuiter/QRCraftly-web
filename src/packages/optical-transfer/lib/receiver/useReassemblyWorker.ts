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

import { useCallback, useEffect, useRef } from 'react';
import {
  createSupervisedWorker,
  type SupervisedWorker,
  type SupervisedWorkerFailure,
} from '@/packages/core/worker';
import type { PrismManifestInfo } from '../prism/manifest';
import { spawnReassemblyWorker } from './media';
import type { ReassemblyWorkerMessage } from './receiverTypes';

/** Bounded consecutive crash cap for the long-lived reassembly worker. */
const MAX_REASSEMBLY_WORKER_RESTARTS = 3;

function isReassemblyWorkerMessage(value: unknown): value is ReassemblyWorkerMessage {
  return typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';
}

function formatReassemblyWorkerFailure(failure: SupervisedWorkerFailure): string {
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
  if (kind === 'messageerror') return 'Background worker sent an unreadable message.';
  if (kind === 'post-error') return 'Background worker could not receive the message.';
  if (kind === 'spawn-error') return 'Background worker could not start.';
  return 'Background worker error.';
}

/** What the receiver does with the worker's news. Read through a ref, so these may change every render. */
export interface ReassemblyWorkerEvents {
  /** The sender's manifest was accepted. */
  onManifest: (manifest: PrismManifestInfo, needsKey: boolean) => void;
  /** Whether the key code given last was readable. */
  onKeyStatus: (accepted: boolean) => void;
  /** Another stream is in view. */
  onSwitchOffer: (offer: PrismManifestInfo) => void;
  /** The decode moved on. */
  onProgress: (message: ReassemblyWorkerMessage) => void;
  /** A file or a bundle was reassembled. */
  onComplete: (message: ReassemblyWorkerMessage) => void;
  /** The worker failed. */
  onError: (message: string) => void;
}

/**
 * The reassembly worker (#1514): spawning it, its run id, its message protocol, and CLEAR on
 * terminate. Moved from `useOpticalReceiver`; the worker is also ended on unmount.
 * @param events - What to do with the worker's news.
 */
export function useReassemblyWorker(events: ReassemblyWorkerEvents) {
  const supervisorRef = useRef<SupervisedWorker<unknown, Worker> | null>(null);
  const activeWorkerRef = useRef<Worker | null>(null);
  /** Bumped whenever the worker stops (Clear, a reset, or a crash), so a completion still being checked is dropped (#1304). */
  const workerRunRef = useRef(0);
  /** True once the Prism stream in view has a manifest or progress: a wallet code must not end it (#1300). */
  const prismActiveRef = useRef(false);
  /** The last session received, so a fresh worker ignores its frames. */
  const finishedSessionRef = useRef<string | null>(null);
  const eventsRef = useRef(events);
  useEffect(() => {
    eventsRef.current = events;
  });

  const getSupervisor = useCallback(() => {
    if (supervisorRef.current && !supervisorRef.current.disposed) {
      return supervisorRef.current;
    }
    const supervisor = createSupervisedWorker<unknown, Worker>({
      spawn: () => spawnReassemblyWorker(),
      timeoutMs: 0,
      maxRestarts: MAX_REASSEMBLY_WORKER_RESTARTS,
      onMessage: ({ data }) => {
        supervisor.markHealthy();
        if (!isReassemblyWorkerMessage(data)) return;
        const { type } = data;
        const on = eventsRef.current;

        if (type === 'MANIFEST' && data.manifest) {
          prismActiveRef.current = true;
          on.onManifest(data.manifest, Boolean(data.needsKey));
        } else if (type === 'KEY_STATUS') {
          on.onKeyStatus(Boolean(data.accepted));
        } else if (type === 'SWITCH_OFFER' && data.offer) {
          on.onSwitchOffer(data.offer);
        } else if (type === 'PROGRESS') {
          prismActiveRef.current = true;
          on.onProgress(data);
        } else if (type === 'COMPLETE') {
          if (data.session) finishedSessionRef.current = data.session;
          on.onComplete(data);
        } else if (type === 'ERROR') {
          on.onError(data.error || 'Failed to compile binary content.');
        }
      },
      onFailure: (failure) => {
        activeWorkerRef.current = null;
        workerRunRef.current += 1;
        prismActiveRef.current = false;
        eventsRef.current.onError(formatReassemblyWorkerFailure(failure));
      },
    });
    supervisorRef.current = supervisor;
    return supervisor;
  }, []);

  const initWorker = useCallback(() => {
    const supervisor = getSupervisor();
    if (supervisor.exhausted) {
      supervisor.reset();
    }
    const prevGeneration = supervisor.generation;
    const worker = supervisor.ensureWorker();
    activeWorkerRef.current = worker;
    if (!worker) {
      throw new Error('Failed to spawn reassembly worker.');
    }
    // A camera still pointed at the stream that just finished must not receive it again.
    if (supervisor.generation !== prevGeneration && finishedSessionRef.current) {
      supervisor.post({ type: 'IGNORE_SESSION', session: finishedSessionRef.current });
    }
    return worker;
  }, [getSupervisor]);

  const terminateWorker = useCallback(() => {
    workerRunRef.current += 1;
    prismActiveRef.current = false;
    const worker = activeWorkerRef.current;
    activeWorkerRef.current = null;
    if (worker) {
      try {
        worker.postMessage({ type: 'CLEAR' });
      } catch {
        // The worker may already be gone.
      }
    }
    const supervisor = supervisorRef.current;
    if (supervisor && !supervisor.disposed) {
      supervisor.retire(0);
      supervisor.reset();
    }
  }, []);

  /** The current run: a completion checked under an older run was cleared while it was checked. */
  const currentRun = useCallback(() => workerRunRef.current, []);
  /** Whether a Prism stream is being received, so a wallet code in view must not end it. */
  const prismActive = useCallback(() => prismActiveRef.current, []);

  useEffect(() => () => {
    terminateWorker();
    supervisorRef.current?.dispose();
    supervisorRef.current = null;
  }, [terminateWorker]);

  return { initWorker, terminateWorker, currentRun, prismActive };
}
