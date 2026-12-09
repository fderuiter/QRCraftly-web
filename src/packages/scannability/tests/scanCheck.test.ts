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

import { afterEach, describe, expect, it, vi } from 'vitest';

const { performScannabilityCheck, loadQrReader, enablePrintKernel } = vi.hoisted(() => ({
  performScannabilityCheck: vi.fn(),
  loadQrReader: vi.fn(),
  enablePrintKernel: vi.fn().mockResolvedValue(true),
}));

vi.mock('../checker', () => ({ performScannabilityCheck }));
vi.mock('@/packages/qr-decode', () => ({ loadQrReader }));
vi.mock('../lib/opticalSimKernel', () => ({ enablePrintKernel }));

import { isCanvasScannable, isFrameScannable, warmScanCheck } from '../scan';
import { createScannabilityEvaluator } from '../index';
import { DEFAULT_CONFIG } from '@/packages/core/config';

const frame = { imageData: { data: new Uint8ClampedArray(4), width: 1, height: 1 } as ImageData, width: 1, height: 1, moduleCount: 21 };

afterEach(() => {
  vi.clearAllMocks();
});

describe('the shared scan check (#1600)', () => {
  it('retries the reader after a failed load, then loads it once in digital mode without enablePrintKernel', async () => {
    loadQrReader.mockRejectedValueOnce(new Error('offline'));
    await expect(warmScanCheck()).rejects.toThrow('offline');
    expect(enablePrintKernel).not.toHaveBeenCalled();

    const reader = { read: vi.fn() };
    loadQrReader.mockResolvedValue(reader);
    performScannabilityCheck.mockReturnValue({ success: true, physicalReady: false });
    await expect(isFrameScannable(frame)).resolves.toBe(true);
    await expect(isFrameScannable(frame)).resolves.toBe(true);
    expect(loadQrReader).toHaveBeenCalledTimes(2);
    expect(enablePrintKernel).not.toHaveBeenCalled();
    expect(performScannabilityCheck).toHaveBeenCalledWith(reader, { data: frame.imageData.data, width: 1, height: 1 }, 1, 1, 21, undefined, 'digital');
  });

  it('reports a failing frame without calling enablePrintKernel', async () => {
    performScannabilityCheck.mockReturnValue({ success: false, physicalReady: false });
    await expect(isFrameScannable(frame)).resolves.toBe(false);
    expect(enablePrintKernel).not.toHaveBeenCalled();
  });

  it('fails a canvas without a 2D context and checks one with it in digital mode', async () => {
    const blank = { getContext: () => null, width: 1, height: 1 } as unknown as HTMLCanvasElement;
    await expect(isCanvasScannable(blank)).resolves.toBe(false);

    const imageData = frame.imageData;
    const canvas = { getContext: () => ({ getImageData: () => imageData }), width: 1, height: 1 } as unknown as HTMLCanvasElement;
    performScannabilityCheck.mockReturnValue({ success: true, physicalReady: false });
    await expect(isCanvasScannable(canvas)).resolves.toBe(true);
    expect(enablePrintKernel).not.toHaveBeenCalled();
    expect(performScannabilityCheck).toHaveBeenCalledWith(expect.anything(), { data: imageData.data, width: 1, height: 1 }, 1, 1, undefined, undefined, 'digital');
  });

  it('loads enablePrintKernel and runs full mode for the main-thread evaluator fallback', async () => {
    const reader = { read: vi.fn() };
    loadQrReader.mockResolvedValue(reader);
    performScannabilityCheck.mockReturnValue({ success: true, physicalReady: true, localContrastViolations: 0, minLocalContrast: 21 });

    const evaluator = createScannabilityEvaluator({ config: DEFAULT_CONFIG, createWorker: () => null });
    evaluator.check({ imageData: { data: frame.imageData.data, width: 1, height: 1 }, moduleCount: 21 });
    await vi.waitFor(() => {
      expect(evaluator.getAssessment().status).toBe('physical-pass');
    });

    expect(enablePrintKernel).toHaveBeenCalledTimes(1);
    expect(performScannabilityCheck).toHaveBeenCalledWith(reader, { data: frame.imageData.data, width: 1, height: 1 }, 1, 1, 21, 4);
    evaluator.destroy();
  });
});
