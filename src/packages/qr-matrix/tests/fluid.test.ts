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

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { qrEncoder } from '../../../../tests/fixtures/qrEncoder';
import { isFinderPattern } from '../index';
import {
  isFinderProtected,
  extractFluidContours,
  renderFluidModules,
  clearFluidCache,
  getFluidCacheStats,
} from '../lib/fluid';

describe('fluid renderer', () => {
  const moduleCount = 21;

  beforeEach(() => {
    clearFluidCache();
  });

  const createMockCtx = () => {
    return {
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
  };

  describe('finder zone protection', () => {
    it('correctly identifies finder eyes in all 3 corners', () => {
      expect(isFinderPattern(0, 0, moduleCount)).toBe(true);
      expect(isFinderPattern(6, 6, moduleCount)).toBe(true);
      expect(isFinderPattern(7, 7, moduleCount)).toBe(false);

      expect(isFinderPattern(0, 20, moduleCount)).toBe(true);
      expect(isFinderPattern(6, 14, moduleCount)).toBe(true);

      expect(isFinderPattern(20, 0, moduleCount)).toBe(true);
      expect(isFinderPattern(14, 6, moduleCount)).toBe(true);

      expect(isFinderPattern(10, 10, moduleCount)).toBe(false);
    });

    it('flags cells within the protected 8x8 corner regions', () => {
      expect(isFinderProtected(0, 0, moduleCount)).toBe(true);
      expect(isFinderProtected(7, 7, moduleCount)).toBe(true);
      expect(isFinderProtected(8, 8, moduleCount)).toBe(false);
      expect(isFinderProtected(10, 10, moduleCount)).toBe(false);
    });
  });

  describe('extractFluidContours', () => {
    it('returns empty contours when grid has no active modules', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      const contours = extractFluidContours(grid, moduleCount, 0, 0, 10);
      expect(contours).toHaveLength(0);
    });

    it('extracts a single 4-vertex loop for an isolated module', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;

      const cellSize = 10;
      const contours = extractFluidContours(grid, moduleCount, 0, 0, cellSize);

      expect(contours).toHaveLength(1);
      const loop = contours[0];
      expect(loop.length).toBe(4);

      const xs = loop.map((p) => p.x);
      const ys = loop.map((p) => p.y);
      expect(Math.min(...xs)).toBeCloseTo(100);
      expect(Math.max(...xs)).toBeCloseTo(110);
      expect(Math.min(...ys)).toBeCloseTo(100);
      expect(Math.max(...ys)).toBeCloseTo(110);
    });

    it('fuses two horizontally adjacent modules into one continuous contour', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;
      grid[10 * moduleCount + 11] = 1;

      const cellSize = 10;
      const contours = extractFluidContours(grid, moduleCount, 0, 0, cellSize);

      expect(contours).toHaveLength(1);
      const loop = contours[0];
      expect(loop.length).toBe(4);

      const xs = loop.map((p) => p.x);
      expect(Math.min(...xs)).toBeCloseTo(100);
      expect(Math.max(...xs)).toBeCloseTo(120);
    });

    it('fuses two vertically adjacent modules into one continuous contour', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;
      grid[11 * moduleCount + 10] = 1;

      const cellSize = 10;
      const contours = extractFluidContours(grid, moduleCount, 0, 0, cellSize);

      expect(contours).toHaveLength(1);
      const loop = contours[0];
      expect(loop.length).toBe(4);

      const ys = loop.map((p) => p.y);
      expect(Math.min(...ys)).toBeCloseTo(100);
      expect(Math.max(...ys)).toBeCloseTo(120);
    });

    it('fuses a 2x2 block of modules into a single outer contour with no internal seams', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;
      grid[10 * moduleCount + 11] = 1;
      grid[11 * moduleCount + 10] = 1;
      grid[11 * moduleCount + 11] = 1;

      const cellSize = 10;
      const contours = extractFluidContours(grid, moduleCount, 0, 0, cellSize);

      expect(contours).toHaveLength(1);
      const loop = contours[0];
      expect(loop.length).toBe(4);

      const xs = loop.map((p) => p.x);
      const ys = loop.map((p) => p.y);
      expect(Math.min(...xs)).toBeCloseTo(100);
      expect(Math.max(...xs)).toBeCloseTo(120);
      expect(Math.min(...ys)).toBeCloseTo(100);
      expect(Math.max(...ys)).toBeCloseTo(120);
    });

    it('extracts an L-shaped cluster with an inner concave corner', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;
      grid[10 * moduleCount + 11] = 1;
      grid[11 * moduleCount + 10] = 1;

      const cellSize = 10;
      const contours = extractFluidContours(grid, moduleCount, 0, 0, cellSize);

      expect(contours).toHaveLength(1);
      const loop = contours[0];
      expect(loop.length).toBe(6);
    });

    it('bridges diagonally adjacent modules with a calibrated fluid neck', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;
      grid[11 * moduleCount + 11] = 1;

      const cellSize = 10;
      const contours = extractFluidContours(grid, moduleCount, 0, 0, cellSize);

      expect(contours).toHaveLength(1);
    });

    it('bridges diagonally adjacent modules in TR_BL orientation with a calibrated fluid neck', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 11] = 1;
      grid[11 * moduleCount + 10] = 1;

      const cellSize = 10;
      const contours = extractFluidContours(grid, moduleCount, 0, 0, cellSize);

      expect(contours).toHaveLength(1);
    });

    it('extracts strictly closed contour loops without cross-matrix jumps for full QR code matrices', async () => {
      const qr = qrEncoder.create('https://qrcraftly.com', { errorCorrectionLevel: 'M' });
      const mc = qr.modules.size;
      const grid = new Uint8Array(mc * mc);
      for (let r = 0; r < mc; r++) {
        for (let c = 0; c < mc; c++) {
          const isFinder =
            (r < 7 && c < 7) ||
            (r < 7 && c >= mc - 7) ||
            (r >= mc - 7 && c < 7);
          if (qr.modules.get(r, c) && !isFinder) {
            grid[r * mc + c] = 1;
          }
        }
      }

      const cellSize = 10;
      const contours = extractFluidContours(grid, mc, 0, 0, cellSize);

      expect(contours.length).toBeGreaterThan(0);
      for (let i = 0; i < contours.length; i++) {
        const loop = contours[i];
        expect(loop.length).toBeGreaterThanOrEqual(3);
        for (let j = 0; j < loop.length; j++) {
          const p1 = loop[j];
          const p2 = loop[(j + 1) % loop.length];
          const isH = Math.abs(p1.y - p2.y) < 1e-3;
          const isV = Math.abs(p1.x - p2.x) < 1e-3;
          const dx = Math.abs(p2.x - p1.x);
          const dy = Math.abs(p2.y - p1.y);
          const isBridgeNeck = dx <= cellSize && dy <= cellSize;

          // Every segment must be an orthogonal wall or a local diagonal neck crossover, never a cross-matrix chord cut
          expect(isH || isV || isBridgeNeck).toBe(true);
        }
      }
    });

    it('suppresses diagonal bridges across finder separator boundaries', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[7 * moduleCount + 8] = 1;
      grid[8 * moduleCount + 7] = 1;

      const cellSize = 10;
      const contours = extractFluidContours(grid, moduleCount, 0, 0, cellSize);

      expect(contours.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('renderFluidModules', () => {
    it('draws smooth quadratic curves for rounded corners', () => {
      const ctx = createMockCtx();
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;

      renderFluidModules(ctx, grid, 0, 0, 10, moduleCount);

      expect(ctx.moveTo).toHaveBeenCalled();
      expect(ctx.quadraticCurveTo).toHaveBeenCalled();
      expect(ctx.closePath).toHaveBeenCalled();
    });

    it('uses cached contours on consecutive calls with identical parameters', () => {
      const ctx = createMockCtx();
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;

      renderFluidModules(ctx, grid, 0, 0, 10, moduleCount);
      expect(ctx.moveTo).toHaveBeenCalledTimes(1);
      expect(getFluidCacheStats()).toEqual({ size: 1, hits: 0, misses: 1 });

      renderFluidModules(ctx, grid, 0, 0, 10, moduleCount);
      expect(ctx.moveTo).toHaveBeenCalledTimes(2);
      expect(getFluidCacheStats()).toEqual({ size: 1, hits: 1, misses: 1 });
    });

    it('hits fluidPathCache across different (drawX, drawY, cellSize) values without recomputing contours', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      // Mix of adjacent modules, concave L-corner, and diagonal bridge
      grid[10 * moduleCount + 10] = 1;
      grid[10 * moduleCount + 11] = 1;
      grid[11 * moduleCount + 10] = 1;
      grid[12 * moduleCount + 11] = 1;

      const ctx1 = createMockCtx();
      renderFluidModules(ctx1, grid, 0, 0, 10, moduleCount);
      expect(getFluidCacheStats()).toEqual({ size: 1, hits: 0, misses: 1 });

      const ctx2 = createMockCtx();
      renderFluidModules(ctx2, grid, 32, 18, 16, moduleCount);
      expect(getFluidCacheStats()).toEqual({ size: 1, hits: 1, misses: 1 });

      // Compare cached transformed output against a cold render at the same target transform
      clearFluidCache();
      const ctxCold = createMockCtx();
      renderFluidModules(ctxCold, grid, 32, 18, 16, moduleCount);
      expect(getFluidCacheStats()).toEqual({ size: 1, hits: 0, misses: 1 });

      expect(vi.mocked(ctx2.moveTo).mock.calls).toEqual(vi.mocked(ctxCold.moveTo).mock.calls);
      expect(vi.mocked(ctx2.lineTo).mock.calls).toEqual(vi.mocked(ctxCold.lineTo).mock.calls);
      expect(vi.mocked(ctx2.quadraticCurveTo).mock.calls).toEqual(
        vi.mocked(ctxCold.quadraticCurveTo).mock.calls
      );
      expect(vi.mocked(ctx2.closePath).mock.calls.length).toBe(
        vi.mocked(ctxCold.closePath).mock.calls.length
      );
    });

    it('preserves the safeR < 0.5 guard when reusing cached unit-space paths at tiny cell sizes', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;

      const ctxNormal = createMockCtx();
      renderFluidModules(ctxNormal, grid, 0, 0, 10, moduleCount);
      expect(ctxNormal.quadraticCurveTo).toHaveBeenCalledTimes(4);

      const ctxTiny = createMockCtx();
      renderFluidModules(ctxTiny, grid, 5, 5, 0.5, moduleCount);
      expect(getFluidCacheStats()).toEqual({ size: 1, hits: 1, misses: 1 });
      expect(ctxTiny.quadraticCurveTo).not.toHaveBeenCalled();
      expect(ctxTiny.lineTo).toHaveBeenCalledTimes(4);
      expect(ctxTiny.closePath).toHaveBeenCalledTimes(1);
    });

    it('applies drawX and drawY offsets in extractFluidContours physical coordinates', () => {
      const grid = new Uint8Array(moduleCount * moduleCount);
      grid[10 * moduleCount + 10] = 1;

      const contours = extractFluidContours(grid, moduleCount, 25, 40, 12);
      expect(contours).toHaveLength(1);
      const xs = contours[0].map((p) => p.x);
      const ys = contours[0].map((p) => p.y);
      expect(Math.min(...xs)).toBeCloseTo(25 + 10 * 12);
      expect(Math.max(...xs)).toBeCloseTo(25 + 11 * 12);
      expect(Math.min(...ys)).toBeCloseTo(40 + 10 * 12);
      expect(Math.max(...ys)).toBeCloseTo(40 + 11 * 12);
    });
  });
});
