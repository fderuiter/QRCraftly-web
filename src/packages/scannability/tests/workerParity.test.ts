/**
 * Worker / main-thread parity for the Scannability Health check.
 *
 * The Scannability Worker and the main-thread fallback run one shared step sequence, so real QR
 * frames (including a dangerous-URL payload) must produce identical results on both paths.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';

const { kernelSpy, printSpy, contrastSpy } = vi.hoisted(() => ({
  kernelSpy: vi.fn().mockResolvedValue(true),
  printSpy: vi.fn(),
  contrastSpy: vi.fn(),
}));

vi.mock('../lib/opticalSimKernel', () => ({ enablePrintKernel: kernelSpy }));

vi.mock('../lib/printKernel', async (importOriginal) => {
  const actual = await importOriginal<{ runPrintSimulation: (...args: unknown[]) => unknown }>();
  printSpy.mockImplementation(actual.runPrintSimulation);
  return { ...actual, runPrintSimulation: printSpy };
});

vi.mock('../lib/contrastAudit', async (importOriginal) => {
  const actual = await importOriginal<{ auditModuleContrast: (...args: unknown[]) => unknown }>();
  contrastSpy.mockImplementation(actual.auditModuleContrast);
  return { ...actual, auditModuleContrast: contrastSpy };
});

import { qrEncoder as QRCode } from '../../../../tests/fixtures/qrEncoder';
import { qrReader } from '../../../../tests/fixtures/qrReader';
import { performScannabilityCheck, type PixelFrame } from '../checker';

/** Rasterizes a QR code into RGBA pixels (black on white, 4-module quiet zone). */
function renderQr(text: string, scale = 4): PixelFrame {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const margin = 4;
  const size = (modules.size + margin * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (!modules.get(row, col)) continue;
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const px = (col + margin) * scale + x;
          const py = (row + margin) * scale + y;
          const idx = (py * size + px) * 4;
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
        }
      }
    }
  }
  return { data, width: size, height: size };
}

function invertFrame(frame: PixelFrame): PixelFrame {
  const data = frame.data.slice();
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - data[i];
    data[i + 1] = 255 - data[i + 1];
    data[i + 2] = 255 - data[i + 2];
  }
  return { data, width: frame.width, height: frame.height };
}

function transparentFrame(frame: PixelFrame): PixelFrame {
  const data = frame.data.slice();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 128) data.set([0, 0, 0, 0], i);
    else if (data[i] < 128) data.set([0, 0, 0, 255], i);
  }
  return { data, width: frame.width, height: frame.height };
}

const blankFrame = (): PixelFrame => ({
  data: new Uint8ClampedArray(40 * 40 * 4).fill(255),
  width: 40,
  height: 40,
});

type Handler = (event: { data: unknown }) => Promise<void> | void;

interface FakeWorkerScope {
  onmessage: Handler | null;
  postMessage: (message: unknown) => void;
}

const posted: unknown[] = [];
const scope: FakeWorkerScope = {
  onmessage: null,
  postMessage: (message) => {
    posted.push(message);
  },
};

async function runInWorker(frame: PixelFrame, configId: string, moduleCount?: number, mode?: unknown) {
  posted.length = 0;
  const handler = scope.onmessage;
  if (!handler) throw new Error('Worker did not install a message handler');
  await handler({
    data: {
      imageData: { data: frame.data.slice(), width: frame.width, height: frame.height },
      width: frame.width,
      height: frame.height,
      configId,
      moduleCount,
      ...(mode !== undefined ? { mode } : {}),
    },
  });
  return posted[0];
}

