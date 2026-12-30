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
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isModemRequired } from '../../../../scripts/utils/rustWorkspace.js';
import {
  ABI_VERSION,
  WASM_STATUS,
  WasmModuleError,
  checkStatus,
  clearWasmCache,
  compileWasmBytes,
  compileWasmFileSync,
  compileWasmUrl,
  createWasmSingletonLoader,
  instantiateWasm,
  instantiateWasmSync,
  isFatalWasmError,
  resolveSameOrigin,
  wasmModuleUrl,
} from '../index';
import { pathToFileURL } from 'url';

const here = import.meta.dirname;
const selftestBytes = new Uint8Array(fs.readFileSync(path.resolve(here, '../../../wasm/selftest.wasm')));
const ORIGIN = 'https://qrcraftly.com/scanner';

async function loadSelftest() {
  return instantiateWasm(await compileWasmBytes(selftestBytes));
}

function wasmResponse(contentType: string): Response {
  return new Response(selftestBytes, { status: 200, headers: { 'content-type': contentType } });
}

/** The smallest valid module (no imports, no exports). */
const EMPTY_MODULE = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

/** A module that imports env.f and exports nothing else. */
const IMPORTING_MODULE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x04, 0x01, 0x60, 0x00, 0x00, 0x02, 0x09, 0x01, 0x03, 0x65,
  0x6e, 0x76, 0x01, 0x66, 0x00, 0x00,
]);

afterEach(() => {
  clearWasmCache();
});

