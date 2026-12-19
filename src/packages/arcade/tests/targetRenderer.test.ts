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

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QRStyle } from '@/packages/core/types';
import { ensureRenderEngines, loadQrEncoder, type RenderSurface } from '@/packages/qr-matrix';
import { generateMaze, type MazeData } from '@/packages/qr-matrix/maze';

let forceEnginesPending = false;

vi.mock('@/packages/qr-matrix', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/qr-matrix')>();
  return {
    ...actual,
    hasRequiredRenderEngines: (config: Parameters<typeof actual.hasRequiredRenderEngines>[0]) =>
      forceEnginesPending ? false : actual.hasRequiredRenderEngines(config),
  };
});
import type { ArcadeTarget } from '../handoff';
import {
  ArcadeTargetLayerCache,
  arcadeTargetToQrConfig,
  buildArcadeBoardKey,
  buildTargetMatrix,
  paintStyledScanFrame,
  renderPristineArcadeTarget,
  SCAN_FRAME_SIZE,
  targetMatrixToQrModules,
} from '../index';
import { buildTargetLayerKey } from '../lib/targetRenderer';

beforeAll(async () => {
  await ensureRenderEngines({ style: QRStyle.FLUID, isMazeEnabled: true });
});

afterEach(() => {
  forceEnginesPending = false;
});

interface RecordedCall {
  op: string;
  args: unknown[];
}

