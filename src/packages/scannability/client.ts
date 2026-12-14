/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { QRConfig } from '@/packages/core/types';
import type {
  ScannabilityAssessment,
  ScannabilityCheckRequest,
  ScannabilityEvaluator,
} from './lib/evaluator';
import { INITIAL_IDLE_ASSESSMENT } from './policy';

export type { ScannabilityAssessment } from './lib/evaluator';
export type { ScannabilityStatus, ExportRisk, ExportRiskPolicyInput } from './lib/exportRiskPolicy';
export type { HealthScore } from './lib/scoring';

/**
 * App capabilities injected into the hook. The package never reads app stores or contexts itself.
 */
export interface UseScannabilityOptions {
  /** Called with an error classification whenever a check fails (e.g. to emit a telemetry signal). */
  onFail?: (errorType: string) => void;
  /** Fallback QR module count used when a check does not pass one. */
  getModuleCount?: () => number | undefined;
  /**
   * When true, defers loading the evaluator and worker module until `defer` becomes false or
   * `checkScannability` is invoked.
   */
  defer?: boolean;
}

export interface UseScannabilityReturn extends ScannabilityAssessment {
  /**
   * Asks for a fresh Scannability Health assessment of the given pixels, bitmap, or (when neither
   * is given) the preview canvas.
   */
  checkScannability: (
    overrideImageData?: ImageData,
    overrideImageBitmap?: ImageBitmap,
    overrideModuleCount?: number
  ) => void;
}

type EvaluatorModule = typeof import('./lib/evaluator');

let cachedEvaluatorModule: EvaluatorModule | null = null;
let evaluatorModulePromise: Promise<EvaluatorModule> | null = null;

function loadEvaluatorModule(): Promise<EvaluatorModule> {
  if (cachedEvaluatorModule) return Promise.resolve(cachedEvaluatorModule);
  if (!evaluatorModulePromise) {
    evaluatorModulePromise = import('./lib/evaluator').then((mod) => {
      cachedEvaluatorModule = mod;
      return mod;
    });
  }
  return evaluatorModulePromise;
}

function closePendingBitmap(request: ScannabilityCheckRequest | null): void {
  const bitmap = request?.imageBitmap;
  if (bitmap && typeof bitmap.close === 'function') {
    try {
      bitmap.close();
    } catch {
      // Ignore already-closed or detached handles.
    }
  }
}

/**
 * Thin React adapter over the Scannability Health Evaluator: lazily loads the evaluator module
 * on first active use, keeps its configuration in sync, mirrors its assessment into state and
 * destroys it on unmount. The Scannability Worker, watchdog and main-thread fallback stay private
 * to the evaluator.
 *
 * @param canvasRef - Ref to the preview canvas element.
 * @param config - Current QR code configuration profile.
 * @param options - Injected app capabilities (failure reporting, module count, defer flag).
 * @returns The current assessment plus the `checkScannability` trigger.
 */
export function useScannability(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  config: QRConfig,
  options: UseScannabilityOptions = {}
): UseScannabilityReturn {
  const { defer = false } = options;
  const [assessment, setAssessment] = useState<ScannabilityAssessment>(() => INITIAL_IDLE_ASSESSMENT);

  const latest = useRef({ canvasRef, options, config });
  useEffect(() => {
    latest.current = { canvasRef, options, config };
  });

  const evaluatorRef = useRef<ScannabilityEvaluator | null>(null);
  const loadingRef = useRef(false);
  const unmountedRef = useRef(false);
  const pendingCheckRef = useRef<ScannabilityCheckRequest | null>(null);

  const initEvaluator = useCallback((mod: EvaluatorModule): ScannabilityEvaluator => {
    if (evaluatorRef.current) return evaluatorRef.current;
    const evaluator = mod.createScannabilityEvaluator({
      config: latest.current.config,
      getCanvas: () => latest.current.canvasRef.current,
      getModuleCount: () => latest.current.options.getModuleCount?.(),
      onFail: (errorType) => latest.current.options.onFail?.(errorType),
    });
    evaluator.subscribe(setAssessment);
    evaluatorRef.current = evaluator;
    setAssessment(evaluator.getAssessment());
    return evaluator;
  }, []);

  const ensureEvaluator = useCallback(
    (pendingRequest?: ScannabilityCheckRequest): void => {
      if (unmountedRef.current) {
        if (pendingRequest) closePendingBitmap(pendingRequest);
        return;
      }
      if (evaluatorRef.current) {
        if (pendingRequest) void evaluatorRef.current.check(pendingRequest);
        return;
      }
      if (cachedEvaluatorModule) {
        const evaluator = initEvaluator(cachedEvaluatorModule);
        if (pendingRequest) void evaluator.check(pendingRequest);
        return;
      }
      if (pendingRequest) {
        closePendingBitmap(pendingCheckRef.current);
        pendingCheckRef.current = pendingRequest;
      }
      if (loadingRef.current) return;
      loadingRef.current = true;
      void loadEvaluatorModule().then((mod) => {
        loadingRef.current = false;
        if (unmountedRef.current) {
          closePendingBitmap(pendingCheckRef.current);
          pendingCheckRef.current = null;
          return;
        }
        const evaluator = initEvaluator(mod);
        const queued = pendingCheckRef.current;
        pendingCheckRef.current = null;
        if (queued) void evaluator.check(queued);
      });
    },
    [initEvaluator]
  );

  useEffect(() => {
    latest.current.config = config;
    if (evaluatorRef.current) {
      evaluatorRef.current.setConfig(config);
      return;
    }
    if (!defer) {
      ensureEvaluator();
    }
  }, [config, defer, ensureEvaluator]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      closePendingBitmap(pendingCheckRef.current);
      pendingCheckRef.current = null;
      evaluatorRef.current?.destroy();
      evaluatorRef.current = null;
    };
  }, []);

  const checkScannability = useCallback(
    (overrideImageData?: ImageData, overrideImageBitmap?: ImageBitmap, overrideModuleCount?: number) => {
      ensureEvaluator({
        imageData: overrideImageData,
        imageBitmap: overrideImageBitmap,
        moduleCount: overrideModuleCount,
      });
    },
    [ensureEvaluator]
  );

  return useMemo(() => ({ ...assessment, checkScannability }), [assessment, checkScannability]);
}
