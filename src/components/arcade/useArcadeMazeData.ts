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

import { useEffect, useMemo, useRef, useState } from 'react';
import { arcadeTargetToQrConfig, targetMatrixToQrModules, type TargetMatrix } from '@/packages/arcade';
import { useLatestRef } from '@/packages/arcade/client';
import type { ArcadeTarget } from '@/packages/arcade/handoff';
import { ensureRenderEngines, hasRequiredRenderEngines, type MazeData } from '@/packages/qr-matrix';
import { useMazeData } from '@/components/qr-canvas/useMazeData';

type MazeCacheModule = Pick<typeof import('@/packages/qr-matrix/maze'), 'getCachedMaze' | 'getMazeCacheKey'>;

let cachedMazeHelpers: MazeCacheModule | null = null;

/** Asynchronous maze state for QR Arcade. */
export interface ArcadeMazeState {
  /** Ready maze data for the current target matrix, or `null` when disabled or computing. */
  mazeData: MazeData | null;
  /** Monotonic revision incremented whenever active `mazeData` or style engines change, used to re-trigger scans. */
  mazeRevision: number;
}

/**
 * Computes playable maze data asynchronously for QR Arcade via `useMazeData` (`createMazeWorker`
 * with idle-time `generateMaze` fallback) and serves immediate cache hits from `getCachedMaze`.
 * Maze and optional style engines are dynamically loaded on demand so `/arcade/` never bundles them at startup.
 * @param matrix - Current target QR matrix.
 * @param target - Active arcade target configuration.
 * @param isEncoderReady - Whether the QR encoder has finished loading.
 * @returns The resolved maze data and a revision counter for scan invalidation.
 */
export function useArcadeMazeData(matrix: TargetMatrix, target: ArcadeTarget, isEncoderReady: boolean): ArcadeMazeState {
  const isMazeEnabled = Boolean(target.isMazeEnabled);
  const isMazeBridgesEnabled = target.isMazeBridgesEnabled !== false;

  const qrConfig = useMemo(() => arcadeTargetToQrConfig(target, matrix.payload), [target, matrix.payload]);
  const qrModules = useMemo(() => targetMatrixToQrModules(matrix), [matrix]);
  const configRef = useLatestRef(qrConfig);

  const { mazeData: workerMazeData, requestMaze } = useMazeData(configRef);
  const [mazeHelpersVersion, setMazeHelpersVersion] = useState(0);
  const [engineRevision, setEngineRevision] = useState(0);

  // Load optional style engines (fluid / maze renderer) on demand for the arcade target.
  const targetStyle = qrConfig.style;
  useEffect(() => {
    const engineConfig = { style: targetStyle, isMazeEnabled };
    if (hasRequiredRenderEngines(engineConfig)) return;
    let isCurrent = true;
    ensureRenderEngines(engineConfig)
      .then((loaded) => {
        if (isCurrent && loaded) {
          setEngineRevision((n) => n + 1);
        }
      })
      .catch((err) => {
        if (isCurrent) console.warn('Arcade optional style engine failed to load:', err);
      });
    return () => {
      isCurrent = false;
    };
  }, [targetStyle, isMazeEnabled]);

  useEffect(() => {
    if (!isMazeEnabled || cachedMazeHelpers) return;
    let isCurrent = true;
    import('@/packages/qr-matrix/maze')
      .then((mod) => {
        cachedMazeHelpers = { getCachedMaze: mod.getCachedMaze, getMazeCacheKey: mod.getMazeCacheKey };
        if (isCurrent) {
          setMazeHelpersVersion((v) => v + 1);
        }
      })
      .catch((err) => {
        if (isCurrent) console.warn('Failed to load maze cache helpers:', err);
      });
    return () => {
      isCurrent = false;
    };
  }, [isMazeEnabled]);

  const cacheKey = useMemo(
    () => (isMazeEnabled && isEncoderReady && cachedMazeHelpers ? cachedMazeHelpers.getMazeCacheKey(qrConfig, matrix.size, qrModules) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isMazeEnabled, isEncoderReady, qrConfig, matrix.size, qrModules, mazeHelpersVersion]
  );

  // Check cache synchronously once maze helpers are loaded so toggling back on renders immediately.
  const cachedMaze = useMemo(
    () => (cacheKey && cachedMazeHelpers ? (cachedMazeHelpers.getCachedMaze(cacheKey) ?? null) : null),
    // Re-check when workerMazeData updates in case it just populated the cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cacheKey, workerMazeData, mazeHelpersVersion]
  );

  useEffect(() => {
    if (!isEncoderReady || !isMazeEnabled) {
      requestMaze(qrModules);
      return;
    }
    if (cacheKey && cachedMazeHelpers?.getCachedMaze(cacheKey)) {
      return;
    }
    requestMaze(qrModules);
  }, [isEncoderReady, isMazeEnabled, isMazeBridgesEnabled, cacheKey, qrModules, requestMaze]);

  const resolvedMaze = isEncoderReady && isMazeEnabled ? (cachedMaze ?? workerMazeData) : null;

  const [mazeRevision, setMazeRevision] = useState(0);
  const lastMazeRef = useRef<MazeData | null>(null);
  useEffect(() => {
    if (resolvedMaze !== lastMazeRef.current) {
      lastMazeRef.current = resolvedMaze;
      setMazeRevision((n) => n + 1);
    }
  }, [resolvedMaze]);

  return { mazeData: resolvedMaze, mazeRevision: mazeRevision + engineRevision };
}