describe('the self-test module through the loader', () => {
  it('speaks the loader ABI and computes CRC-32 over copied-in bytes', async () => {
    const wasm = await loadSelftest();
    expect(wasm.fn('abi_version')()).toBe(ABI_VERSION);
    const crc = wasm.withBytes(new TextEncoder().encode('123456789'), (ptr, len) => wasm.fn('selftest_crc32')(ptr, len));
    expect(crc >>> 0).toBe(0xcbf43926);
  });

  it('reads results out and reports status codes as typed errors', async () => {
    const wasm = await loadSelftest();
    const scale = wasm.fn('selftest_scale');
    const input = new Uint8Array([0, 1, 2, 0x80]);
    const out = wasm.withBytes(input, (inPtr, len) =>
      wasm.withOutput(len, (outPtr, outLen) => checkStatus(scale(inPtr, len, 2, outPtr, outLen), 'selftest_scale')),
    );
    expect(Array.from(out)).toEqual([0, 2, 4, 0x1d]);

    expect(() =>
      wasm.withBytes(input, (inPtr, len) =>
        wasm.withOutput(len, (outPtr, outLen) => checkStatus(scale(inPtr, len, 0, outPtr, outLen), 'selftest_scale')),
      ),
    ).toThrow(expect.objectContaining({ kind: 'status', status: WASM_STATUS.BAD_INPUT }));
  });

  it('turns a trap into a typed error and keeps working afterwards', async () => {
    const wasm = await loadSelftest();
    expect(() => wasm.fn('selftest_trap')()).toThrow(expect.objectContaining({ kind: 'trap' }));
    expect(wasm.fn('selftest_gf_mul')(2, 0x80)).toBe(0x1d);
  });

  it('frees input even when the callback throws, so memory is reused', async () => {
    const wasm = await loadSelftest();
    const first = wasm.alloc(16);
    wasm.free(first, 16);
    expect(() =>
      wasm.withBytes(new Uint8Array(16), () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(wasm.alloc(16)).toBe(first);
  });

  it('keeps reads valid when a large allocation grows memory', async () => {
    const wasm = await loadSelftest();
    const before = wasm.memory.buffer.byteLength;
    const big = new Uint8Array(4 * 65536).fill(7);
    const crc = wasm.withBytes(big, (ptr, len) => {
      expect(wasm.read(ptr + len - 1, 1)[0]).toBe(7);
      return wasm.fn('selftest_crc32')(ptr, len);
    });
    expect(wasm.memory.buffer.byteLength).toBeGreaterThan(before);
    expect(crc).not.toBe(0);
  });

  it('rejects missing exports and modules that do not follow the ABI', async () => {
    const wasm = await loadSelftest();
    expect(() => wasm.fn('nope')).toThrow(expect.objectContaining({ kind: 'abi' }));
    await expect(instantiateWasm(await compileWasmBytes(EMPTY_MODULE))).rejects.toMatchObject({ kind: 'abi' });
    await expect(instantiateWasm(await compileWasmBytes(IMPORTING_MODULE))).rejects.toMatchObject({ kind: 'abi' });
  });

  it('reports bytes that are not WebAssembly as a compile error', async () => {
    await expect(compileWasmBytes(new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(WasmModuleError);
  });
});

describe('fetching modules', () => {
  it('only loads from the page origin', () => {
    expect(resolveSameOrigin('/assets/selftest.wasm', ORIGIN).href).toBe('https://qrcraftly.com/assets/selftest.wasm');
    expect(() => resolveSameOrigin('https://cdn.example.com/x.wasm', ORIGIN)).toThrow(
      expect.objectContaining({ kind: 'origin' }),
    );
    expect(() => resolveSameOrigin('/x.wasm', undefined)).toThrow(expect.objectContaining({ kind: 'origin' }));
  });

  it('compiles a streamed response once and serves later calls from the cache', async () => {
    const fetchImpl = vi.fn(async () => wasmResponse('application/wasm'));
    const first = await compileWasmUrl('/assets/selftest.wasm', { base: ORIGIN, fetchImpl });
    const second = await compileWasmUrl('/assets/selftest.wasm', { base: ORIGIN, fetchImpl });
    expect(second).toBe(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await instantiateWasm(first)).fn('selftest_gf_mul')(3, 3)).toBe(5);
  });

  it('falls back to compiling bytes when the server sends another content type', async () => {
    const fetchImpl = vi.fn(async () => wasmResponse('application/octet-stream'));
    const module = await compileWasmUrl('/assets/selftest.wasm', { base: ORIGIN, fetchImpl });
    expect(WebAssembly.Module.exports(module).map((e) => e.name)).toContain('selftest_crc32');
  });

  it('does not cache a failed load', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('missing', { status: 404 }))
      .mockResolvedValueOnce(wasmResponse('application/wasm'));
    await expect(compileWasmUrl('/assets/selftest.wasm', { base: ORIGIN, fetchImpl })).rejects.toMatchObject({
      kind: 'load',
    });
    await expect(compileWasmUrl('/assets/selftest.wasm', { base: ORIGIN, fetchImpl })).resolves.toBeInstanceOf(
      WebAssembly.Module,
    );
  });

  it('reports a streamed response that is not WebAssembly as a compile error', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'application/wasm' } }),
    );
    await expect(compileWasmUrl('/assets/bad.wasm', { base: ORIGIN, fetchImpl })).rejects.toMatchObject({
      kind: 'compile',
    });
  });

  it('names the data-too-long status', () => {
    expect(() => checkStatus(WASM_STATUS.DATA_TOO_LONG, 'qr_encode')).toThrow('qr_encode failed: data too long.');
  });

  it('instantiates synchronously for workers and Node, refusing imports', () => {
    const instance = instantiateWasmSync(new WebAssembly.Module(selftestBytes));
    expect(instance.fn('abi_version')()).toBe(ABI_VERSION);
    expect(() => instantiateWasmSync(new WebAssembly.Module(IMPORTING_MODULE))).toThrow(WasmModuleError);
  });

  it('reads a file: URL from disk under Node, once, without fetching', async () => {
    const fetchImpl = vi.fn();
    const url = pathToFileURL(path.resolve(here, '../../../wasm/selftest.wasm'));
    const module = await compileWasmUrl(url, { fetchImpl });
    expect(await compileWasmUrl(url.href, { fetchImpl })).toBe(module);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await instantiateWasm(module)).fn('abi_version')()).toBe(ABI_VERSION);
  });

  it('reports a missing file and does not cache the failure', async () => {
    const url = pathToFileURL(path.resolve(here, 'missing.wasm'));
    await expect(compileWasmUrl(url)).rejects.toThrow();
    await expect(compileWasmUrl(url)).rejects.toThrow();
  });
});

describe('module URLs (#1598)', () => {
  const built = new URL('https://qrcraftly.com/assets/static/selftest.abc123.wasm');

  it('reads the module from src/wasm when run from source', () => {
    const url = wasmModuleUrl(built, 'selftest.wasm');
    expect(url.protocol).toBe('file:');
    expect(fileURLToPath(url)).toBe(path.resolve(here, '../../../wasm/selftest.wasm'));
  });

  it('every module file it names exists in src/wasm', () => {
    const modemRequired = isModemRequired();
    const hasModem = fs.existsSync(wasmModuleUrl(built, 'modem.wasm'));
    const modules = ['qr-encode', 'qr-decode', 'fountain-bcur', 'prism-fec', 'excel-parse'];
    if (modemRequired || hasModem) modules.push('modem');
    for (const name of modules) {
      expect(fs.existsSync(wasmModuleUrl(built, `${name}.wasm`))).toBe(true);
    }
  });

  it('compiles a file: URL synchronously and returns null for anything else', () => {
    const module = compileWasmFileSync(wasmModuleUrl(built, 'selftest.wasm'));
    expect(module).toBeInstanceOf(WebAssembly.Module);
    expect(compileWasmFileSync(built)).toBeNull();
    expect(compileWasmFileSync(pathToFileURL(path.resolve(here, 'missing.wasm')))).toBeNull();
  });
});

