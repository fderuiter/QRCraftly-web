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

const instantiateSpy = vi.fn<
  (mod: WebAssembly.Module) => Promise<import('@/packages/wasm-runtime').WasmInstance>
>();

vi.mock('@/packages/wasm-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/wasm-runtime')>();
  return {
    ...actual,
    instantiateWasm: (mod: WebAssembly.Module) => instantiateSpy(mod),
  };
});

describe('excelWasm trap recovery', () => {
  beforeEach(() => {
    vi.resetModules();
    instantiateSpy.mockReset();
  });

  it('discards and re-instantiates the WASM instance after a trap', async () => {
    const actual = await vi.importActual<typeof import('@/packages/wasm-runtime')>('@/packages/wasm-runtime');
    let callCount = 0;

    instantiateSpy.mockImplementation(async (mod) => {
      callCount += 1;
      const instance = await actual.instantiateWasm(mod);
      if (callCount === 1) {
        vi.spyOn(instance, 'withBytes').mockImplementationOnce(() => {
          throw new actual.WasmModuleError('trap', 'excel_parse_to_csv trapped.');
        });
      }
      return instance;
    });

    const { parseExcelToCsv } = await import('../index');
    const html = new TextEncoder().encode('<table><tr><td>recovered</td></tr></table>');

    await expect(parseExcelToCsv(html)).rejects.toMatchObject({
      name: 'WasmModuleError',
      kind: 'trap',
    });

    const csv = await parseExcelToCsv(html);
    expect(csv).toBe('recovered');
    expect(instantiateSpy).toHaveBeenCalledTimes(2);
  });

  it('keeps the cached WASM instance when a non-trap error occurs', async () => {
    const actual = await vi.importActual<typeof import('@/packages/wasm-runtime')>('@/packages/wasm-runtime');

    instantiateSpy.mockImplementation(async (mod) => {
      const instance = await actual.instantiateWasm(mod);
      vi.spyOn(instance, 'withBytes').mockImplementationOnce(() => {
        throw new actual.WasmModuleError('status', 'excel_parse_to_csv failed: bad input.', { status: 1 });
      });
      return instance;
    });

    const { parseExcelToCsv } = await import('../index');
    const html = new TextEncoder().encode('<table><tr><td>healthy</td></tr></table>');

    await expect(parseExcelToCsv(html)).rejects.toMatchObject({
      name: 'WasmModuleError',
      kind: 'status',
    });

    const csv = await parseExcelToCsv(html);
    expect(csv).toBe('healthy');
    expect(instantiateSpy).toHaveBeenCalledTimes(1);
  });
});
