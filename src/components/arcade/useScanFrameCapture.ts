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
  ArcadeTargetLayerCache,
  paintStyledScanFrame,
  SCAN_FRAME_SIZE,
  type TargetMatrix,
} from '@/packages/arcade';
import { useLatestRef } from '@/packages/arcade/client';
import type { ArcadeTarget } from '@/packages/arcade/handoff';
import type { MazeData } from '@/packages/qr-matrix/maze';

/**
 * Lazily creates an {@link ArcadeTargetLayerCache} for a mode and releases its cached canvas on unmount.
 * @returns A stable getter returning the mode's layer cache instance.
 */
export function useArcadeLayerCache(): () => ArcadeTargetLayerCache {
  const layerCacheRef = useRef<ArcadeTargetLayerCache | null>(null);
  const getLayerCache = useCallback(() => {
    if (!layerCacheRef.current) layerCacheRef.current = new ArcadeTargetLayerCache();
    return layerCacheRef.current;
  }, []);
  useEffect(() => () => layerCacheRef.current?.clear(), []);
  return getLayerCache;
}

/**
 * Returns a capture function that paints the current board into a reusable offscreen
 * 256x256 canvas and reads its pixels for the empirical scanners.
 * @param paint - Paints the board (module state only, no effects) into the frame.
 * @returns The capture function; null results mean no 2D canvas is available.
 */
function useScanFrameCapture(paint: (ctx: CanvasRenderingContext2D) => void): () => ImageData | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintRef = useLatestRef(paint);

  return useCallback(() => {
    if (typeof document === 'undefined') return null;
    if (!canvasRef.current) {
      const canvas = document.createElement('canvas');
      canvas.width = SCAN_FRAME_SIZE;
      canvas.height = SCAN_FRAME_SIZE;
      canvasRef.current = canvas;
    }
    const ctx = canvasRef.current.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    paintRef.current(ctx);
    return ctx.getImageData(0, 0, SCAN_FRAME_SIZE, SCAN_FRAME_SIZE);
  }, [paintRef]);
}

/** Options for {@link useStyledScanFrameCapture}. */
interface StyledScanFrameCaptureOptions {
  getLayerCache: () => ArcadeTargetLayerCache;
  matrix: TargetMatrix;
  target: ArcadeTarget;
  mazeData: MazeData | null;
  paintDamage: (ctx: CanvasRenderingContext2D, offset: number, qrPx: number) => void;
}

/**
 * Captures a styled arcade scan frame by reusing the cached pristine layer and overlaying mode-specific damage.
 * @param options - Layer cache getter, target/matrix state, maze data, and damage painter.
 * @returns The capture function for `useEmpiricalScan`.
 */
export function useStyledScanFrameCapture({
  getLayerCache,
  matrix,
  target,
  mazeData,
  paintDamage,
}: StyledScanFrameCaptureOptions): () => ImageData | null {
  return useScanFrameCapture((ctx) => {
    const pristineLayer = getLayerCache().getOrRender(matrix, target, SCAN_FRAME_SIZE, mazeData);
    paintStyledScanFrame(ctx, SCAN_FRAME_SIZE, {
      matrix,
      target,
      mazeData,
      pristineLayer,
      paintDamage,
    });
  });
}
