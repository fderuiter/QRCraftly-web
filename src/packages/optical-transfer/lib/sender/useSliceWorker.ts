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

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSupervisedWorker,
  type SupervisedWorker,
  type SupervisedWorkerFailure,
} from '@/packages/core/worker';
import type { SliceWorkerIncomingMessage, SliceWorkerOutgoingMessage } from '../contracts';
import type { TileLayoutId } from '../multicode/layout';
import type { SenderRefs } from './senderRefs';
import type { SenderFountainInfo, TransferFrame } from './senderTypes';
import { spawnSliceWorker } from './workers';

/** Bounded consecutive crash cap for the long-lived slice worker. */
const MAX_SLICE_WORKER_RESTARTS = 3;

function isSliceWorkerOutgoingMessage(value: unknown): value is SliceWorkerOutgoingMessage {
  return typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';
}

function formatSliceWorkerFailure(failure: SupervisedWorkerFailure): string {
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
  if (kind === 'messageerror') return 'Background slice worker sent an unreadable message.';
  if (kind === 'post-error') return 'Background slice worker could not receive the message.';
  if (kind === 'spawn-error') return 'Background slice worker could not start.';
  return 'Background slice worker error.';
}

/** What the sender does with the worker's news. Read through a ref, so these may change every render. */
export interface SliceWorkerEvents {
  /** A steerable transfer started: open the back channel for this session. */
  onSteerable: (sessionId: string) => void;
  /** The worker changed layout. */
  onSwitched: (tiles: TileLayoutId) => void;
  /** Frame 0 arrived while the scannability gate waits for it. */
  onFirstFrame: (frame: TransferFrame) => void;
  /** The worker gave up. */
  onError: (message: string) => void;
}

/**
 * The slice worker (#1511): spawning it, its message protocol, and stopping or ending it.
 * Moved from `useOpticalSender`.
 *
 * Stopping and ending are different on purpose. `stop` posts STOP and keeps the worker, so the
 * next Start reuses it. `terminate` posts STOP and ends the worker; only a failed scannability
 * gate does that, and it has since the gate came in with 22e07a5a (#869), which recorded no
 * reason. `git log -S "workerRef.current.terminate();"` finds it. Keep both as they are.
 * @param refs - The sender's shared refs.
 * @param events - What to do with the worker's news.
 */
