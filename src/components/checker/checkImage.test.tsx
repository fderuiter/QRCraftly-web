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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scan } from '@/packages/optical-scanner';
import { checkQrImage } from './checkImage';

const mockEvaluatorCheck = vi.fn();

vi.mock('@/packages/optical-scanner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/packages/optical-scanner')>()),
  scan: vi.fn(),
}));

vi.mock('@/packages/scannability', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/scannability')>();
  return {
    ...actual,
    createScannabilityEvaluator: vi.fn((opts) => {
      const evaluator = actual.createScannabilityEvaluator(opts);
      return {
        ...evaluator,
        check: (req?: Parameters<typeof evaluator.check>[0]) =>
          mockEvaluatorCheck.getMockImplementation() ? mockEvaluatorCheck(req) : evaluator.check(req),
      };
    }),
  };
});

const file = new Blob(['x'], { type: 'image/png' });
const pass = (data: string) => ({ status: 'pass' as const, data, durationMs: 1, corners: null });

describe('checkQrImage (#1036)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.mocked(scan).mockReset();
    mockEvaluatorCheck.mockReset();
    vi.stubGlobal('createImageBitmap', undefined);
    // In jsdom, Image does not fire onload/onerror on dummy blobs; stub Image to error by default
    // so tests without explicit bitmap/image mocks fall back cleanly instead of hanging.
    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('Image', FailingImage);
  });

  it('explains a picture with no code in it', async () => {
    vi.mocked(scan).mockResolvedValue({ status: 'fail', data: null, error: 'NOT_FOUND', durationMs: 1 });
    const outcome = await checkQrImage(file);
    expect(outcome.kind).toBe('unreadable');
    expect(outcome.kind === 'unreadable' && outcome.message).toMatch(/No QR code was found/);
  });

  it('describes what a readable code holds and reports at least the screen scan', async () => {
    vi.mocked(scan).mockResolvedValue(pass('https://example.com/menu'));
    const outcome = await checkQrImage(file);
    expect(outcome.kind).toBe('read');
    if (outcome.kind !== 'read') return;
    expect(outcome.scan.link?.host).toBe('example.com');
    // No bitmap support here, so only the screen scan is reported.
    expect(outcome.status).toBe('digital-pass');
  });

  it('shows no verdict for a script address, which is blocked', async () => {
    vi.mocked(scan).mockResolvedValue(pass('javascript:alert(1)'));
    const outcome = await checkQrImage(file);
    expect(outcome.kind === 'read' && outcome.scan.blocked).toBe(true);
    expect(outcome.kind === 'read' && outcome.status).toBeNull();
  });

  it('upgrades to a print pass when the redrawn code survives the simulation', async () => {
    vi.mocked(scan).mockResolvedValue({ ...pass('https://example.com'), corners: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }] });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100, height: 100, close: vi.fn() })));
    const drawImage = vi.fn();
    const frame = { data: new Uint8ClampedArray(512 * 512 * 4), width: 512, height: 512 };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage,
      getImageData: vi.fn(() => frame),
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D);
    mockEvaluatorCheck.mockResolvedValue({
      status: 'physical-pass',
      health: { score: 100 },
      exportRisk: { risk: 'low' },
      workerRecoveryActive: false,
    });
    const outcome = await checkQrImage(file);
    expect(outcome.kind === 'read' && outcome.status).toBe('physical-pass');
    // The crop is the 80 px code plus a 15% margin each side (104 px), scaled to 512: the picture
    // is drawn 100 * 512 / 104 px wide and shifted right by the 2 px that lie left of the picture.
    const [, dx, dy, dw] = drawImage.mock.calls[0];
    expect(dx).toBeCloseTo((2 * 512) / 104);
    expect(dy).toBeCloseTo((2 * 512) / 104);
    expect(dw).toBeCloseTo((100 * 512) / 104);
  });

  it('falls back to digital-pass when optical scannability check fails or times out', async () => {
    vi.mocked(scan).mockResolvedValue({ ...pass('https://example.com'), corners: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }] });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100, height: 100, close: vi.fn() })));
    const frame = { data: new Uint8ClampedArray(512 * 512 * 4), width: 512, height: 512 };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => frame),
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D);
    mockEvaluatorCheck.mockResolvedValue({
      status: 'fail',
      health: { score: 0 },
      exportRisk: { risk: 'high' },
      workerRecoveryActive: true,
    });
    const outcome = await checkQrImage(file);
    expect(outcome.kind === 'read' && outcome.status).toBe('digital-pass');
    expect(outcome.kind === 'read' && outcome.printSimulationRan).toBe(true);
  });

  it('reports printSimulationRan false when createImageBitmap is unavailable for raster images', async () => {
    vi.mocked(scan).mockResolvedValue(pass('https://example.com/menu'));
    const outcome = await checkQrImage(file);
    expect(outcome.kind).toBe('read');
    if (outcome.kind !== 'read') return;
    expect(outcome.status).toBe('digital-pass');
    expect(outcome.printSimulationRan).toBe(false);
    expect(outcome.diagnostics?.minWidthCm).toBeGreaterThan(0);
    expect(outcome.diagnostics?.moduleCount).toBeGreaterThanOrEqual(21);
  });

  it('rasterizes SVG blobs onto a white canvas and achieves physical-pass with diagnostics and normalized corners', async () => {
    const svgBlob = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"></svg>'], { type: 'image/svg+xml' });
    vi.mocked(scan).mockResolvedValue({
      ...pass('https://example.com/svg-code'),
      corners: [
        { x: 128, y: 128 },
        { x: 896, y: 128 },
        { x: 896, y: 896 },
        { x: 128, y: 896 },
      ],
    });

    class FakeImage {
      naturalWidth = 200;
      naturalHeight = 200;
      width = 200;
      height = 200;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);

    // Build a synthetic 512x512 frame: white outer quiet zone, alternating black & white inside.
    const pixels = new Uint8ClampedArray(512 * 512 * 4);
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const idx = (y * 512 + x) * 4;
        const inCore = x >= 64 && x < 448 && y >= 64 && y < 448;
        const dark = inCore && ((Math.floor(x / 16) + Math.floor(y / 16)) % 2 === 0);
        const channel = dark ? 0 : 255;
        pixels[idx] = channel;
        pixels[idx + 1] = channel;
        pixels[idx + 2] = channel;
        pixels[idx + 3] = 255;
      }
    }
    const frame = { data: pixels, width: 512, height: 512 };
    const fillRect = vi.fn();
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect,
      drawImage,
      getImageData: vi.fn(() => frame),
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,ZmFrZQ==');

    mockEvaluatorCheck.mockResolvedValue({
      status: 'physical-pass',
      health: { score: 100 },
      exportRisk: { risk: 'low' },
      workerRecoveryActive: false,
    });

    const outcome = await checkQrImage(svgBlob);
    expect(outcome.kind).toBe('read');
    if (outcome.kind !== 'read') return;
    expect(outcome.status).toBe('physical-pass');
    expect(outcome.printSimulationRan).toBe(true);
    expect(outcome.previewDataUrl).toBe('data:image/png;base64,ZmFrZQ==');
    expect(outcome.normalizedCorners).toHaveLength(4);
    expect(outcome.normalizedCorners?.[0].x).toBeGreaterThan(0);
    expect(outcome.normalizedCorners?.[0].x).toBeLessThan(0.2);
    expect(outcome.diagnostics?.contrastRatio).toBeCloseTo(21, 0);
    expect(outcome.diagnostics?.contrastOk).toBe(true);
    expect(outcome.diagnostics?.quietZoneOk).toBe(true);
    expect(outcome.diagnostics?.minWidthCm).toBeGreaterThan(0);
    // First drawImage call rasterizes the SVG to SVG_RASTER_SIZE (1024x1024).
    expect(drawImage).toHaveBeenCalledWith(expect.any(FakeImage), 0, 0, 1024, 1024);
  });

  it('passes { imageOrientation: "from-image" } to createImageBitmap for EXIF-rotated photos', async () => {
    vi.mocked(scan).mockResolvedValue({
      ...pass('https://example.com/exif'),
      corners: [
        { x: 10, y: 10 },
        { x: 90, y: 10 },
        { x: 90, y: 90 },
        { x: 10, y: 90 },
      ],
    });
    const close = vi.fn();
    const createImageBitmapMock = vi.fn(async () => ({ width: 100, height: 100, close }));
    vi.stubGlobal('createImageBitmap', createImageBitmapMock);
    const frame = { data: new Uint8ClampedArray(512 * 512 * 4), width: 512, height: 512 };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => frame),
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D);
    mockEvaluatorCheck.mockResolvedValue({
      status: 'physical-pass',
      health: { score: 100 },
      exportRisk: { risk: 'low' },
      workerRecoveryActive: false,
    });

    const outcome = await checkQrImage(file);
    expect(outcome.kind === 'read' && outcome.status).toBe('physical-pass');
    expect(createImageBitmapMock).toHaveBeenCalledWith(file, { imageOrientation: 'from-image' });
    expect(close).toHaveBeenCalledOnce();
  });

  it('falls back to HTMLImageElement when createImageBitmap is unavailable or rejects', async () => {
    vi.mocked(scan).mockResolvedValue({
      ...pass('https://example.com/fallback'),
      corners: [
        { x: 10, y: 10 },
        { x: 90, y: 10 },
        { x: 90, y: 90 },
        { x: 10, y: 90 },
      ],
    });
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('Unsupported bitmap format');
      }),
    );

    class FallbackImage {
      naturalWidth = 100;
      naturalHeight = 100;
      width = 100;
      height = 100;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FallbackImage);

    const drawImage = vi.fn();
    const frame = { data: new Uint8ClampedArray(512 * 512 * 4), width: 512, height: 512 };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage,
      getImageData: vi.fn(() => frame),
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D);
    mockEvaluatorCheck.mockResolvedValue({
      status: 'physical-pass',
      health: { score: 100 },
      exportRisk: { risk: 'low' },
      workerRecoveryActive: false,
    });

    const outcome = await checkQrImage(file);
    expect(outcome.kind === 'read' && outcome.status).toBe('physical-pass');
    expect(outcome.kind === 'read' && outcome.printSimulationRan).toBe(true);
    expect(drawImage).toHaveBeenCalledWith(expect.any(FallbackImage), expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number));
  });

  it('closes oversized bitmaps (>40MP) and skips print simulation', async () => {
    vi.mocked(scan).mockResolvedValue(pass('https://example.com/huge'));
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 8000, height: 6000, close })));

    const outcome = await checkQrImage(file);
    expect(outcome.kind).toBe('read');
    if (outcome.kind !== 'read') return;
    expect(outcome.status).toBe('digital-pass');
    expect(outcome.printSimulationRan).toBe(false);
    expect(close).toHaveBeenCalledOnce();
  });
});
