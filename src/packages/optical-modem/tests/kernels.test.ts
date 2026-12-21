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
import { WasmInstance, WasmModuleError, compileWasmUrl, instantiateWasm, wasmModuleUrl } from '@/packages/wasm-runtime';
import { ModemKernels, loadModemKernels, modemKernels } from '../lib/kernels';

const MODEM_WASM_URL = new URL('../../../wasm/modem.wasm', import.meta.url);

function expectWasmErrorKind(run: () => unknown, kind: WasmModuleError['kind']): void {
  try {
    run();
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(WasmModuleError);
    if (error instanceof WasmModuleError) {
      expect(error.kind).toBe(kind);
    }
    return;
  }
  throw new Error(`expected WasmModuleError('${kind}')`);
}

describe('optical-modem kernels singleton recovery', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resets the cached singleton after WASM trap or memory errors without clearing a newer load', async () => {
    const faults = new WeakMap<WasmInstance, () => unknown>();
    const instances: WasmInstance[] = [];
    const originalFn = WasmInstance.prototype.fn;

    vi.spyOn(WasmInstance.prototype, 'fn').mockImplementation(function (this: WasmInstance, name: string) {
      if (!instances.includes(this)) {
        instances.push(this);
      }
      const target = originalFn.call(this, name);
      if (name !== 'modem_rs_encode') return target;
      return (...args: number[]): number => {
        const nextFault = faults.get(this);
        if (nextFault) {
          faults.delete(this);
          throw nextFault();
        }
        return target(...args);
      };
    });

    await loadModemKernels();
    const first = modemKernels();
    const firstInstance = instances[instances.length - 1];
    expect(first.rsEncode(Uint8Array.of(1, 2, 3), 4)).toHaveLength(7);

    // Non-fatal status errors do not clear the cached singleton.
    expectWasmErrorKind(() => first.setImage({ data: new Uint8ClampedArray(0), width: 0, height: 0 }), 'status');
    expect(modemKernels()).toBe(first);

    // WasmModuleError('memory') clears both kernels and loading so a later load creates a fresh instance.
    faults.set(firstInstance, () => new WasmModuleError('memory', 'Simulated OOM'));
    expectWasmErrorKind(() => first.rsEncode(Uint8Array.of(1, 2, 3), 4), 'memory');
    expectWasmErrorKind(() => modemKernels(), 'load');

    await loadModemKernels();
    const second = modemKernels();
    const secondInstance = instances[instances.length - 1];
    expect(second).not.toBe(first);
    expect(secondInstance).not.toBe(firstInstance);
    expect(second.rsEncode(Uint8Array.of(1, 2, 3), 4)).toHaveLength(7);

    // A stale trap on the previously discarded ModemKernels must not clear the newer singleton.
    faults.set(firstInstance, () => new WasmModuleError('trap', 'Stale instance trap'));
    expectWasmErrorKind(() => first.rsEncode(Uint8Array.of(1, 2, 3), 4), 'trap');
    expect(modemKernels()).toBe(second);

    // WasmModuleError('trap') on the active singleton resets it.
    faults.set(secondInstance, () => new WasmModuleError('trap', 'Active instance trap'));
    expectWasmErrorKind(() => second.rsEncode(Uint8Array.of(1, 2, 3), 4), 'trap');
    expectWasmErrorKind(() => modemKernels(), 'load');

    await loadModemKernels();
    const third = modemKernels();
    const thirdInstance = instances[instances.length - 1];
    expect(third).not.toBe(second);
    expect(third.rsEncode(Uint8Array.of(1, 2, 3), 4)).toHaveLength(7);

    // WebAssembly.RuntimeError on the active singleton resets it.
    faults.set(thirdInstance, () => new WebAssembly.RuntimeError('unreachable'));
    expect(() => third.rsEncode(Uint8Array.of(1, 2, 3), 4)).toThrow(WebAssembly.RuntimeError);
    expectWasmErrorKind(() => modemKernels(), 'load');

    await loadModemKernels();
    const fourth = modemKernels();
    expect(fourth).not.toBe(third);
    expect(fourth.rsEncode(Uint8Array.of(1, 2, 3), 4)).toHaveLength(7);
  });

  it('keeps direct new ModemKernels(instance) usage independent of the cached singleton', async () => {
    await loadModemKernels();
    const cached = modemKernels();

    const mod = await compileWasmUrl(wasmModuleUrl(MODEM_WASM_URL, 'modem.wasm'));
    const instance = await instantiateWasm(mod);
    const originalFn = instance.fn.bind(instance);
    vi.spyOn(instance, 'fn').mockImplementation((name: string) => {
      const target = originalFn(name);
      if (name !== 'modem_rs_encode') return target;
      return (): number => {
        throw new WasmModuleError('trap', 'Direct instance trap');
      };
    });

    const direct = new ModemKernels(instance);
    expectWasmErrorKind(() => direct.rsEncode(Uint8Array.of(1, 2, 3), 4), 'trap');
    expect(modemKernels()).toBe(cached);
  });
});
