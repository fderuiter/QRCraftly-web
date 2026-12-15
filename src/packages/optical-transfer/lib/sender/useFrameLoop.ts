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

import { useCallback, useEffect, useState } from 'react';
import type { MultiCodePlan } from '../multicode/plan';
import { transferProgress } from '../progress';
import type { SenderRefs } from './senderRefs';
import type { SenderTileInfo, TransferFrame } from './senderTypes';
import { createSenderTelemetryStore } from './telemetryStore';
import { startTileLoop } from './tileLoop';

/**
 * The sender's display loops and the vsync pacer (#1511): one code per frame (for both Prism and
 * wallet-compatible streams) and the multi-code tiles. The tile loop lives in `startTileLoop`.
 * Per-frame telemetry is held in a ref-backed store throttled to 10 Hz so playback never triggers
 * page-level React re-renders. The 100 ms HEAL/ACK throttle dates from 7b67bcd6 and 0fcfcbf8.
 * @param refs - The sender's shared refs.
 */
export function useFrameLoop(refs: SenderRefs) {
  const {
    canvasRef, workerRef, framePoolRef, passCountRef, renderFrameRef, isTransferringRef, isPausedRef,
    currentPlayIndexRef, fpsRef, totalFramesRef, animationIdRef, lastFrameTimeRef, lastRenderSuccessTimeRef,
    pacerRef, tileShownRef, lastDenseRef, beaconPoolRef, beaconShownRef, refreshBaseRef, lastRefreshRef,
  } = refs;
  const [telemetryController] = useState(() => createSenderTelemetryStore());
  /** The running multi-code stream's layout and pacing, or null. */
  const [tileInfo, setTileInfo] = useState<SenderTileInfo | null>(null);

  /** Paints a frame in the fixed transfer look. */
  const paint = useCallback((frame: TransferFrame) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderFrameRef.current(canvas, frame);
  }, [canvasRef, renderFrameRef]);

  const runAnimationLoop = useCallback(() => {
    const loop = () => {
      if (!isTransferringRef.current || isPausedRef.current) return;

      const now = performance.now();

      if (!framePoolRef.current.hasFrame(currentPlayIndexRef.current)) {
        if (now - lastRenderSuccessTimeRef.current >= 100) {
          lastRenderSuccessTimeRef.current = now;
          if (workerRef.current) {
            const lastRenderedIdx = currentPlayIndexRef.current - 1;
            workerRef.current.postMessage({
              type: 'HEAL',
              payload: { lastAckedIndex: lastRenderedIdx },
            });
            workerRef.current.postMessage({
              type: 'ACK',
              payload: { index: lastRenderedIdx },
            });
          }
        }
      }

      const interval = 1000 / fpsRef.current;
      const elapsed = now - lastFrameTimeRef.current;

      if (elapsed >= interval) {
        lastFrameTimeRef.current = now - (elapsed % interval);

        const playIdx = currentPlayIndexRef.current;
        const pool = framePoolRef.current;

        const frame = pool.getFrame(playIdx);
        if (frame) {
          paint(frame);

          const total = totalFramesRef.current || 1;

          if (workerRef.current) {
            workerRef.current.postMessage({
              type: 'ACK',
              payload: { index: playIdx },
            });
          }

          // Rateless: frames play once in order and their pool slot is recycled.
          pool.delete(playIdx);
          const { percent, loop: currentPass } = transferProgress(playIdx + 1, total);
          if (currentPass !== passCountRef.current) {
            passCountRef.current = currentPass;
          }
          telemetryController.update({ currentFrameIndex: playIdx + 1, progress: percent, currentPass }, now);
          currentPlayIndexRef.current = playIdx + 1;

          lastRenderSuccessTimeRef.current = now;
        }
      }

      animationIdRef.current = requestAnimationFrame(loop);
    };

    animationIdRef.current = requestAnimationFrame(loop);
  }, [paint, telemetryController, isTransferringRef, isPausedRef, framePoolRef, currentPlayIndexRef, lastRenderSuccessTimeRef, workerRef, fpsRef, lastFrameTimeRef, totalFramesRef, passCountRef, animationIdRef]);

  /** Plays a multi-code stream (#1142); see `startTileLoop`. */
  const runTileLoop = useCallback((plan: MultiCodePlan) => {
    startTileLoop(refs, plan, { setTileInfo, reportTelemetry: telemetryController.update });
  }, [refs, telemetryController]);

  /** Cancels the running loop and the pacer. Safe to call when nothing runs. */
  const stopLoop = useCallback(() => {
    if (animationIdRef.current) {
      cancelAnimationFrame(animationIdRef.current);
      animationIdRef.current = null;
    }
    pacerRef.current?.stop();
    pacerRef.current = null;
  }, [animationIdRef, pacerRef]);

  /** Stops the loop and empties the screen's bookkeeping, as a stopped stream needs. */
  const resetPlayback = useCallback(() => {
    stopLoop();
    tileShownRef.current = [];
    lastDenseRef.current = [];
    beaconPoolRef.current.clear();
    beaconShownRef.current = null;
    refreshBaseRef.current = 0;
    lastRefreshRef.current = -1;
    setTileInfo(null);
    framePoolRef.current.clear();
    passCountRef.current = 1;
    currentPlayIndexRef.current = 0;
    telemetryController.reset();
  }, [stopLoop, tileShownRef, lastDenseRef, beaconPoolRef, beaconShownRef, refreshBaseRef, lastRefreshRef, framePoolRef, passCountRef, currentPlayIndexRef, telemetryController]);

  /** Plays whichever loop the running stream needs: the tiles, or one code per frame. */
  const play = useCallback(() => {
    telemetryController.flush();
    if (refs.tilePlanRef.current) runTileLoop(refs.tilePlanRef.current);
    else runAnimationLoop();
  }, [refs, telemetryController, runTileLoop, runAnimationLoop]);

  /** Freezes the stream on its current frame; `play` carries on from the next refresh. */
  const freeze = useCallback(() => {
    stopLoop();
    refreshBaseRef.current = lastRefreshRef.current + 1;
    telemetryController.flush();
  }, [stopLoop, refreshBaseRef, lastRefreshRef, telemetryController]);

  // No frame is requested after unmount.
  useEffect(() => () => {
    if (animationIdRef.current) cancelAnimationFrame(animationIdRef.current);
    pacerRef.current?.stop();
  }, [animationIdRef, pacerRef]);

  const telemetry = telemetryController.store;

  return {
    telemetry,
    get progress() {
      return telemetry.getSnapshot().progress;
    },
    get currentFrameIndex() {
      return telemetry.getSnapshot().currentFrameIndex;
    },
    get currentPass() {
      return telemetry.getSnapshot().currentPass;
    },
    tileInfo,
    setTileInfo,
    runTileLoop,
    play,
    freeze,
    resetPlayback,
  };
}
