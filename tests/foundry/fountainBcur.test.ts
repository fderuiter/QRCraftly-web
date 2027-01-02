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

import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { solveGF2, type GF2Equation } from '@/packages/optical-transfer/lib/fountain/gf2';
import { FountainDecoder, MAX_PENDING_EQUATIONS, maxReceivedSeqNumbers } from '@/packages/optical-transfer/lib/fountain/decoder';
import { FountainEncoder } from '@/packages/optical-transfer/lib/fountain/encoder';
import { BcUrDecoder } from '@/packages/optical-transfer/lib/bcur/decoder';
import { BcUrEncoder } from '@/packages/optical-transfer/lib/bcur/encoder';
import {
  committedModuleBytes,
  loadCommittedModule,
  runDifferential,
  seededBytes,
} from './differential';
import { FOUNTAIN_BCUR_BATTERY_SHA256, runFountainBcurBattery } from './fountainBcurBattery';
import {
  solveGF2Wasm,
  WasmFountainDecoder,
  WasmBcUrDecoder,
  loadFountainBcurModule,
} from '@/packages/optical-transfer/lib/fountain/wasmKernel';
import { instantiateWasm, compileWasmBytes } from '@/packages/wasm-runtime';
import fs from 'node:fs';
import path from 'node:path';

const WASM_PATH = path.resolve(import.meta.dirname, '../../src/wasm/fountain-bcur.wasm');

