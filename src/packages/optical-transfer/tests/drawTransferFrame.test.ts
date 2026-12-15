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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadQrEncoder } from '@/packages/qr-matrix/encoder';
import { isFrameScannable } from '@/packages/scannability/scan';
import { RasterContext, toContext } from '../../../../tests/fixtures/rasterContext';
import { drawTransferFrame } from '../index';
import { verifyHandshakeFrame } from '../lib/handshake';
import { TILE_QUIET_MODULES } from '../lib/multicode/layout';

describe('drawTransferFrame run-length rendering', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('paints a pure white background, applies a 4-module quiet zone, and merges horizontal dark runs', () => {
    const fillCalls: Array<{ style: string; x: number; y: number; w: number; h: number }> = [];
    let currentStyle = '';
    const ctx = {
      get fillStyle() {
        return currentStyle;
      },
      set fillStyle(value: string) {
        currentStyle = value;
      },
      fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
        fillCalls.push({ style: currentStyle, x, y, w, h });
      }),
    } as unknown as CanvasRenderingContext2D;

    // 4x4 matrix:
    // row 0: [1, 1, 1, 0] -> 1 run of width 3
    // row 1: [0, 0, 0, 0] -> 0 runs
    // row 2: [1, 0, 1, 1] -> 2 runs (width 1, width 2)
    // row 3: [1, 1, 1, 1] -> 1 run of width 4
    const data = new Uint8Array([
      1, 1, 1, 0,
      0, 0, 0, 0,
      1, 0, 1, 1,
      1, 1, 1, 1,
    ]);
    const size = 120; // 4 + 2 * 4 = 12 modules -> 10 px/module exactly
    drawTransferFrame(ctx, { size: 4, data }, size);

    const modulePx = size / (4 + 2 * TILE_QUIET_MODULES);
    const quietPx = TILE_QUIET_MODULES * modulePx;
    expect(modulePx).toBe(10);
    expect(quietPx).toBe(40);

    // 1 background rect + 4 horizontal dark runs (instead of 10 individual dark modules).
    expect(fillCalls).toEqual([
      { style: '#ffffff', x: 0, y: 0, w: 120, h: 120 },
      { style: '#000000', x: 40, y: 40, w: 30, h: 10 },
      { style: '#000000', x: 40, y: 60, w: 10, h: 10 },
      { style: '#000000', x: 60, y: 60, w: 20, h: 10 },
      { style: '#000000', x: 40, y: 70, w: 40, h: 10 },
    ]);
  });

  it('snaps module pitch and centered offset to integer pixels when size is not divisible by totalModules', () => {
    const fillCalls: Array<{ x: number; y: number; w: number; h: number }> = [];
    const ctx = {
      fillStyle: '',
      fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
        fillCalls.push({ x, y, w, h });
      }),
    } as unknown as CanvasRenderingContext2D;

    // Version 7 QR (45x45): 45 + 8 = 53 modules at 512px -> floor(512 / 53) = 9 px/module,
    // centered margin = floor((512 - 53 * 9) / 2) = 17 px, offset = 17 + 4 * 9 = 53 px.
    const frameSize = 45;
    const data = new Uint8Array(frameSize * frameSize);
    data[0] = 1;
    data[frameSize * frameSize - 1] = 1;
    drawTransferFrame(ctx, { size: frameSize, data }, 512);

    expect(fillCalls).toEqual([
      { x: 0, y: 0, w: 512, h: 512 },
      { x: 53, y: 53, w: 9, h: 9 },
      { x: 53 + 44 * 9, y: 53 + 44 * 9, w: 9, h: 9 },
    ]);
    for (const call of fillCalls) {
      expect(Number.isInteger(call.x)).toBe(true);
      expect(Number.isInteger(call.y)).toBe(true);
      expect(Number.isInteger(call.w)).toBe(true);
      expect(Number.isInteger(call.h)).toBe(true);
    }
  });

  it.each([7, 9, 11, 15])('passes verifyHandshakeFrame on real rendered v%i QR frames', async (version) => {
    const qrEncoder = await loadQrEncoder();
    const payload = `QRCRAFTLY-TRANSFER-V${version}-` + 'A'.repeat(40);
    const { modules } = qrEncoder.create(payload, { errorCorrectionLevel: 'M', version });

    // Stub minimal document so verifyHandshakeFrame does not short-circuit as SSR in node env.
    vi.stubGlobal('document', {});

    const scannable = await verifyHandshakeFrame(
      { size: modules.size, data: new Uint8Array(modules.data) },
      {
        createWorker: () => null,
        checkOnMainThread: isFrameScannable,
        watchdogMs: 1500,
        createCanvas: () => {
          let width = 512;
          let height = 512;
          let raster = new RasterContext(width, height);
          return {
            get width() {
              return width;
            },
            set width(v: number) {
              width = v;
              raster = new RasterContext(width, height);
            },
            get height() {
              return height;
            },
            set height(v: number) {
              height = v;
              raster = new RasterContext(width, height);
            },
            getContext: () => {
              const ctx = toContext(raster);
              return new Proxy(ctx, {
                get(target, prop, receiver) {
                  if (prop === 'getImageData') {
                    return () => ({ data: raster.data, width, height, colorSpace: 'srgb' }) as ImageData;
                  }
                  return Reflect.get(target, prop, receiver);
                },
              });
            },
          } as unknown as HTMLCanvasElement;
        },
      },
    );

    expect(scannable).toBe(true);
  });
});
