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

import { act, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { QRErrorCorrectionLevel, QRStyle, QRType, type QRConfig, type QRModules } from '@/packages/core/types';
import { setQrCanvasRuntime } from '@/utils/qrCanvasRuntime';
import { useQrAnimation } from './useQrAnimation';

const { drawQRMock, ensureRenderEnginesMock, hasRequiredRenderEnginesMock } = vi.hoisted(() => ({
  drawQRMock: vi.fn(),
  ensureRenderEnginesMock: vi.fn(),
  hasRequiredRenderEnginesMock: vi.fn(),
}));

vi.mock('@/packages/qr-matrix', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/qr-matrix')>();
  const modules: QRModules = { size: 21, get: (r, c) => (r + c) % 2 === 0 };
  return {
    ...actual,
    buildMatrix: vi.fn(() => modules),
    drawQR: drawQRMock,
    ensureRenderEngines: ensureRenderEnginesMock,
    hasRequiredRenderEngines: hasRequiredRenderEnginesMock,
  };
});

describe('useQrAnimation', () => {
  let restoreRuntime: () => void = () => undefined;
  let rafQueue: FrameRequestCallback[] = [];
  let nextRafId = 1;

  beforeEach(() => {
    rafQueue = [];
    nextRafId = 1;
    drawQRMock.mockReset();
    ensureRenderEnginesMock.mockReset();
    hasRequiredRenderEnginesMock.mockReset();

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return nextRafId++;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    vi.spyOn(performance, 'now').mockReturnValue(1000);

    restoreRuntime = setQrCanvasRuntime({
      loadEncoder: () => Promise.resolve({} as never),
    });
  });

  afterEach(() => {
    restoreRuntime();
    vi.restoreAllMocks();
  });

  function flushNextFrame(now: number) {
    const cb = rafQueue.shift();
    if (!cb) throw new Error('Expected a queued requestAnimationFrame callback');
    cb(now);
  }

  it('cancels superseded in-flight engine loads when switching back to a base config', async () => {
    let resolveFluidLoad!: (loaded: boolean) => void;
    ensureRenderEnginesMock.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFluidLoad = resolve;
        })
    );
    hasRequiredRenderEnginesMock.mockImplementation((cfg: QRConfig) => cfg.style !== QRStyle.FLUID);

    const canvas = document.createElement('canvas');
    const clearRect = vi.fn();
    vi.spyOn(canvas, 'getContext').mockReturnValue({
      clearRect,
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
    } as unknown as CanvasRenderingContext2D);

    const canvasRef: RefObject<HTMLCanvasElement | null> = { current: canvas };
    const configRef: RefObject<QRConfig> = { current: { ...DEFAULT_CONFIG, style: QRStyle.FLUID } };
    const logoImgRef: RefObject<HTMLImageElement | null> = { current: null };
    const borderLogoImgRef: RefObject<HTMLImageElement | null> = { current: null };
    const mazeDataRef = { current: null };

    const { unmount } = renderHook(() =>
      useQrAnimation({
        canvasRef,
        isAnimating: true,
        values: ['frame-1', 'frame-2'],
        fps: 1,
        size: 200,
        type: QRType.TEXT,
        errorCorrectionLevel: QRErrorCorrectionLevel.M,
        configRef,
        logoImgRef,
        borderLogoImgRef,
        mazeDataRef,
      })
    );

    // Wait for precomputed frames to populate.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ensureRenderEnginesMock).toHaveBeenCalledTimes(1);

    // Switch back to base config (no optional engines) before the Fluid engine load settles.
    configRef.current = { ...DEFAULT_CONFIG, style: QRStyle.STANDARD };

    // Frame at t = 2000ms draws the base config and cancels the superseded in-flight load.
    flushNextFrame(2000);
    expect(drawQRMock).toHaveBeenCalledTimes(1);

    // Resolve the superseded Fluid load; it must not reset lastFrameTime = 0.
    await act(async () => {
      resolveFluidLoad(true);
      await Promise.resolve();
      await Promise.resolve();
    });

    // At t = 2010ms (well below the 1000ms frame interval), no immediate redraw should occur.
    flushNextFrame(2010);
    expect(drawQRMock).toHaveBeenCalledTimes(1);

    // At t = 3000ms (full 1000ms frame interval), the next scheduled frame draws normally.
    flushNextFrame(3000);
    expect(drawQRMock).toHaveBeenCalledTimes(2);

    unmount();
  });
});
