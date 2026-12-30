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

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { QRConfig, QRModules } from '@/packages/core/types';
import { createSupervisedWorker, type SupervisedWorker } from '@/packages/core/worker';
import type { MazeData } from '@/packages/qr-matrix/maze';
import { getQrCanvasRuntime } from '@/utils/qrCanvasRuntime';

type MazeModule = typeof import('@/packages/qr-matrix/maze');

let cachedMazeModule: MazeModule | null = null;
let inFlightMazeModule: Promise<MazeModule> | null = null;

function loadMazeModule(): Promise<MazeModule> {
  if (cachedMazeModule) return Promise.resolve(cachedMazeModule);
  if (!inFlightMazeModule) {
    inFlightMazeModule = import('@/packages/qr-matrix/maze')
      .then((mod) => {
        cachedMazeModule = mod;
        return mod;
      })
      .catch((err) => {
        inFlightMazeModule = null;
        throw err;
      });
  }
  return inFlightMazeModule;
}

/** The maze paths for the current matrix, and how to ask for new ones. */
export interface MazeDataState {
  /** The latest maze, or null without one; a change means the preview should repaint. */
  mazeData: MazeData | null;
  /** The same maze, readable from paint callbacks and the animation loop without re-subscribing. */
  mazeDataRef: RefObject<MazeData | null>;
  /** Computes the maze for a new matrix (or clears it when the maze is off). Stable across renders. */
  requestMaze: (modules: QRModules) => void;
}

/** Worker crashes in a row before the maze is computed on the main thread instead (#1709). */
export const MAX_MAZE_WORKER_RESTARTS = 2;

/** Maximum time the maze worker may stay silent before it is restarted or bypassed. */
export const MAZE_WATCHDOG_MS = 5000;

/** The newest maze calculation, kept so a crashed worker's replacement can redo it. */
interface MazeRequest {
  sequenceId: number;
  modules: QRModules;
  config: QRConfig;
  size: number;
  matrix: Uint8Array;
  cacheKey: string;
}

/**
 * Computes maze paths for the preview off the main thread, in the maze worker, falling back to
 * idle-time work on the main thread without one. Only the reply to the latest request is kept.
 *
 * The hook owns its calculation revision (#1709). Maze engine code and the background worker are
 * lazily initialized on the first request where `config.isMazeEnabled` is true, keeping them out
 * of initial page payloads and idle sessions. A worker crash, deserialization failure, or
 * watchdog timeout replays the newest request on a replacement worker, up to
 * {@link MAX_MAZE_WORKER_RESTARTS} failures in a row; after that the maze is computed on the main
 * thread. Turning the maze off and unmounting retire the revision, so a late answer or queued
 * main-thread run never fills the maze, and unmounting starts no new worker.
 * @param configRef - The current config; read when a maze is requested, so `requestMaze` stays stable.
 */