export function useSliceWorker(refs: SenderRefs, events: SliceWorkerEvents) {
  const { workerRef, framePoolRef, totalFramesRef, isVerifyingHandshakeRef, switchingRef, beaconPoolRef } = refs;
  const [totalFrames, setTotalFrames] = useState(0);
  const [fountainInfo, setFountainInfo] = useState<SenderFountainInfo | null>(null);
  /** The key QR, while the person holds the button that shows it. */
  const [keyFrame, setKeyFrame] = useState<TransferFrame | null>(null);
  /**
   * The key QR hold (#1698): `current` is the reveal now held, or null when none is. Every hold
   * takes a fresh ID from `next`, and only a KEY_FRAME naming the held ID may show the key, so an
   * answer that lands after a release, a later hold, a stop or an unmount stays hidden.
   */
  const revealRef = useRef<{ next: number; current: number | null }>({ next: 0, current: null });
  const [frameBufferBytes, setFrameBufferBytes] = useState(0);
  /** Canvas of the key QR; painted whenever `keyFrame` is set. */
  const keyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const eventsRef = useRef(events);

  useEffect(() => {
    eventsRef.current = events;
    totalFramesRef.current = totalFrames;
  }, [events, totalFrames, totalFramesRef]);

  useEffect(() => {
    if (keyFrame && keyCanvasRef.current) {
      refs.renderFrameRef.current(keyCanvasRef.current, keyFrame);
    }
  }, [keyFrame, refs]);

  const handleWorkerMessage = useCallback((message: SliceWorkerOutgoingMessage | null) => {
    if (!message) return;

    switch (message.type) {
      case 'PROGRESS': {
        if (message.total) {
          setTotalFrames(message.total);
          totalFramesRef.current = message.total;
        }
        break;
      }

      case 'INITIALIZED': {
        setFountainInfo({
          k: message.fountain.k,
          symbolSize: message.fountain.symbolSize,
          compression: message.fountain.compression,
          density: message.fountain.density,
          fingerprint: message.fountain.fingerprint,
          fileCount: message.fountain.fileCount,
          keyCode: message.fountain.keyCode,
          outerCode: message.fountain.outerCode,
          tiles: message.fountain.tiles,
          beacon: message.fountain.beacon,
          steerable: message.fountain.steerable,
        });
        if (message.fountain.steerable) eventsRef.current.onSteerable(message.fountain.sessionId);
        break;
      }

      case 'BEACON': {
        if (switchingRef.current) break;
        beaconPoolRef.current.set(message.index, { size: message.size, data: message.data });
        break;
      }

      case 'SWITCHED': {
        eventsRef.current.onSwitched(message.tiles);
        break;
      }

      case 'KEY_FRAME': {
        // The worker's answer carries the key but never grants showing it: only the hold does.
        if (message.revealId !== revealRef.current.current) break;
        setKeyFrame({ size: message.size, data: message.data });
        break;
      }

      case 'FRAME': {
        // Frames of the old layout still in flight after a switch was asked for are not shown.
        if (switchingRef.current) break;
        const { index, size, data } = message;
        framePoolRef.current.storeFrame(index, size, data);
        setFrameBufferBytes(framePoolRef.current.byteLength);
        if (index === 0 && isVerifyingHandshakeRef.current) {
          eventsRef.current.onFirstFrame({ size, data });
        }
        break;
      }

      case 'ERROR': {
        eventsRef.current.onError(message.message);
        break;
      }

      default:
        break;
    }
  }, [totalFramesRef, switchingRef, beaconPoolRef, framePoolRef, isVerifyingHandshakeRef]);

  const supervisorRef = useRef<SupervisedWorker<SliceWorkerIncomingMessage, Worker> | null>(null);
  const handleWorkerMessageRef = useRef(handleWorkerMessage);
  useEffect(() => {
    handleWorkerMessageRef.current = handleWorkerMessage;
  }, [handleWorkerMessage]);

  const getSupervisor = useCallback(() => {
    if (supervisorRef.current && !supervisorRef.current.disposed) {
      return supervisorRef.current;
    }
    const supervisor = createSupervisedWorker<SliceWorkerIncomingMessage, Worker>({
      spawn: () => spawnSliceWorker(),
      timeoutMs: 0,
      maxRestarts: MAX_SLICE_WORKER_RESTARTS,
      onMessage: ({ data }) => {
        supervisor.markHealthy();
        handleWorkerMessageRef.current(isSliceWorkerOutgoingMessage(data) ? data : null);
      },
      onFailure: (failure) => {
        workerRef.current = null;
        if (!failure.exhausted) {
          eventsRef.current.onError(formatSliceWorkerFailure(failure));
        }
      },
      onExhausted: (failure) => {
        workerRef.current = null;
        eventsRef.current.onError(formatSliceWorkerFailure(failure));
      },
    });
    supervisorRef.current = supervisor;
    return supervisor;
  }, [workerRef]);

  /** Spawns the worker unless one is alive already. */
  const ensureWorker = useCallback(() => {
    if (!workerRef.current) {
      const supervisor = getSupervisor();
      if (supervisor.exhausted) {
        supervisor.reset();
      }
      workerRef.current = supervisor.ensureWorker();
    }
  }, [workerRef, getSupervisor]);

  /** Posts to the worker, if there is one. */
  const post = useCallback((message: SliceWorkerIncomingMessage) => {
    if (!workerRef.current) return;
    getSupervisor().post(message);
  }, [workerRef, getSupervisor]);

  /** Starts a hold of the key QR: retires any earlier one and asks the worker for the key. */
  const showKeyQr = useCallback(() => {
    const revealId = revealRef.current.next + 1;
    revealRef.current = { next: revealId, current: revealId };
    post({ type: 'KEY_QR', revealId });
  }, [post]);

  /** Ends the hold: retires its reveal before the key QR is cleared, so no late answer brings it back. */
  const hideKeyQr = useCallback(() => {
    revealRef.current = { ...revealRef.current, current: null };
    setKeyFrame(null);
  }, []);

  /** Stops the stream and keeps the worker for the next start. */
  const stop = useCallback(() => post({ type: 'STOP' }), [post]);

  /** Stops the stream and ends the worker. Only a failed scannability gate does this. */
  const terminate = useCallback(() => {
    const worker = workerRef.current;
    workerRef.current = null;
    if (worker) {
      try {
        worker.postMessage({ type: 'STOP' });
      } catch {
        // The worker may already be gone.
      }
    }
    const supervisor = supervisorRef.current;
    if (supervisor && !supervisor.disposed) {
      supervisor.retire(0);
      supervisor.reset();
    }
  }, [workerRef]);

  // Terminate background worker on unmount
  useEffect(() => () => {
    revealRef.current = { ...revealRef.current, current: null };
    workerRef.current = null;
    supervisorRef.current?.dispose();
    supervisorRef.current = null;
  }, [workerRef]);

  return {
    totalFrames, fountainInfo, setFountainInfo, keyFrame, showKeyQr, hideKeyQr, keyCanvasRef,
    frameBufferBytes, ensureWorker, post, stop, terminate,
  };
}