function createRecordingSurface(): { ctx: RenderSurface; calls: RecordedCall[]; compositeOps: string[]; strokeStyles: string[] } {
  const calls: RecordedCall[] = [];
  const compositeOps: string[] = [];
  const strokeStyles: string[] = [];
  let gco: GlobalCompositeOperation = 'source-over';
  let stroke: string | CanvasGradient | CanvasPattern = '#000000';

  const record =
    (op: string) =>
    (...args: unknown[]) => {
      calls.push({ op, args });
    };

  const ctx: RenderSurface = {
    fillStyle: '#000000',
    get strokeStyle() {
      return stroke;
    },
    set strokeStyle(val: string | CanvasGradient | CanvasPattern) {
      stroke = val;
      if (typeof val === 'string') strokeStyles.push(val);
    },
    lineWidth: 1,
    font: '10px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineCap: 'butt',
    lineJoin: 'miter',
    get globalCompositeOperation() {
      return gco;
    },
    set globalCompositeOperation(val: GlobalCompositeOperation) {
      gco = val;
      compositeOps.push(val);
    },
    arc: record('arc'),
    beginPath: record('beginPath'),
    bezierCurveTo: record('bezierCurveTo'),
    clearRect: record('clearRect'),
    closePath: record('closePath'),
    createLinearGradient: () => ({ addColorStop: () => undefined }) as unknown as CanvasGradient,
    createRadialGradient: () => ({ addColorStop: () => undefined }) as unknown as CanvasGradient,
    drawImage: record('drawImage'),
    fill: record('fill'),
    fillRect: record('fillRect'),
    fillText: record('fillText'),
    lineTo: record('lineTo'),
    measureText: () => ({ width: 0 }),
    moveTo: record('moveTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    rect: record('rect'),
    restore: record('restore'),
    rotate: record('rotate'),
    save: record('save'),
    scale: record('scale'),
    setLineDash: record('setLineDash'),
    stroke: record('stroke'),
    strokeRect: record('strokeRect'),
    translate: record('translate'),
  };
  return { ctx, calls, compositeOps, strokeStyles };
}

function createFakeCanvasFactory() {
  let created = 0;
  const canvases: Array<{ width: number; height: number; surface: ReturnType<typeof createRecordingSurface> }> = [];
  const createCanvas = () => {
    created += 1;
    const surface = createRecordingSurface();
    const record = { width: 0, height: 0, surface };
    canvases.push(record);
    return {
      get width() {
        return record.width;
      },
      set width(v: number) {
        record.width = v;
      },
      get height() {
        return record.height;
      },
      set height(v: number) {
        record.height = v;
      },
      getContext: () => surface.ctx,
    } as unknown as HTMLCanvasElement;
  };
  return { createCanvas, getCreatedCount: () => created, canvases };
}

const BASE_TARGET: ArcadeTarget = {
  payload: 'https://qrcraftly.com/arcade-test',
  ecc: 'M',
  fgColor: '#111827',
  bgColor: '#ffffff',
  eyeColor: '#0f766e',
  style: QRStyle.MODERN,
  isMazeEnabled: false,
  isMazeBridgesEnabled: true,
  mazePathWidth: 0.25,
  mazeColor: '#3b82f6',
  showMazeSolution: false,
};

describe('arcade targetRenderer', () => {
  it('renders all 8 QRStyle values with module and eye geometry', async () => {
    const encoder = await loadQrEncoder();
    const matrix = buildTargetMatrix(BASE_TARGET.payload, BASE_TARGET.ecc, encoder);
    const allStyles = Object.values(QRStyle);
    expect(allStyles).toHaveLength(8);

    for (const style of allStyles) {
      const { ctx, calls } = createRecordingSurface();
      renderPristineArcadeTarget(ctx, matrix, { ...BASE_TARGET, style }, 0, 0, 256, null);
      expect(calls.some((c) => c.op === 'fill' || c.op === 'fillRect')).toBe(true);
    }

    // Swiss draws circular modules (arc), whereas Standard uses rect/fillRect.
    const swiss = createRecordingSurface();
    renderPristineArcadeTarget(swiss.ctx, matrix, { ...BASE_TARGET, style: QRStyle.SWISS }, 0, 0, 256, null);
    expect(swiss.calls.some((c) => c.op === 'arc')).toBe(true);
  });

  it('renders maze corridors, solution path, and isolated destination-out halo mask when maze is enabled', async () => {
    const encoder = await loadQrEncoder();
    const matrix = buildTargetMatrix(BASE_TARGET.payload, BASE_TARGET.ecc, encoder);
    const target: ArcadeTarget = {
      ...BASE_TARGET,
      isMazeEnabled: true,
      mazeColor: '#10b981',
      showMazeSolution: true,
    };
    const config = arcadeTargetToQrConfig(target, matrix.payload);
    const maze = generateMaze(targetMatrixToQrModules(matrix), config, matrix.size);

    const { ctx, calls, compositeOps, strokeStyles } = createRecordingSurface();
    renderPristineArcadeTarget(ctx, matrix, target, 0, 0, 360, maze);

    expect(calls.some((c) => c.op === 'stroke')).toBe(true);
    expect(strokeStyles).toContain('#10b981');
    expect(strokeStyles).toContain('#ef4444');
    expect(compositeOps).toContain('destination-out');
    expect(compositeOps.at(-1)).toBe('source-over');
  });

  it('caches offscreen layers and invalidates across matrix, colors, style, and all 5 maze controls', async () => {
    const encoder = await loadQrEncoder();
    const matrixA = buildTargetMatrix('PAYLOAD_A', 'M', encoder);
    const matrixB = buildTargetMatrix('PAYLOAD_B', 'M', encoder);
    const mazeA: MazeData = generateMaze(
      targetMatrixToQrModules(matrixA),
      arcadeTargetToQrConfig({ ...BASE_TARGET, isMazeEnabled: true }, matrixA.payload),
      matrixA.size
    );

    const { createCanvas, getCreatedCount } = createFakeCanvasFactory();
    const cache = new ArcadeTargetLayerCache(createCanvas, 20);

    const first = cache.getOrRender(matrixA, BASE_TARGET, 360, null);
    const second = cache.getOrRender(matrixA, { ...BASE_TARGET }, 360, null);
    expect(second).toBe(first);
    expect(getCreatedCount()).toBe(1);

    const variants: Array<[typeof matrixA, ArcadeTarget, number, MazeData | null]> = [
      [matrixB, BASE_TARGET, 360, null],
      [matrixA, { ...BASE_TARGET, fgColor: '#1d4ed8' }, 360, null],
      [matrixA, { ...BASE_TARGET, bgColor: '#f8fafc' }, 360, null],
      [matrixA, { ...BASE_TARGET, eyeColor: '#be123c' }, 360, null],
      [matrixA, { ...BASE_TARGET, style: QRStyle.FLUID }, 360, null],
      [matrixA, { ...BASE_TARGET, isMazeEnabled: true }, 360, null],
      [matrixA, { ...BASE_TARGET, isMazeEnabled: true }, 360, mazeA],
      [matrixA, { ...BASE_TARGET, isMazeEnabled: true, isMazeBridgesEnabled: false }, 360, mazeA],
      [matrixA, { ...BASE_TARGET, isMazeEnabled: true, mazePathWidth: 0.42 }, 360, mazeA],
      [matrixA, { ...BASE_TARGET, isMazeEnabled: true, mazeColor: '#9333ea' }, 360, mazeA],
      [matrixA, { ...BASE_TARGET, isMazeEnabled: true, showMazeSolution: true }, 360, mazeA],
      [matrixA, BASE_TARGET, 512, null],
    ];

    const seenKeys = new Set<string>([buildTargetLayerKey(matrixA, BASE_TARGET, 360, null)]);
    for (const [m, t, px, maze] of variants) {
      const key = buildTargetLayerKey(m, t, px, maze);
      expect(seenKeys.has(key)).toBe(false);
      seenKeys.add(key);
      cache.getOrRender(m, t, px, maze);
    }
    expect(getCreatedCount()).toBe(1 + variants.length);
  });

  it('evicts least-recently-used entries when maxEntries is exceeded', async () => {
    const encoder = await loadQrEncoder();
    const matrix = buildTargetMatrix('LRU_TEST', 'M', encoder);
    const { createCanvas } = createFakeCanvasFactory();
    const cache = new ArcadeTargetLayerCache(createCanvas, 2);

    const a = cache.getOrRender(matrix, { ...BASE_TARGET, style: QRStyle.STANDARD }, 256, null);
    const b = cache.getOrRender(matrix, { ...BASE_TARGET, style: QRStyle.MODERN }, 256, null);
    expect(cache.size).toBe(2);

    // Touch `a` so `b` becomes least recently used.
    expect(cache.getOrRender(matrix, { ...BASE_TARGET, style: QRStyle.STANDARD }, 256, null)).toBe(a);
    cache.getOrRender(matrix, { ...BASE_TARGET, style: QRStyle.HIVE }, 256, null);
    expect(cache.size).toBe(2);

    // `b` was evicted so requesting it creates a fresh canvas.
    expect(cache.getOrRender(matrix, { ...BASE_TARGET, style: QRStyle.MODERN }, 256, null)).not.toBe(b);
  });

  it('invalidates target layer cache once optional style or maze engines finish loading', async () => {
    const encoder = await loadQrEncoder();
    const matrix = buildTargetMatrix('ENGINE_READY_TEST', 'M', encoder);
    const { createCanvas, getCreatedCount } = createFakeCanvasFactory();
    const cache = new ArcadeTargetLayerCache(createCanvas, 8);

    const fluidTarget: ArcadeTarget = { ...BASE_TARGET, style: QRStyle.FLUID, isMazeEnabled: false };
    forceEnginesPending = true;
    const pendingFluidKey = buildTargetLayerKey(matrix, fluidTarget, 360, null);
    const pendingFluidCanvas = cache.getOrRender(matrix, fluidTarget, 360, null);
    expect(pendingFluidKey).toContain('|pending|');

    forceEnginesPending = false;
    const readyFluidKey = buildTargetLayerKey(matrix, fluidTarget, 360, null);
    const readyFluidCanvas = cache.getOrRender(matrix, fluidTarget, 360, null);
    expect(readyFluidKey).toContain('|ready|');
    expect(readyFluidKey).not.toBe(pendingFluidKey);
    expect(readyFluidCanvas).not.toBe(pendingFluidCanvas);

    const mazeTarget: ArcadeTarget = { ...BASE_TARGET, isMazeEnabled: true };
    forceEnginesPending = true;
    const pendingMazeKey = buildTargetLayerKey(matrix, mazeTarget, 360, null);
    const pendingMazeCanvas = cache.getOrRender(matrix, mazeTarget, 360, null);
    expect(pendingMazeKey).toContain('|pending|');

    forceEnginesPending = false;
    const readyMazeKey = buildTargetLayerKey(matrix, mazeTarget, 360, null);
    const readyMazeCanvas = cache.getOrRender(matrix, mazeTarget, 360, null);
    expect(readyMazeKey).toContain('|ready|');
    expect(readyMazeKey).not.toBe(pendingMazeKey);
    expect(readyMazeCanvas).not.toBe(pendingMazeCanvas);
    expect(getCreatedCount()).toBe(4);
  });

  it('changes boardKey when style, maze controls, or engine/maze revision changes', async () => {
    const encoder = await loadQrEncoder();
    const matrix = buildTargetMatrix('BOARD_KEY_TEST', 'H', encoder);
    const base = buildArcadeBoardKey(matrix, BASE_TARGET, 0, true, 0);

    expect(buildArcadeBoardKey(matrix, { ...BASE_TARGET, style: QRStyle.CIRCUIT }, 0, true, 0)).not.toBe(base);
    expect(buildArcadeBoardKey(matrix, { ...BASE_TARGET, isMazeEnabled: true }, 0, true, 0)).not.toBe(base);
    expect(buildArcadeBoardKey(matrix, { ...BASE_TARGET, isMazeEnabled: true }, 0, true, 1)).not.toBe(
      buildArcadeBoardKey(matrix, { ...BASE_TARGET, isMazeEnabled: true }, 0, true, 0)
    );
    // Fluid style with maze disabled must still invalidate boardKey when engine revision advances.
    const fluidTarget: ArcadeTarget = { ...BASE_TARGET, style: QRStyle.FLUID, isMazeEnabled: false };
    expect(buildArcadeBoardKey(matrix, fluidTarget, 0, true, 1)).not.toBe(
      buildArcadeBoardKey(matrix, fluidTarget, 0, true, 0)
    );
    expect(buildArcadeBoardKey(matrix, { ...BASE_TARGET, isMazeBridgesEnabled: false }, 0, true, 0)).not.toBe(base);
    expect(buildArcadeBoardKey(matrix, { ...BASE_TARGET, mazePathWidth: 0.4 }, 0, true, 0)).not.toBe(base);
    expect(buildArcadeBoardKey(matrix, { ...BASE_TARGET, mazeColor: '#ff0000' }, 0, true, 0)).not.toBe(base);
    expect(buildArcadeBoardKey(matrix, { ...BASE_TARGET, showMazeSolution: true }, 0, true, 0)).not.toBe(base);
  });

  it('paintStyledScanFrame paints quiet zone, composites cached layer, and invokes damage overlay', async () => {
    const encoder = await loadQrEncoder();
    const matrix = buildTargetMatrix('SCAN_FRAME_TEST', 'H', encoder);
    const { ctx, calls } = createRecordingSurface();
    const fakeLayer = {} as HTMLCanvasElement;
    const paintDamage = vi.fn();

    paintStyledScanFrame(ctx as unknown as CanvasRenderingContext2D, SCAN_FRAME_SIZE, {
      matrix,
      target: { ...BASE_TARGET, bgColor: '#fefce8' },
      pristineLayer: fakeLayer,
      paintDamage,
    });

    const bgFill = calls.find((c) => c.op === 'fillRect');
    expect(bgFill?.args).toEqual([0, 0, SCAN_FRAME_SIZE, SCAN_FRAME_SIZE]);

    const drawCall = calls.find((c) => c.op === 'drawImage');
    expect(drawCall).toBeDefined();
    expect(drawCall!.args[0]).toBe(fakeLayer);
    const expectedCell = SCAN_FRAME_SIZE / (matrix.size + 8);
    const expectedOffset = 4 * expectedCell;
    const expectedQrPx = matrix.size * expectedCell;
    expect(drawCall!.args[1]).toBeCloseTo(expectedOffset, 5);
    expect(drawCall!.args[2]).toBeCloseTo(expectedOffset, 5);
    expect(drawCall!.args[3]).toBeCloseTo(expectedQrPx, 5);
    expect(drawCall!.args[4]).toBeCloseTo(expectedQrPx, 5);

    expect(paintDamage).toHaveBeenCalledTimes(1);
    expect(paintDamage.mock.calls[0][1]).toBeCloseTo(expectedOffset, 5);
    expect(paintDamage.mock.calls[0][2]).toBeCloseTo(expectedQrPx, 5);
  });
});
