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

/**
 * CI drift-prevention contract for the default URL baseline short-circuit.
 * Renders `DEFAULT_CONFIG` at preview resolution with the real QR encoder, enables the Rust
 * `optical-sim` print kernel, and runs `performScannabilityCheck` / `evaluateScannability`
 * with the real `qr-decode` reader. Fails CI if `DEFAULT_CONFIG` ever stops returning
 * `physical-pass` with score 100 and zero warnings.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { enablePrintKernel } from '@/packages/scannability/lib/opticalSimKernel';
import { resetPrintKernelForTests } from '@/packages/scannability/lib/printKernel';
import { evaluateScannability, performScannabilityCheck, type PixelFrame } from '@/packages/scannability/checker';
import { isVerifiedDefaultBaseline } from '@/components/generator/decisions';
import { qrEncoder } from '../fixtures/qrEncoder';
import { qrReader } from '../fixtures/qrReader';

const PREVIEW_SIZE = 512;

function renderDefaultBaselineFrame(): { frame: PixelFrame; moduleCount: number } {
  const { modules } = qrEncoder.create(DEFAULT_CONFIG.value, {
    errorCorrectionLevel: DEFAULT_CONFIG.errorCorrectionLevel,
  });
  const moduleCount = modules.size;
  const quietZone = DEFAULT_CONFIG.quietZoneModules ?? 4;
  const totalModules = moduleCount + 2 * quietZone;
  const cell = PREVIEW_SIZE / totalModules;
  const data = new Uint8ClampedArray(PREVIEW_SIZE * PREVIEW_SIZE * 4).fill(255);

  for (let y = 0; y < PREVIEW_SIZE; y++) {
    for (let x = 0; x < PREVIEW_SIZE; x++) {
      const row = Math.floor(y / cell - quietZone);
      const col = Math.floor(x / cell - quietZone);
      const idx = (y * PREVIEW_SIZE + x) * 4;
      if (row >= 0 && col >= 0 && row < moduleCount && col < moduleCount && modules.get(row, col)) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
      }
      data[idx + 3] = 255;
    }
  }

  return { frame: { data, width: PREVIEW_SIZE, height: PREVIEW_SIZE }, moduleCount };
}

describe('DEFAULT_CONFIG scannability baseline contract', () => {
  afterEach(() => resetPrintKernelForTests());

  it('passes full digital and Rust optical-sim print checks with physical-pass, score 100, and zero warnings', async () => {
    expect(isVerifiedDefaultBaseline(DEFAULT_CONFIG)).toBe(true);
    await expect(enablePrintKernel()).resolves.toBe(true);

    const { frame, moduleCount } = renderDefaultBaselineFrame();
    const check = performScannabilityCheck(
      qrReader,
      frame,
      frame.width,
      frame.height,
      moduleCount,
      DEFAULT_CONFIG.quietZoneModules,
    );
    expect(check).toMatchObject({
      success: true,
      physicalReady: true,
      localContrastViolations: 0,
    });

    const assessment = evaluateScannability(qrReader, frame, DEFAULT_CONFIG, moduleCount);
    expect(assessment.status).toBe('physical-pass');
    expect(assessment.exportRisk).toBe('safe');
    expect(assessment.health.score).toBe(100);
    expect(assessment.health.warnings).toEqual([]);
    expect(assessment.health.criticalWarnings ?? []).toEqual([]);
  });
});
