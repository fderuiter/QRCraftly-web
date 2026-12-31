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
import { WasmInstance, WasmModuleError } from '@/packages/wasm-runtime';
import { enablePrintKernel, loadPrintKernel } from '../lib/opticalSimKernel';
import { simulatePrint, type PixelFrame, type PrintPlacement } from '../lib/opticalSimulation';
import { installPrintKernel, invalidatePrintKernel, resetPrintKernelForTests, runPrintSimulation } from '../lib/printKernel';

function makeSampleFrame(): { frame: PixelFrame; placement: PrintPlacement } {
  const width = 64;
  const height = 64;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 16; y < 48; y++) {
    for (let x = 16; x < 48; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = 0;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
    }
  }
  return {
    frame: { data, width, height },
    placement: {
      version: 1,
      corners: [
        { x: 16, y: 16 },
        { x: 48, y: 16 },
        { x: 48, y: 48 },
        { x: 16, y: 48 },
      ],
    },
  };
}

describe('scannability print kernel trap recovery', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetPrintKernelForTests();
  });

  it('evicts the cached kernel on fatal WASM errors, falls back to simulatePrint, and reloads cleanly without stale eviction', async () => {
    const { frame, placement } = makeSampleFrame();
    const reference = simulatePrint(frame, placement);

    await expect(enablePrintKernel()).resolves.toBe(true);
    const first = await loadPrintKernel();

    // Non-fatal status error (version 0 refused) does not clear the cached kernel or loader.
    expect(() => runPrintSimulation(frame, { ...placement, version: 0 })).toThrow(WasmModuleError);
    expect(await loadPrintKernel()).toBe(first);

    // WasmModuleError('memory') evicts both the installed kernel and the singleton loader.
    const oomSpy = vi.spyOn(WasmInstance.prototype, 'alloc').mockImplementationOnce(() => {
      throw new WasmModuleError('memory', 'Simulated OOM');
    });
    expect(() => runPrintSimulation(frame, placement)).toThrow(WasmModuleError);
    oomSpy.mockRestore();

    // Subsequent runPrintSimulation falls back to TypeScript simulatePrint (no WASM alloc).
    const fallbackAllocSpy = vi.spyOn(WasmInstance.prototype, 'alloc');
    const fallbackResult = runPrintSimulation(frame, placement);
    expect(fallbackAllocSpy).not.toHaveBeenCalled();
    expect(fallbackResult.data).toEqual(reference.data);
    fallbackAllocSpy.mockRestore();

    // enablePrintKernel reloads a fresh PrintKernel instance.
    await expect(enablePrintKernel()).resolves.toBe(true);
    const second = await loadPrintKernel();
    expect(second).not.toBe(first);

    // A stale trap on the previously discarded kernel must not evict the newer active kernel.
    const staleTrapSpy = vi.spyOn(WasmInstance.prototype, 'alloc').mockImplementationOnce(() => {
      throw new WasmModuleError('trap', 'Stale print kernel trap');
    });
    expect(() => first(frame, placement)).toThrow(WasmModuleError);
    staleTrapSpy.mockRestore();
    expect(await loadPrintKernel()).toBe(second);

    const activeAllocSpy = vi.spyOn(WasmInstance.prototype, 'alloc');
    const activeResult = runPrintSimulation(frame, placement);
    expect(activeAllocSpy).toHaveBeenCalled();
    expect(activeResult.data).toEqual(reference.data);
    activeAllocSpy.mockRestore();

    // WasmModuleError('trap') on the active kernel evicts it and falls back to simulatePrint.
    const activeTrapSpy = vi.spyOn(WasmInstance.prototype, 'alloc').mockImplementationOnce(() => {
      throw new WasmModuleError('trap', 'Active print kernel trap');
    });
    expect(() => runPrintSimulation(frame, placement)).toThrow(WasmModuleError);
    activeTrapSpy.mockRestore();

    const afterTrapAllocSpy = vi.spyOn(WasmInstance.prototype, 'alloc');
    expect(runPrintSimulation(frame, placement).data).toEqual(reference.data);
    expect(afterTrapAllocSpy).not.toHaveBeenCalled();
    afterTrapAllocSpy.mockRestore();

    await expect(enablePrintKernel()).resolves.toBe(true);
    const third = await loadPrintKernel();
    expect(third).not.toBe(second);

    // WebAssembly.RuntimeError on the active kernel also evicts it and allows reload.
    const runtimeErrorSpy = vi.spyOn(WasmInstance.prototype, 'alloc').mockImplementationOnce(() => {
      throw new WebAssembly.RuntimeError('unreachable');
    });
    expect(() => runPrintSimulation(frame, placement)).toThrow(WebAssembly.RuntimeError);
    runtimeErrorSpy.mockRestore();

    await expect(enablePrintKernel()).resolves.toBe(true);
    const fourth = await loadPrintKernel();
    expect(fourth).not.toBe(third);
    expect(runPrintSimulation(frame, placement).data).toEqual(reference.data);
  });

  it('invalidatePrintKernel clears the active kernel only when expected matches (or is omitted)', async () => {
    const { frame, placement } = makeSampleFrame();
    const customSpy = vi.fn((f: PixelFrame, p: PrintPlacement) => simulatePrint(f, p));
    const otherKernel = vi.fn((f: PixelFrame, p: PrintPlacement) => simulatePrint(f, p));

    await expect(installPrintKernel(() => Promise.resolve(customSpy))).resolves.toBe(true);
    runPrintSimulation(frame, placement);
    expect(customSpy).toHaveBeenCalledTimes(1);

    // Mismatched expected kernel does not clear the active kernel.
    invalidatePrintKernel(otherKernel);
    runPrintSimulation(frame, placement);
    expect(customSpy).toHaveBeenCalledTimes(2);

    // Matching expected kernel clears it so runPrintSimulation falls back to simulatePrint.
    invalidatePrintKernel(customSpy);
    runPrintSimulation(frame, placement);
    expect(customSpy).toHaveBeenCalledTimes(2);

    // Re-installing loads again cleanly.
    const reloadedSpy = vi.fn((f: PixelFrame, p: PrintPlacement) => simulatePrint(f, p));
    await expect(installPrintKernel(() => Promise.resolve(reloadedSpy))).resolves.toBe(true);
    runPrintSimulation(frame, placement);
    expect(reloadedSpy).toHaveBeenCalledTimes(1);

    // Omitting expected clears unconditionally.
    invalidatePrintKernel();
    runPrintSimulation(frame, placement);
    expect(reloadedSpy).toHaveBeenCalledTimes(1);
  });
});