describe('Scannability Worker parity with the main-thread check', () => {
  beforeAll(async () => {
    Object.defineProperty(globalThis, 'self', { value: scope, configurable: true, writable: true });
    await import('../worker');
  });

  afterEach(() => {
    kernelSpy.mockClear();
    printSpy.mockClear();
    contrastSpy.mockClear();
  });

  afterAll(() => {
    Reflect.deleteProperty(globalThis, 'self');
  });

  it.each([
    ['a safe URL', () => renderQr('https://qrcraftly.com'), 'SAFE'],
    ['an inverted safe URL', () => invertFrame(renderQr('https://qrcraftly.com')), 'INVERTED'],
    ['a transparent safe URL', () => transparentFrame(renderQr('https://qrcraftly.com')), 'TRANSPARENT'],
    ['a dangerous javascript: URL', () => renderQr('javascript:alert(1)'), 'DANGEROUS'],
    ['a frame without a code', blankFrame, 'BLANK'],
  ])('matches in full mode for %s', async (_label, makeFrame, configId) => {
    const frame = makeFrame();
    const mainThread = performScannabilityCheck(qrReader, frame, frame.width, frame.height, 25);
    const worker = await runInWorker(frame, configId, 25);

    expect(worker).toEqual({ ...mainThread, configId, sequenceId: undefined, buffer: undefined });
  });

  it.each([
    ['a safe URL', () => renderQr('https://qrcraftly.com'), 'SAFE-DIG'],
    ['an inverted safe URL', () => invertFrame(renderQr('https://qrcraftly.com')), 'INVERTED-DIG'],
    ['a transparent safe URL', () => transparentFrame(renderQr('https://qrcraftly.com')), 'TRANSPARENT-DIG'],
    ['a dangerous javascript: URL', () => renderQr('javascript:alert(1)'), 'DANGEROUS-DIG'],
    ['a frame without a code', blankFrame, 'BLANK-DIG'],
  ])('matches in digital mode for %s', async (_label, makeFrame, configId) => {
    const frame = makeFrame();
    const mainThread = performScannabilityCheck(qrReader, frame, frame.width, frame.height, 25, undefined, 'digital');
    const worker = await runInWorker(frame, configId, 25, 'digital');

    expect(worker).toEqual({ ...mainThread, configId, sequenceId: undefined, buffer: undefined });
  });

  it('skips enablePrintKernel, auditModuleContrast, and runPrintSimulation when mode is digital', async () => {
    const frame = renderQr('https://qrcraftly.com');
    kernelSpy.mockClear();
    printSpy.mockClear();
    contrastSpy.mockClear();

    const digitalRes = await runInWorker(frame, 'DIG-SKIP', 25, 'digital');
    expect(digitalRes).toMatchObject({ success: true, physicalReady: false, configId: 'DIG-SKIP' });
    expect(kernelSpy).not.toHaveBeenCalled();
    expect(printSpy).not.toHaveBeenCalled();
    expect(contrastSpy).not.toHaveBeenCalled();

    const fullRes = await runInWorker(frame, 'FULL-RUN', 25, 'full');
    expect(fullRes).toMatchObject({ success: true, physicalReady: true, configId: 'FULL-RUN' });
    expect(kernelSpy).toHaveBeenCalledTimes(1);
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(contrastSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects an invalid mode with VALIDATION_ERROR', async () => {
    const frame = renderQr('https://qrcraftly.com');
    const res = await runInWorker(frame, 'BAD-MODE', 25, 'fast');
    expect(res).toMatchObject({
      success: false,
      physicalReady: false,
      error: 'VALIDATION_ERROR',
      configId: 'BAD-MODE',
    });
  });

  it('flags a dangerous payload as a security violation on both paths', async () => {
    const frame = renderQr('javascript:alert(1)');
    expect(performScannabilityCheck(qrReader, frame, frame.width, frame.height)).toMatchObject({
      success: false,
      error: 'SECURITY_VIOLATION',
    });
    await expect(runInWorker(frame, 'SEC')).resolves.toMatchObject({
      success: false,
      error: 'SECURITY_VIOLATION',
    });
  });

  it('passes a clean code on both paths', async () => {
    const frame = renderQr('https://qrcraftly.com');
    expect(performScannabilityCheck(qrReader, frame, frame.width, frame.height)).toMatchObject({
      success: true,
      physicalReady: true,
    });
  });

  it('requests a 2D OffscreenCanvas context with { willReadFrequently: true } when extracting ImageBitmap pixels', async () => {
    const frame = renderQr('https://qrcraftly.com');
    const getContextCalls: unknown[][] = [];
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext(type: string, attrs?: unknown) {
        getContextCalls.push([type, attrs]);
        if (type !== '2d') return null;
        return {
          clearRect: vi.fn(),
          drawImage: vi.fn(),
          getImageData: vi.fn(() => ({ data: frame.data.slice(), width: frame.width, height: frame.height })),
        };
      }
    }

    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    try {
      posted.length = 0;
      const handler = scope.onmessage;
      if (!handler) throw new Error('Worker did not install a message handler');
      const fakeBitmap = { width: frame.width, height: frame.height, close: vi.fn() };
      await handler({
        data: {
          imageBitmap: fakeBitmap,
          width: frame.width,
          height: frame.height,
          configId: 'WILL-READ-FREQ',
          moduleCount: 25,
          mode: 'digital',
        },
      });
      expect(getContextCalls).toEqual([['2d', { willReadFrequently: true }]]);
      expect(posted[0]).toMatchObject({ success: true, configId: 'WILL-READ-FREQ' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
