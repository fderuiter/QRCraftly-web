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
import { getCachedMaze, getMazeCacheKey, type MazeData } from '@/packages/qr-matrix/maze';
import { useMazeData } from '@/components/qr-canvas/useMazeData';

/** Asynchronous maze state for QR Arcade. */
export interface ArcadeMazeState {
  /** Ready maze data for the current target matrix, or `null` when disabled or computing. */
  mazeData: MazeData | null;
  /** Monotonic revision incremented whenever active `mazeData` changes, used to re-trigger scans. */
  mazeRevision: number;
}

/**
 * Computes playable maze data asynchronously for QR Arcade via `useMazeData` (`createMazeWorker`
 * with idle-time `generateMaze` fallback) and serves immediate cache hits from `getCachedMaze`.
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

  const cacheKey = useMemo(
    () => (isMazeEnabled && isEncoderReady ? getMazeCacheKey(qrConfig, matrix.size, qrModules) : null),
    [isMazeEnabled, isEncoderReady, qrConfig, matrix.size, qrModules]
  );

  // Check cache synchronously so toggling back on or arriving from the generator renders immediately.
  const cachedMaze = useMemo(
    () => (cacheKey ? (getCachedMaze(cacheKey) ?? null) : null),
    // Re-check when workerMazeData updates in case it just populated the cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cacheKey, workerMazeData]
  );

  useEffect(() => {
    if (!isEncoderReady || !isMazeEnabled) {
      requestMaze(qrModules);
      return;
    }
    if (cacheKey && getCachedMaze(cacheKey)) {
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

  return { mazeData: resolvedMaze, mazeRevision };
}