describe('isFatalWasmError', () => {
  it('returns true for WebAssembly.RuntimeError and trap or memory WasmModuleError', () => {
    expect(isFatalWasmError(new WebAssembly.RuntimeError('unreachable'))).toBe(true);
    expect(isFatalWasmError(new WasmModuleError('trap', 'fn trapped'))).toBe(true);
    expect(isFatalWasmError(new WasmModuleError('memory', 'OOM'))).toBe(true);
  });

  it('returns false for non-fatal WasmModuleError kinds and other values', () => {
    expect(isFatalWasmError(new WasmModuleError('status', 'bad input', { status: WASM_STATUS.BAD_INPUT }))).toBe(false);
    expect(isFatalWasmError(new WasmModuleError('load', 'not loaded'))).toBe(false);
    expect(isFatalWasmError(new WasmModuleError('compile', 'bad bytes'))).toBe(false);
    expect(isFatalWasmError(new WasmModuleError('abi', 'bad abi'))).toBe(false);
    expect(isFatalWasmError(new WasmModuleError('origin', 'bad origin'))).toBe(false);
    expect(isFatalWasmError(new Error('plain error'))).toBe(false);
    expect(isFatalWasmError(null)).toBe(false);
    expect(isFatalWasmError(undefined)).toBe(false);
    expect(isFatalWasmError('trap')).toBe(false);
  });
});

describe('createWasmSingletonLoader', () => {
  it('caches one load promise across concurrent and sequential calls', async () => {
    let calls = 0;
    const loader = createWasmSingletonLoader(async () => ({ id: ++calls }));

    const [a, b] = await Promise.all([loader.load(), loader.load()]);
    const c = await loader.load();

    expect(a).toEqual({ id: 1 });
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(calls).toBe(1);
  });

  it('clears failed loads (async rejection and sync throw) so later calls can retry', async () => {
    let attempt = 0;
    const loader = createWasmSingletonLoader(() => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('sync failure');
      }
      if (attempt === 2) {
        return Promise.reject(new WasmModuleError('load', 'async failure'));
      }
      return Promise.resolve({ attempt });
    });

    await expect(loader.load()).rejects.toThrow('sync failure');
    await expect(loader.load()).rejects.toMatchObject({ kind: 'load' });
    await expect(loader.load()).resolves.toEqual({ attempt: 3 });
    expect(attempt).toBe(3);
  });

  it('evicts the cached instance on invalidate and guards against stale invalidation', async () => {
    let calls = 0;
    const loader = createWasmSingletonLoader((invalidate) =>
      Promise.resolve({ id: ++calls, invalidate }),
    );

    const first = await loader.load();
    expect(first.id).toBe(1);

    // Invalidating the active load clears the cache and returns true.
    expect(first.invalidate()).toBe(true);
    const second = await loader.load();
    expect(second.id).toBe(2);
    expect(second).not.toBe(first);

    // A stale invalidation from the discarded load must not clear the newer singleton.
    expect(first.invalidate()).toBe(false);
    expect(await loader.load()).toBe(second);

    // Invalidating the active second load clears it again.
    expect(second.invalidate()).toBe(true);
    const third = await loader.load();
    expect(third.id).toBe(3);
  });

  it('supports reset for tests and prevents a pre-reset rejection from clearing a newer load', async () => {
    let rejectFirst: ((reason: unknown) => void) | undefined;
    let calls = 0;
    const loader = createWasmSingletonLoader<{ id: number; arg?: string }, [arg?: string]>((_invalidate, arg) => {
      calls += 1;
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve({ id: calls, arg });
    });

    const firstPromise = loader.load('first');
    loader.reset();
    const second = await loader.load('second');
    expect(second).toEqual({ id: 2, arg: 'second' });

    // Rejecting the pre-reset load must not clear the newer cached singleton.
    rejectFirst?.(new Error('stale load failed'));
    await expect(firstPromise).rejects.toThrow('stale load failed');
    expect(await loader.load('ignored')).toBe(second);

    // Resetting clears the active cache so the next load creates a fresh instance.
    loader.reset();
    const third = await loader.load('third');
    expect(third).toEqual({ id: 3, arg: 'third' });
  });
});
