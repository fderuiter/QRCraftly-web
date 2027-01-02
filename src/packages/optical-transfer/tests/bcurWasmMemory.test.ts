/*
 * The WebAssembly BC-UR decoder reuses the memory each frame frees (#1611). Its handle lives for
 * the whole transfer, and the old bump allocator only rewound once nothing was live, so every frame
 * added to linear memory. This drives the committed module directly and measures memory_size.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { instantiateWasmSync, type WasmInstance } from '@/packages/wasm-runtime';
import { BcUrDecoder, BcUrEncoder } from '../bcur';
import * as wasmKernel from '../lib/fountain/wasmKernel';

function instantiate(): WasmInstance {
  const bytes = readFileSync(new URL('../../../wasm/fountain-bcur.wasm', import.meta.url));
  return instantiateWasmSync(new WebAssembly.Module(bytes));
}

describe('WebAssembly BC-UR decoder memory (#1611)', () => {
  it('stays flat over 10,000 frames while the decoder handle is alive', () => {
    const wasm = instantiate();
    const encoder = BcUrEncoder.forBytes(new Uint8Array(20_000).map((_, i) => i * 7), 100);
    // 100 of the 200 plain parts, sent over and over: the transfer never completes, so the
    // handle and everything it holds stay live for the whole run.
    const frames = Array.from({ length: 100 }, () => new TextEncoder().encode(encoder.nextPart()));
    const handle = wasm.fn('bcur_decoder_new')();
    const ingestStr = wasm.fn('bcur_decoder_ingest_str');
    // withBytes allocates the frame, calls in and frees it, as the decoder wrapper does.
    const ingest = (frame: Uint8Array) => wasm.withBytes(frame, (ptr, len) => ingestStr(handle, ptr, len));

    for (let i = 0; i < 100; i++) expect(ingest(frames[i])).toBe(1);
    const after100 = wasm.memory.buffer.byteLength;
    for (let i = 100; i < 10_000; i++) expect(ingest(frames[i % 100])).toBe(1);
    const after10k = wasm.memory.buffer.byteLength;

    expect(after10k).toBeLessThanOrEqual(after100 * 2);
    wasm.fn('bcur_decoder_free')(handle);
  });

  it('reuses module-level TextEncoder and TextDecoder instances across BC-UR frames', () => {
    const payload = new Uint8Array(600).map((_, i) => (i * 13) & 0xff);
    const encoder = BcUrEncoder.forBytes(payload, 100);
    const parts = Array.from({ length: 10 }, () => encoder.nextPart());
    const decoder = new BcUrDecoder();

    const OriginalEncoder = globalThis.TextEncoder;
    const OriginalDecoder = globalThis.TextDecoder;
    let encoderConstructions = 0;
    let decoderConstructions = 0;

    class CountingTextEncoder extends OriginalEncoder {
      constructor() {
        super();
        encoderConstructions += 1;
      }
    }
    class CountingTextDecoder extends OriginalDecoder {
      constructor(...args: ConstructorParameters<typeof OriginalDecoder>) {
        super(...args);
        decoderConstructions += 1;
      }
    }

    globalThis.TextEncoder = CountingTextEncoder;
    globalThis.TextDecoder = CountingTextDecoder;
    try {
      let sawProgress = false;
      let lastResult: ReturnType<BcUrDecoder['ingest']> | undefined;
      for (const part of parts) {
        lastResult = decoder.ingest(part);
        if (lastResult.status === 'progress') sawProgress = true;
        if (lastResult.status === 'complete') break;
      }
      expect(sawProgress).toBe(true);
      expect(lastResult?.status).toBe('complete');
      if (lastResult?.status === 'complete' && lastResult.result.content.kind === 'file') {
        expect(lastResult.result.content.bytes).toEqual(payload);
      }
      expect(encoderConstructions).toBe(0);
      expect(decoderConstructions).toBe(0);
    } finally {
      globalThis.TextEncoder = OriginalEncoder;
      globalThis.TextDecoder = OriginalDecoder;
    }
  });

  it('completes an in-progress JS stream without resetting when WASM finishes loading mid-stream, then adopts WASM after reset()', () => {
    const payload = new Uint8Array(600).map((_, i) => (i * 29 + 5) & 0xff);
    const encoder = BcUrEncoder.forBytes(payload, 100);
    const parts = Array.from({ length: 12 }, () => encoder.nextPart());

    const compiled = wasmKernel.getFountainBcurModuleSync();
    expect(compiled).not.toBeNull();

    let wasmReady = false;
    const syncSpy = vi.spyOn(wasmKernel, 'getFountainBcurModuleSync').mockImplementation(() => (wasmReady ? compiled : null));
    const loadSpy = vi.spyOn(wasmKernel, 'loadFountainBcurModule').mockImplementation(() => Promise.resolve(compiled!));

    try {
      const decoder = new BcUrDecoder();

      // Ingest the first two parts while WASM is still compiling.
      const first = decoder.ingest(parts[0]);
      expect(first).toMatchObject({ status: 'progress', received: 1 });
      const second = decoder.ingest(parts[1]);
      expect(second).toMatchObject({ status: 'progress', received: 2 });

      // Simulate WASM compilation finishing mid-stream.
      wasmReady = true;

      let prevReceived = 2;
      let finalResult: ReturnType<BcUrDecoder['ingest']> = second;
      for (const part of parts.slice(2)) {
        finalResult = decoder.ingest(part);
        if (finalResult.status === 'progress') {
          expect(finalResult.received).toBeGreaterThanOrEqual(prevReceived);
          prevReceived = finalResult.received;
        }
        if (finalResult.status === 'complete') break;
      }

      expect(finalResult.status).toBe('complete');
      if (finalResult.status === 'complete') {
        expect(finalResult.result.content).toEqual({ kind: 'file', bytes: payload });
      }

      // After reset(), a new stream should pick up WASM cleanly and decode byte-identically.
      decoder.reset();
      const encoder2 = BcUrEncoder.forBytes(payload, 100);
      let secondStreamResult: ReturnType<BcUrDecoder['ingest']> = { status: 'rejected' };
      for (let i = 0; i < 12; i++) {
        secondStreamResult = decoder.ingest(encoder2.nextPart());
        if (secondStreamResult.status === 'complete') break;
      }
      expect(secondStreamResult.status).toBe('complete');
      if (secondStreamResult.status === 'complete') {
        expect(secondStreamResult.result.content).toEqual({ kind: 'file', bytes: payload });
      }
    } finally {
      syncSpy.mockRestore();
      loadSpy.mockRestore();
    }
  });
});
