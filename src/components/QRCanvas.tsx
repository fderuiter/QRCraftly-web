/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

import React, { useEffect, useLayoutEffect, useRef, useCallback, useState, useMemo } from 'react';
import { type QRConfig, SocialFormat, TemplateStyle, type QRModules } from '@/packages/core/types';
import { createSupervisedWorker, type SupervisedWorker } from '@/packages/core/worker';
import { useImage } from '../hooks/useImage';
import { describeViolation, getQrTypeLabel } from '@/packages/qr-payload/core';
import { validateConfigWithRegistry, loadGeneratorContract } from '@/packages/qr-payload/contracts';
import { Alert } from './ui/Alert';
import { useOptionalQRStoreSelector } from '../context/QRContext';
import { buildMatrix, drawQR, ensureRenderEngines, hasRequiredRenderEngines, QrEncodeError, type QrEncoder } from '@/packages/qr-matrix';
import { getQrCanvasRuntime } from '../utils/qrCanvasRuntime';
import { tooLongMessage, type PreviewFailure } from '../utils/previewFailure';
import { calculateCanvasDimensions } from './qr-canvas/canvasDimensions';
import { crossfadeFrom } from './qr-canvas/crossfade';
import { scheduleVirtualRender, type RenderedInfo, type ScheduledRender } from './qr-canvas/virtualRender';
import { hasPaintConfigChanged } from './qr-canvas/paintDependencies';
import { getTemplateRenderer, loadTemplateRenderer } from './qr-canvas/templateLoader';
import { useMazeData } from './qr-canvas/useMazeData';
import { useQrAnimation } from './qr-canvas/useQrAnimation';

/**
 * Props for the QRCanvas component.
 */
interface QRCanvasProps {
  /** The configuration object determining the QR code's appearance and data. */
  config: QRConfig;
  /** The resolution size of the canvas in pixels. Defaults to 1024. */
  size?: number;
  /** Optional CSS class names to apply to the canvas element. */
  className?: string;
  /** Optional callback fired when rendering is complete. */
  onRendered?: (info: RenderedInfo) => void;
  /** Optional callback fired when the preview cannot draw a code, with the reason (#1251). */
  onRenderFailed?: (reason: PreviewFailure) => void;
  /** Sequence of string values representing animated QR frames. If omitted, falls back to config.animationValues. */
  animationValues?: string[];
  /** Flag specifying if the visual animation loop is currently active. If omitted, falls back to config.isAnimating. */
  isAnimating?: boolean;
  /** Playback rate in frames per second. If omitted, falls back to config.animationFps. */
  animationFps?: number;
  /** Whether to capture an off-screen scan copy for scannability evaluation. Defaults to true. */
  captureScanCopy?: boolean;
  /** Optional ref forwarded to the underlying canvas element. */
  ref?: React.Ref<HTMLCanvasElement>;
}

/**
 * A component that renders a QR code to a canvas element.
 * It supports customization of colors, styles (squares, dots, rounded, etc.),
 * and embedded logos with various padding options.
 * @param props - The component props.
 * @param props.config - The configuration object.
 * @param props.size - The canvas resolution size (default: 1024).
 * @param props.className - Optional CSS classes.
 * @param props.onRendered - Callback when render finishes.
 * @returns The QRCanvas component.
 */
// Stable fallback so the precompute effect does not re-run on every render when there are no values.
const NO_ANIMATION_VALUES: string[] = [];

/** Maximum time the matrix worker may stay silent before falling back to the main thread. */
const MATRIX_WATCHDOG_MS = 5000;

interface MatrixWorkerReply {
  status?: string;
  sequenceId?: number;
  size?: number;
  matrix?: Uint8Array;
  kind?: string;
}

function isMatrixWorkerReply(value: unknown): value is MatrixWorkerReply {
  return typeof value === 'object' && value !== null;
}