export function useMazeData(configRef: RefObject<QRConfig>): MazeDataState {
  const supervisorRef = useRef<SupervisedWorker | null>(null);
  const mazeModRef = useRef<MazeModule | null>(cachedMazeModule);
  const sequenceIdRef = useRef(0);
  const isFallbackRef = useRef(false);
  const pendingRef = useRef<MazeRequest | null>(null);
  const disposedRef = useRef(false);
  const idleRef = useRef<{ cancel: () => void } | null>(null);
  const [mazeData, setMazeData] = useState<MazeData | null>(null);
  const mazeDataRef = useRef<MazeData | null>(null);

  useLayoutEffect(() => {
    mazeDataRef.current = mazeData;
  }, [mazeData]);

  /** Runs a calculation on the main thread when the browser is idle, unless a newer one replaces it. */
  const runOnMainThread = useCallback((request: MazeRequest, mazeMod: MazeModule) => {
    idleRef.current?.cancel();
    const runner = () => {
      idleRef.current = null;
      if (disposedRef.current || request.sequenceId !== sequenceIdRef.current) return;
      pendingRef.current = null;
      try {
        setMazeData(mazeMod.generateMaze(request.modules, request.config, request.size));
      } catch (e) {
        console.warn("Main thread fallback maze generation failed:", e);
      }
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const handle = window.requestIdleCallback(runner);
      idleRef.current = { cancel: () => window.cancelIdleCallback?.(handle) };
    } else {
      const handle = setTimeout(runner, 0);
      idleRef.current = { cancel: () => clearTimeout(handle) };
    }
  }, []);

  const dispatchRef = useRef<(request: MazeRequest, mazeMod: MazeModule) => void>(() => undefined);

  const ensureSupervisor = useCallback((mazeMod: MazeModule): SupervisedWorker | null => {
    if (disposedRef.current || isFallbackRef.current) return null;
    if (supervisorRef.current) return supervisorRef.current;

    const supervisor = createSupervisedWorker({
      spawn: () => {
        if (isFallbackRef.current || disposedRef.current) return null;
        try {
          const createMazeWorker = getQrCanvasRuntime().createMazeWorker ?? mazeMod.createMazeWorker;
          const worker = createMazeWorker();
          if (!worker) {
            isFallbackRef.current = true;
            return null;
          }
          return worker;
        } catch (err) {
          console.warn("Failed to initialize background maze worker, falling back:", err);
          isFallbackRef.current = true;
          return null;
        }
      },
      timeoutMs: MAZE_WATCHDOG_MS,
      maxRestarts: MAX_MAZE_WORKER_RESTARTS,
      onMessage: ({ data }) => {
        if (disposedRef.current) return;
        // Strictly validate message format at runtime
        mazeMod.assertMazeWorkerResponse(data);

        const { status, sequenceId, mazeData: result, error } = data;
        const request = pendingRef.current;
        if (disposedRef.current || sequenceId !== sequenceIdRef.current || !request || request.sequenceId !== sequenceId) {
          return;
        }
        pendingRef.current = null;
        supervisor.markHealthy(sequenceId);

        if (status === 'success' && result) {
          setMazeData(result);
          mazeMod.storeMaze(request.cacheKey, result);
        } else {
          console.warn("Background maze calculation failed:", error);
        }
      },
      onFailure: (failure) => {
        if (disposedRef.current) return;
        if (failure.reason instanceof Event) {
          failure.reason.preventDefault?.();
        }
        if (failure.exhausted) {
          console.warn("Maze background worker keeps failing, computing the maze on the main thread.");
          isFallbackRef.current = true;
        } else {
          console.error("Maze background worker error, restarting:", failure.reason);
          supervisor.ensureWorker();
        }
        // Redo the calculation the failure interrupted, on the replacement or the main thread.
        const request = pendingRef.current;
        const activeMazeMod = mazeModRef.current ?? mazeMod;
        if (request && request.sequenceId === sequenceIdRef.current) {
          dispatchRef.current(request, activeMazeMod);
        }
      },
    });

    supervisorRef.current = supervisor;
    supervisor.ensureWorker();
    return supervisor;
  }, []);

  const dispatch = useCallback((request: MazeRequest, mazeMod: MazeModule) => {
    const supervisor = ensureSupervisor(mazeMod);
    if (!supervisor || isFallbackRef.current || supervisor.exhausted) {
      runOnMainThread(request, mazeMod);
      return;
    }
    const requestPayload = { size: request.size, matrix: request.matrix, config: request.config, sequenceId: request.sequenceId };

    // Strict validation before posting
    if (!mazeMod.isMazeWorkerRequest(requestPayload)) {
      throw new Error('Invalid MazeWorkerRequest payload built on main thread');
    }

    const posted = supervisor.post(requestPayload, undefined, { sequence: request.sequenceId });
    if (posted === null && (isFallbackRef.current || supervisor.exhausted)) {
      runOnMainThread(request, mazeMod);
    }
  }, [ensureSupervisor, runOnMainThread]);

  useLayoutEffect(() => {
    dispatchRef.current = dispatch;
  }, [dispatch]);

  useLayoutEffect(() => {
    disposedRef.current = false;
    isFallbackRef.current = false;

    return () => {
      // Unmount retires the revision: no late answer applies and no replacement worker starts.
      disposedRef.current = true;
      sequenceIdRef.current += 1;
      pendingRef.current = null;
      idleRef.current?.cancel();
      idleRef.current = null;
      supervisorRef.current?.dispose();
      supervisorRef.current = null;
    };
  }, []);

  const requestMaze = useCallback((modules: QRModules) => {
    const config = configRef.current;
    // Every request, turning the maze off included, retires the calculation before it.
    sequenceIdRef.current += 1;
    const currentSeqId = sequenceIdRef.current;
    if (!config.isMazeEnabled) {
      pendingRef.current = null;
      supervisorRef.current?.clearWatchdog();
      idleRef.current?.cancel();
      idleRef.current = null;
      setMazeData(null);
      return;
    }

    const size = modules.size;
    const matrix = new Uint8Array(size * size);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        matrix[r * size + c] = modules.get(r, c) ? 1 : 0;
      }
    }

    const startWithModule = (mazeMod: MazeModule) => {
      mazeModRef.current = mazeMod;
      if (disposedRef.current || currentSeqId !== sequenceIdRef.current) return;
      const request: MazeRequest = {
        sequenceId: currentSeqId,
        modules,
        config,
        size,
        matrix,
        cacheKey: mazeMod.getMazeCacheKey(config, size, modules),
      };
      pendingRef.current = request;
      dispatch(request, mazeMod);
    };

    if (cachedMazeModule) {
      startWithModule(cachedMazeModule);
      return;
    }

    loadMazeModule().then(startWithModule, (err) => {
      if (!disposedRef.current && currentSeqId === sequenceIdRef.current) {
        console.warn("Failed to load maze engine:", err);
      }
    });
  }, [configRef, dispatch]);

  return { mazeData, mazeDataRef, requestMaze };
}