describe('fountain-bcur WebAssembly kernel', () => {
  it('passes GF2 matrix elimination differential test', async () => {
    const instance = await loadCommittedModule('fountain-bcur');

    const inputs: Array<{ equations: GF2Equation[]; unknowns: number[]; blockSize: number }> = [];

    // System 1: Simple 2x2
    inputs.push({
      equations: [
        { columns: [0, 1], data: new Uint8Array([0x03, 0x0f]) },
        { columns: [1], data: new Uint8Array([0x01, 0x05]) },
      ],
      unknowns: [0, 1],
      blockSize: 2,
    });

    // System 2: 4 unknowns with stopping set
    inputs.push({
      equations: [
        { columns: [0, 1], data: new Uint8Array([10, 20, 30, 40]) },
        { columns: [1, 2], data: new Uint8Array([5, 15, 25, 35]) },
        { columns: [2, 3], data: new Uint8Array([1, 2, 3, 4]) },
        { columns: [0, 3], data: new Uint8Array([14, 21, 28, 35]) },
      ],
      unknowns: [0, 1, 2, 3],
      blockSize: 4,
    });

    const report = runDifferential({
      name: 'GF2 Gauss-Jordan Elimination',
      inputs,
      candidate: (input) => {
        const res = solveGF2Wasm(instance, input.equations, input.unknowns, input.blockSize);
        return JSON.stringify({
          rank: res.rank,
          solved: Array.from(res.solved.entries()).map(([k, v]) => [k, Array.from(v)]),
          residualCount: res.residual.length,
        });
      },
      reference: (input) => {
        const res = solveGF2(input.equations, input.unknowns, input.blockSize);
        return JSON.stringify({
          rank: res.rank,
          solved: Array.from(res.solved.entries()).map(([k, v]) => [k, Array.from(v)]),
          residualCount: res.residual.length,
        });
      },
    });

    if (report.mismatchCount > 0) {
      console.dir(report.mismatches, { depth: null });
    }
    expect(report.mismatchCount).toBe(0);

    // Verify batched flat-buffer upload: 12 equations should take 3 allocs (cols, data, unknowns) instead of 2 * 12 + 1.
    const allocSpy = vi.spyOn(instance, 'alloc');
    const batchedEqs = Array.from({ length: 12 }, (_, i) => ({
      columns: i < 11 ? [i, i + 1] : [11],
      data: new Uint8Array([i + 1, i + 2, i + 3, i + 4]),
    }));
    const batchedRes = solveGF2Wasm(
      instance,
      batchedEqs,
      Array.from({ length: 12 }, (_, i) => i),
      4,
    );
    expect(batchedRes.rank).toBe(12);
    expect(allocSpy).toHaveBeenCalledTimes(3);
    allocSpy.mockRestore();
  });

  it('passes FountainDecoder differential test', async () => {
    const bytes = new Uint8Array(fs.readFileSync(WASM_PATH));
    const module = await compileWasmBytes(bytes);

    const message = new Uint8Array(256);
    for (let i = 0; i < message.length; i++) message[i] = (i * 17) % 251;

    const encoder = new FountainEncoder(message, { targetBlockSize: 32 });
    const droplets = Array.from({ length: encoder.k * 2 }, (_, i) => encoder.nextDroplet(i + 1));

    const tsDecoder = new FountainDecoder();
    const wasmDecoder = new WasmFountainDecoder(module, encoder.k, message.length, encoder.checksum, encoder.blockSize);

    for (const droplet of droplets) {
      tsDecoder.ingest(droplet, droplet.data);
      wasmDecoder.ingest(droplet, droplet.data);

      expect(wasmDecoder.progress).toBe(tsDecoder.progress);
      expect(wasmDecoder.rank).toBe(tsDecoder.rank);
      expect(wasmDecoder.isComplete).toBe(tsDecoder.isComplete);
    }

    expect(wasmDecoder.isComplete).toBe(true);
    expect(wasmDecoder.finalize()).toEqual(tsDecoder.finalize());
  });

  it('passes mid-stream repair and stopping-set FountainDecoder differential tests', async () => {
    const bytes = new Uint8Array(fs.readFileSync(WASM_PATH));
    const module = await compileWasmBytes(bytes);

    // 1. Mid-stream repair stream (skipping all systematic droplets) with odd blockSize=31
    const message = new Uint8Array(31 * 50);
    for (let i = 0; i < message.length; i++) message[i] = (i * 41 + 13) % 256;
    const encoder = new FountainEncoder(message, { blockSize: 31 });

    const tsDecoder = new FountainDecoder();
    const wasmDecoder = new WasmFountainDecoder(module, encoder.k, message.length, encoder.checksum, encoder.blockSize);

    for (let seq = encoder.k + 1; seq <= encoder.k * 3; seq++) {
      const droplet = encoder.getDroplet(seq);
      tsDecoder.ingest(droplet, droplet.data);
      wasmDecoder.ingest(droplet, droplet.data);

      expect(wasmDecoder.progress).toBe(tsDecoder.progress);
      expect(wasmDecoder.rank).toBe(tsDecoder.rank);
      expect(wasmDecoder.eliminationPasses).toBe(tsDecoder.eliminationPasses);
      expect(wasmDecoder.isComplete).toBe(tsDecoder.isComplete);
      if (tsDecoder.isComplete) break;
    }

    expect(tsDecoder.isComplete).toBe(true);
    expect(tsDecoder.eliminationPasses).toBeGreaterThanOrEqual(1);
    expect(wasmDecoder.finalize()).toEqual(message);
    expect(tsDecoder.finalize()).toEqual(message);
    wasmDecoder.free();

    // 2. Pure stopping set via ingestEquation with odd blockSize=31
    const k = 4;
    const blockSize = 31;
    const blocks = Array.from({ length: k }, (_, i) =>
      Uint8Array.from({ length: blockSize }, (_, b) => (i * 53 + b * 19 + 5) & 0xff)
    );
    const stopMsg = new Uint8Array(k * blockSize);
    blocks.forEach((b, i) => stopMsg.set(b, i * blockSize));
    const stopEnc = new FountainEncoder(stopMsg, { blockSize });
    const xorOf = (cols: number[]) =>
      cols.reduce((acc, c) => acc.map((v, idx) => v ^ blocks[c][idx]), new Uint8Array(blockSize));

    const tsStop = new FountainDecoder();
    const wasmStop = new WasmFountainDecoder(module, k, stopMsg.length, stopEnc.checksum, blockSize);
    // Open TS session with a degree >= 2 repair droplet so both decoders start on the same equation
    let openSeq = k + 1;
    while (openSeq < k + 100) {
      const d = stopEnc.getDroplet(openSeq);
      tsStop.ingest(d, d.data);
      wasmStop.ingest(d, d.data);
      if (tsStop.progress === 0) break;
      tsStop.reset();
      wasmStop.reset();
      openSeq += 1;
    }

    for (const cols of [[0, 1], [1, 2], [2, 3], [0, 2], [0, 1, 3]]) {
      const data = xorOf(cols);
      tsStop.ingestEquation(cols, data);
      wasmStop.ingestEquation(cols, data);

      expect(wasmStop.progress).toBe(tsStop.progress);
      expect(wasmStop.rank).toBe(tsStop.rank);
      expect(wasmStop.eliminationPasses).toBe(tsStop.eliminationPasses);
      expect(wasmStop.isComplete).toBe(tsStop.isComplete);
    }

    expect(tsStop.isComplete).toBe(true);
    expect(wasmStop.finalize()).toEqual(stopMsg);
    expect(tsStop.finalize()).toEqual(stopMsg);
    wasmStop.free();
  });

  it('passes BcUrDecoder differential test for single and multipart streams', async () => {
    const bytes = new Uint8Array(fs.readFileSync(WASM_PATH));
    const module = await compileWasmBytes(bytes);

    const filePayload = new Uint8Array(500);
    for (let i = 0; i < filePayload.length; i++) filePayload[i] = (i * 31) % 256;

    const encoder = BcUrEncoder.forBytes(filePayload, 80);
    const parts: string[] = [];
    for (let i = 0; i < encoder.fragmentCount * 2; i++) {
      parts.push(encoder.nextPart());
    }

    const tsDecoder = new BcUrDecoder();
    const wasmDecoder = new WasmBcUrDecoder(module);

    for (const part of parts) {
      const tsStatus = tsDecoder.ingest(part);
      const wasmStatus = wasmDecoder.ingest(part);

      expect(wasmStatus.status).toBe(tsStatus.status);
      expect(wasmDecoder.progress).toBeCloseTo(tsDecoder.progress, 5);

      if (wasmStatus.status === 'complete' && tsStatus.status === 'complete') {
        expect(wasmStatus.result.type).toBe(tsStatus.result.type);
        expect(wasmStatus.result.cbor).toEqual(tsStatus.result.cbor);
        expect(wasmStatus.result.content).toEqual(tsStatus.result.content);
      }
    }
  });

  it('compiles fountain-bcur WASM module via loadFountainBcurModule', async () => {
    const module = await loadFountainBcurModule();
    expect(module).toBeInstanceOf(WebAssembly.Module);
  });

  it('enforces 65,536 block limit, 4,096 pending cap, and sequence cap identically in JS and WASM', async () => {
    const bytes = new Uint8Array(fs.readFileSync(WASM_PATH));
    const module = await compileWasmBytes(bytes);

    // 1. Oversized k rejected in WasmFountainDecoder and raw FFI
    expect(() => new WasmFountainDecoder(module, 65_537, 65_537 * 8, 0, 8)).toThrow(RangeError);
    expect(() => new WasmFountainDecoder(module, 0, 8, 0, 8)).toThrow(RangeError);
    const rawInstance = await loadCommittedModule('fountain-bcur');
    expect(rawInstance.fn('fountain_decoder_new')(65_537, 65_537 * 8, 0, 8)).toBe(0);

    // 2. Pending equation cap at 4,096 with k = 4097
    const k = MAX_PENDING_EQUATIONS + 1;
    const blockSize = 8;
    const payload = new Uint8Array(blockSize).fill(0x5a);
    const wasmCap = new WasmFountainDecoder(module, k, k * blockSize, 0, blockSize);
    for (let i = 0; i < 5000; i++) {
      const a = i % (k - 1);
      const b = (a + 1 + Math.floor(i / (k - 1))) % k;
      if (a !== b) wasmCap.ingestEquation([a, b], payload);
    }
    expect(wasmCap.pendingCount).toBe(MAX_PENDING_EQUATIONS);
    expect(wasmCap.resolvedBlockCount).toBe(0);
    expect(wasmCap.ingestEquation([0], payload)).toBe(true);
    expect(wasmCap.resolvedBlockCount).toBeGreaterThanOrEqual(2);
    expect(wasmCap.pendingCount).toBeLessThan(MAX_PENDING_EQUATIONS);
    wasmCap.free();

    // 3. Sequence-number tracking cap parity between JS and WASM
    const seqK = 5000;
    const seqCap = maxReceivedSeqNumbers(seqK);
    const jsSeq = new FountainDecoder();
    const wasmSeq = new WasmFountainDecoder(module, seqK, seqK * blockSize, 0, blockSize);
    const zeroBlock = new Uint8Array(blockSize);
    for (let seq = seqK + 1; seq <= seqK + seqCap + 500; seq++) {
      const meta = { seq, k: seqK, messageLength: seqK * blockSize, checksum: 0 };
      jsSeq.ingest(meta, zeroBlock);
      wasmSeq.ingest(meta, zeroBlock);
      if (jsSeq.isComplete) break;
    }
    expect(jsSeq.receivedSeqCount).toBeLessThanOrEqual(seqCap);
    expect(wasmSeq.receivedSeqCount).toBeLessThanOrEqual(seqCap);
    expect(wasmSeq.receivedSeqCount).toBe(jsSeq.receivedSeqCount);
    expect(wasmSeq.dropletsReceived).toBe(jsSeq.dropletsReceived);
    jsSeq.reset();
    wasmSeq.free();
  });

  it('allocates only the active runtime tables when FOUNDRY_FOUNTAIN_BCUR is wasm', async () => {
    const expectedRuntime = process.env.FOUNDRY_FOUNTAIN_BCUR === 'js' ? 'js' : 'wasm';
    expect(__FOUNDRY_FOUNTAIN_BCUR__).toBe(expectedRuntime);

    await loadFountainBcurModule();
    const decoder = new FountainDecoder();
    const payload = new Uint8Array(8).fill(1);
    decoder.ingest({ seq: 1, k: 4, messageLength: 32, checksum: 0 }, payload);

    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm') {
      expect(Reflect.get(decoder, 'wasmDecoder')).not.toBeNull();
      expect(Reflect.get(decoder, 'cdf')).toBeNull();
      expect(Reflect.get(decoder, 'solvedBlocks')).toEqual([]);
      expect(Reflect.get(decoder, 'blockToEquations')).toEqual([]);
      expect(Reflect.get(decoder, 'receivedSeqNumbers')).toBeNull();
      expect(decoder.dropletsReceived).toBe(1);
      expect(decoder.resolvedBlockCount).toBe(1);
    } else {
      expect(Reflect.get(decoder, 'wasmDecoder')).toBeNull();
      expect(Reflect.get(decoder, 'cdf')).toBeInstanceOf(Float64Array);
    }

    decoder.reset();
    expect(Reflect.get(decoder, 'wasmDecoder')).toBeNull();
    expect(Reflect.get(decoder, 'receivedSeqNumbers')).toBeNull();
  });
});

describe('the fountain-bcur battery', () => {
  it('gives the pinned output in Node, the reference every browser engine is compared with', async () => {
    const instance = await WebAssembly.instantiate(committedModuleBytes('fountain-bcur'), {});
    const digest = createHash('sha256').update(runFountainBcurBattery(instance.instance.exports)).digest('hex');
    // A change to the module that alters this hash changes its behaviour. If that is intended,
    // update FOUNTAIN_BCUR_BATTERY_SHA256 in tests/foundry/fountainBcurBattery.ts.
    expect(digest).toBe(FOUNTAIN_BCUR_BATTERY_SHA256);
  });
});