function QRCanvas({
  config,
  size = 1024,
  className,
  onRendered,
  onRenderFailed,
  animationValues,
  isAnimating,
  animationFps,
  captureScanCopy = true,
  ref,
}: QRCanvasProps) {
  const activeIsAnimating = isAnimating !== undefined ? isAnimating : (config.isAnimating || false);
  const activeAnimationValues = animationValues !== undefined ? animationValues : (config.animationValues || NO_ANIMATION_VALUES);
  const activeAnimationFps = animationFps !== undefined ? animationFps : (config.animationFps || 30);

  const localCanvasRef = useRef<HTMLCanvasElement>(null);
  
  // Use either the forwarded ref or the local one
  const handleRef = (node: HTMLCanvasElement | null) => {
    localCanvasRef.current = node;
    if (typeof ref === 'function') {
      ref(node);
    } else if (ref) {
      ref.current = node;
    }
  };

  // The QR store is the single owner of the scannability fallback flag.
  const fallbackActive = useOptionalQRStoreSelector(state => state.isScannabilityFallbackActive) ?? false;

  // Only a maze has bridges to drop, so the config keeps its identity otherwise: the flag flips
  // around every edit and would repaint the old matrix for nothing.
  const activeConfig = useMemo(() => {
    if (fallbackActive && config.isMazeEnabled) {
      return { ...config, isMazeBridgesEnabled: false };
    }
    return config;
  }, [config, fallbackActive]);

  // Pre-load images to avoid async rendering and flickering
  const logoImg = useImage(activeConfig.logoUrl);
  const borderLogoImg = useImage(activeConfig.isBorderEnabled ? activeConfig.borderLogoUrl : null);

  // Decode the Mosaic QR image once; the renderer reads it from the in-memory cache.
  const [mosaicSourceVersion, setMosaicSourceVersion] = useState(0);
  useEffect(() => {
    const url = activeConfig.mosaicImageUrl;
    if (!url) return;
    let isCurrent = true;
    Promise.all([
      import('@/packages/qr-matrix/mosaic').then(({ loadMosaicSource }) => loadMosaicSource(url)),
      ensureRenderEngines({ mosaicImageUrl: url }),
    ])
      .then(([source]) => {
        if (isCurrent && source) setMosaicSourceVersion((v) => v + 1);
      })
      .catch((err) => {
        if (isCurrent) console.warn('Mosaic engine failed to load:', err);
      });
    return () => {
      isCurrent = false;
    };
  }, [activeConfig.mosaicImageUrl]);

  // Load optional style engines and template renderer on demand, repainting once ready
  // and discarding stale loads if config changes before the dynamic import resolves.
  const [engineVersion, setEngineVersion] = useState(0);
  const {
    style: activeStyle,
    isBorderEnabled: activeIsBorderEnabled,
    borderSize: activeBorderSize,
    frameStyle: activeFrameStyle,
    isMazeEnabled: activeIsMazeEnabled,
    mosaicImageUrl: activeMosaicImageUrl,
    templateStyle: activeTemplateStyle,
    socialFormat: activeSocialFormat,
  } = activeConfig;
  const needsTemplate =
    activeTemplateStyle !== TemplateStyle.NONE ||
    activeSocialFormat !== SocialFormat.SQUARE_1_1;
  useEffect(() => {
    const engineConfig = {
      style: activeStyle,
      isBorderEnabled: activeIsBorderEnabled,
      borderSize: activeBorderSize,
      frameStyle: activeFrameStyle,
      isMazeEnabled: activeIsMazeEnabled,
      mosaicImageUrl: activeMosaicImageUrl,
    };
    const missingEngines = !hasRequiredRenderEngines(engineConfig);
    const missingTemplate = needsTemplate && !getTemplateRenderer();
    if (!missingEngines && !missingTemplate) return;

    let isCurrent = true;
    const tasks: Promise<unknown>[] = [];
    if (missingEngines) {
      tasks.push(ensureRenderEngines(engineConfig));
    }
    if (missingTemplate) {
      tasks.push(loadTemplateRenderer());
    }
    Promise.all(tasks)
      .then(() => {
        if (isCurrent) {
          setEngineVersion((v) => v + 1);
        }
      })
      .catch((err) => {
        if (isCurrent) {
          console.warn('Optional QR style engine failed to load:', err);
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [
    activeStyle,
    activeIsBorderEnabled,
    activeBorderSize,
    activeFrameStyle,
    activeIsMazeEnabled,
    activeMosaicImageUrl,
    needsTemplate,
  ]);

  // The latest config and images, read by stable paint callbacks without rebuilding them.
  const configRef = useRef(activeConfig);
  const logoImgRef = useRef(logoImg);
  const borderLogoImgRef = useRef(borderLogoImg);

  const onRenderedRef = useRef(onRendered);
  const onRenderFailedRef = useRef(onRenderFailed);
  // Set when the content does not fit the chosen error-correction level, so the preview can say so.
  const [isTooLong, setIsTooLong] = useState(false);
  // Bumped when a dynamically loaded payload contract finishes loading so violations re-render.
  const [, setContractVersion] = useState(0);
  const sizeRef = useRef(size);
  const captureScanCopyRef = useRef(captureScanCopy);
  const virtualRenderTimerRef = useRef<ScheduledRender | null>(null);

  /**
   * Drops the scan copy of the design shown until now, even mid-capture, so a newer design's
   * failure or verdict cannot be replaced by the older design's pixels (#1708).
   */
  const cancelVirtualRender = useCallback(() => {
    virtualRenderTimerRef.current?.cancel();
    virtualRenderTimerRef.current = null;
  }, []);

  useEffect(() => cancelVirtualRender, [cancelVirtualRender]);

  // The refs, the matrix worker and the paint effects below are layout effects so a change is
  // drawn before the browser paints, not one frame later; the refs update first.
  useLayoutEffect(() => {
    configRef.current = activeConfig;
    logoImgRef.current = logoImg;
    borderLogoImgRef.current = borderLogoImg;
    onRenderedRef.current = onRendered;
    onRenderFailedRef.current = onRenderFailed;
    sizeRef.current = size;
    captureScanCopyRef.current = captureScanCopy;
  });

  // Web Worker setup and configuration calculation
  const workerSupervisorRef = useRef<SupervisedWorker | null>(null);
  const sequenceIdRef = useRef<number>(0);
  const lastModulesRef = useRef<QRModules | null>(null);
  const isWorkerFallbackRef = useRef<boolean>(false);

  const { mazeData: computedMazeData, mazeDataRef: computedMazeDataRef, requestMaze: requestMazeCalculation } = useMazeData(configRef);

  useQrAnimation({
    canvasRef: localCanvasRef,
    isAnimating: activeIsAnimating,
    values: activeAnimationValues,
    fps: activeAnimationFps,
    size,
    type: config.type,
    errorCorrectionLevel: config.errorCorrectionLevel,
    configRef,
    logoImgRef,
    borderLogoImgRef,
    mazeDataRef: computedMazeDataRef,
    onRendered,
  });

  const clearCanvasAndResize = useCallback(() => {
    // No code is shown, so no older one may still report a scan.
    cancelVirtualRender();
    const canvas = localCanvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dims = calculateCanvasDimensions(configRef.current, sizeRef.current);
    canvas.width = dims.pixelWidth;
    canvas.height = dims.pixelHeight;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, [cancelVirtualRender]);

  const repaintCanvasOnly = useCallback((modules: QRModules) => {
    const canvas = localCanvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Fade the previous frame out over the new one; the new frame is drawn at once below.
    const settleCrossfade = crossfadeFrom(canvas);

    const currentConfig = configRef.current;
    const currentLogoImg = logoImgRef.current;
    const currentBorderLogoImg = borderLogoImgRef.current;
    const currentOnRendered = onRenderedRef.current;
    const currentSize = sizeRef.current;

    const dims = calculateCanvasDimensions(currentConfig, currentSize);

    canvas.width = dims.pixelWidth;
    canvas.height = dims.pixelHeight;

    if (dims.useTemplate) {
      const templateRenderer = getTemplateRenderer();
      if (templateRenderer) {
        ctx.save();
        ctx.scale(dims.pixelRatio, dims.pixelRatio);

        templateRenderer.drawWithTemplate(ctx, modules, currentConfig, { logoImg: currentLogoImg, borderLogoImg: currentBorderLogoImg, width: dims.displayWidth, height: dims.displayHeight, moduleCount: modules.size, mazeData: computedMazeDataRef.current });

        ctx.restore();
      }
    } else {
      drawQR(ctx, modules, currentConfig, currentLogoImg, currentBorderLogoImg, currentSize, computedMazeDataRef.current);
    }
    settleCrossfade();

    cancelVirtualRender();
    if (currentOnRendered) {
      if (captureScanCopyRef.current) {
        virtualRenderTimerRef.current = scheduleVirtualRender({
          modules,
          config: currentConfig,
          logoImg: currentLogoImg,
          borderLogoImg: currentBorderLogoImg,
          mazeData: computedMazeDataRef.current,
          onRendered: currentOnRendered,
          sourceCanvas: dims.useTemplate ? null : canvas,
        });
      } else {
        currentOnRendered({ moduleCount: modules.size });
      }
    }
  }, [computedMazeDataRef, cancelVirtualRender]);

  const paintMatrix = useCallback((modules: QRModules) => {
    requestMazeCalculation(modules);
    repaintCanvasOnly(modules);
  }, [requestMazeCalculation, repaintCanvasOnly]);

  const requestMatrixCalculation = useCallback(() => {
    const currentConfig = configRef.current;
    // Every request, the empty one included, supersedes answers still on their way for older values,
    // and the older value's scan copy with them.
    sequenceIdRef.current += 1;
    cancelVirtualRender();
    const currentSeqId = sequenceIdRef.current;
    if (!currentConfig.value) {
      lastModulesRef.current = null;
      clearCanvasAndResize();
      return;
    }

    /** Clears the preview and reports why, so it never shows an older code than the config (#1586). */
    const fail = (reason: PreviewFailure) => {
      lastModulesRef.current = null;
      clearCanvasAndResize();
      setIsTooLong(reason === 'too-long');
      onRenderFailedRef.current?.(reason);
    };

    const { violations, pendingType } = validateConfigWithRegistry(currentConfig);
    if (violations.length > 0) {
      fail('blocked');
      return;
    }

    const runEncode = () => {
      const supervisor = workerSupervisorRef.current;
      if (supervisor && !isWorkerFallbackRef.current && !supervisor.exhausted) {
        const posted = supervisor.post(
          {
            config: currentConfig,
            sequenceId: currentSeqId,
          },
          undefined,
          { sequence: currentSeqId }
        );
        if (posted !== null) return;
      }
      // Main-thread fallback when no matrix worker is available (blocked, unsupported, or failed)
      const encodeOnMainThread = (QRCode: QrEncoder) => {
        if (currentSeqId !== sequenceIdRef.current) return;
        try {
          const modules = buildMatrix(currentConfig, QRCode);
          lastModulesRef.current = modules;
          setIsTooLong(false);
          paintMatrix(modules);
        } catch (e) {
          console.warn("QR generation failed:", e instanceof Error ? e.name : typeof e);
          fail(e instanceof QrEncodeError && e.kind === 'too-long' ? 'too-long' : 'failed');
        }
      };

      const encoder = getQrCanvasRuntime().loadEncoder();
      if (encoder instanceof Promise) {
        encoder.then(encodeOnMainThread, (e: unknown) => {
          // A failure for an older request must not clear a newer request's result.
          if (currentSeqId !== sequenceIdRef.current) return;
          console.warn("QR encoder failed to load:", e instanceof Error ? e.name : typeof e);
          fail('failed');
        });
      } else {
        encodeOnMainThread(encoder);
      }
    };

    if (pendingType !== null) {
      // Never render or encode an unregistered type before its contract finishes loading
      // and returns zero violations.
      lastModulesRef.current = null;
      clearCanvasAndResize();
      loadGeneratorContract(pendingType).then(
        () => {
          if (currentSeqId !== sequenceIdRef.current) return;
          const rechecked = validateConfigWithRegistry(currentConfig);
          setContractVersion((v) => v + 1);
          if (rechecked.violations.length > 0) {
            fail('blocked');
            return;
          }
          runEncode();
        },
        (e: unknown) => {
          if (currentSeqId !== sequenceIdRef.current) return;
          console.warn("QR payload validator failed to load:", e instanceof Error ? e.name : typeof e);
          fail('failed');
        },
      );
      return;
    }

    runEncode();
  }, [paintMatrix, clearCanvasAndResize, cancelVirtualRender]);

  // Web Worker lifecycle management
  useLayoutEffect(() => {
    isWorkerFallbackRef.current = false;
    const supervisor = createSupervisedWorker({
      spawn: () => {
        try {
          const worker = getQrCanvasRuntime().createMatrixWorker();
          if (!worker) {
            isWorkerFallbackRef.current = true;
            return null;
          }
          return worker;
        } catch (err) {
          console.warn("Failed to initialize background worker, falling back:", err);
          isWorkerFallbackRef.current = true;
          return null;
        }
      },
      timeoutMs: MATRIX_WATCHDOG_MS,
      maxRestarts: 0,
      onMessage: ({ data }) => {
        if (!isMatrixWorkerReply(data)) return;
        const { status, sequenceId, size, matrix, kind } = data;
        if (sequenceId !== sequenceIdRef.current) {
          return;
        }
        supervisor.markHealthy(sequenceId);

        if (status === 'success' && size && matrix) {
          const modules: QRModules = {
            size,
            get(r, c) {
              return matrix[r * size + c] === 1;
            }
          };
          lastModulesRef.current = modules;
          setIsTooLong(false);
          paintMatrix(modules);
        } else {
          lastModulesRef.current = null;
          clearCanvasAndResize();
          const reason: PreviewFailure = status === 'validationFailed' ? 'blocked' : kind === 'too-long' ? 'too-long' : 'failed';
          setIsTooLong(reason === 'too-long');
          onRenderFailedRef.current?.(reason);
        }
      },
      onFailure: (failure) => {
        // The worker script failed to load, crashed, sent an unreadable reply, or timed out
        // (for example a page from an older build asking for a worker file the server no longer
        // has, #1259): encode on the main thread from now on and redo the pending request there.
        console.warn("Matrix background worker failed, encoding on the main thread:", failure.reason);
        if (failure.reason instanceof Event) {
          failure.reason.preventDefault?.();
        }
        isWorkerFallbackRef.current = true;
        if (failure.kind !== 'post-error') {
          requestMatrixCalculation();
        }
      },
    });

    workerSupervisorRef.current = supervisor;
    supervisor.ensureWorker();

    return () => {
      supervisor.dispose();
      if (workerSupervisorRef.current === supervisor) {
        workerSupervisorRef.current = null;
      }
    };
  }, [paintMatrix, clearCanvasAndResize, requestMatrixCalculation]);

  // Cancel any in-flight virtual capture when captureScanCopy turns off, and schedule one
  // promptly when it turns on (if config.value also changed, requestMatrixCalculation below
  // supersedes and cancels this capture before it runs).
  const prevCaptureScanCopyRef = useRef(captureScanCopy);
  useLayoutEffect(() => {
    const prev = prevCaptureScanCopyRef.current;
    prevCaptureScanCopyRef.current = captureScanCopy;
    if (prev === captureScanCopy) return;

    if (!captureScanCopy) {
      cancelVirtualRender();
      return;
    }

    if (!activeIsAnimating && lastModulesRef.current && onRenderedRef.current) {
      cancelVirtualRender();
      const dims = calculateCanvasDimensions(configRef.current, sizeRef.current);
      virtualRenderTimerRef.current = scheduleVirtualRender({
        modules: lastModulesRef.current,
        config: configRef.current,
        logoImg: logoImgRef.current,
        borderLogoImg: borderLogoImgRef.current,
        mazeData: computedMazeDataRef.current,
        onRendered: onRenderedRef.current,
        sourceCanvas: dims.useTemplate ? null : localCanvasRef.current,
      });
    }
  }, [captureScanCopy, activeIsAnimating, cancelVirtualRender, computedMazeDataRef]);

  // Monitor type, value, and error correction level to request calculations
  useLayoutEffect(() => {
    if (activeIsAnimating) return;
    requestMatrixCalculation();
  }, [config.type, config.value, config.errorCorrectionLevel, activeIsAnimating, requestMatrixCalculation]);

  // Repaint canvas when computed background maze data updates without triggering a new calculation
  useLayoutEffect(() => {
    if (activeIsAnimating) return;
    if (computedMazeData && lastModulesRef.current) {
      repaintCanvasOnly(lastModulesRef.current);
    }
  }, [computedMazeData, activeIsAnimating, repaintCanvasOnly]);

  const prevPaintInputsRef = useRef<{
    config: QRConfig;
    mosaicSourceVersion: number;
    engineVersion: number;
    logoImg: HTMLImageElement | null;
    borderLogoImg: HTMLImageElement | null;
    size: number;
    paintMatrix: (modules: QRModules) => void;
  } | null>(null);

  // Monitor structural and aesthetic changes to repaint immediately. Every design field the renderer
  // reads is checked via hasPaintConfigChanged so newly added QRConfig fields cannot be omitted.
  useLayoutEffect(() => {
    const prev = prevPaintInputsRef.current;
    prevPaintInputsRef.current = {
      config: activeConfig,
      mosaicSourceVersion,
      engineVersion,
      logoImg,
      borderLogoImg,
      size,
      paintMatrix,
    };

    if (!prev || activeIsAnimating || !lastModulesRef.current) return;

    const didPaintInputsChange =
      hasPaintConfigChanged(prev.config, activeConfig) ||
      prev.mosaicSourceVersion !== mosaicSourceVersion ||
      prev.logoImg !== logoImg ||
      prev.borderLogoImg !== borderLogoImg ||
      prev.size !== size ||
      prev.paintMatrix !== paintMatrix;

    if (didPaintInputsChange) {
      paintMatrix(lastModulesRef.current);
    } else if (prev.engineVersion !== engineVersion) {
      repaintCanvasOnly(lastModulesRef.current);
    }
  }, [
    activeConfig,
    mosaicSourceVersion,
    engineVersion,
    logoImg,
    borderLogoImg,
    size,
    activeIsAnimating,
    paintMatrix,
    repaintCanvasOnly,
  ]);

  const typeLabel = getQrTypeLabel(config.type);
  const ariaLabel = config.value ? `QR code for ${typeLabel}` : `QR code for ${typeLabel}, nothing entered yet`;

  const aspectRatioClass = {
    [SocialFormat.SQUARE_1_1]: 'aspect-square',
    [SocialFormat.PORTRAIT_4_5]: 'aspect-[4/5]',
    [SocialFormat.STORY_9_16]: 'aspect-[9/16]',
  }[config.socialFormat];

  const containerClasses = className ? `${className} ${aspectRatioClass}` : aspectRatioClass;

  const { violations } = validateConfigWithRegistry(config);
  const hasViolations = violations.length > 0;

  if (hasViolations) {
    return (
      <BlockedCanvasAlert
        containerClasses={containerClasses}
        title="Generation Blocked"
        ariaLabel={ariaLabel}
        canvasRef={handleRef}
      >
        <div className="mt-2 space-y-1.5">
          {violations.map((v, i) => {
            const msg = describeViolation(v);
            return (
              <p key={i} className="text-sm font-medium text-danger">
                {msg}
              </p>
            );
          })}
        </div>
        <p className="mt-2 max-w-xs text-xs text-fg-muted">
          Please correct the input above to safely resume QR code generation.
        </p>
      </BlockedCanvasAlert>
    );
  }

  if (isTooLong && !activeIsAnimating) {
    return (
      <BlockedCanvasAlert
        containerClasses={containerClasses}
        title="Too much content"
        ariaLabel={ariaLabel}
        canvasRef={handleRef}
      >
        <p className="mt-2 max-w-xs text-sm font-medium text-danger">
          {tooLongMessage(config.errorCorrectionLevel)}
        </p>
      </BlockedCanvasAlert>
    );
  }

  return (
    <div className={`relative ${containerClasses} w-full`}>
      <canvas
        ref={handleRef}
        className={`block h-auto w-full ${aspectRatioClass}`}
        role="img"
        aria-label={ariaLabel}
      />
    </div>
  );
}

interface BlockedCanvasAlertProps {
  containerClasses: string;
  title: string;
  ariaLabel: string;
  canvasRef: React.RefCallback<HTMLCanvasElement>;
  children: React.ReactNode;
}

function BlockedCanvasAlert({
  containerClasses,
  title,
  ariaLabel,
  canvasRef,
  children,
}: BlockedCanvasAlertProps) {
  return (
    <div className={`relative ${containerClasses} w-full`}>
      <div className="absolute inset-0">
        <Alert
          variant="error"
          title={title}
          role="status"
          aria-live="polite"
          className="flex size-full flex-col items-center justify-center gap-3 overflow-y-auto rounded-xl border-2 border-dashed border-danger-line bg-danger-soft p-6 text-center"
        >
          {children}
        </Alert>
      </div>
      <canvas
        ref={canvasRef}
        style={{ display: 'none' }}
        role="img"
        aria-label={ariaLabel}
      />
    </div>
  );
}

export default React.memo(QRCanvas);
