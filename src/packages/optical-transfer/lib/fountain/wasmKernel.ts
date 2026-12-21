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

import { compileWasmFileSync, compileWasmUrl, instantiateWasmSync, WasmInstance, wasmModuleUrl } from '@/packages/wasm-runtime';
import type { GF2Equation, GF2Solution } from './gf2';
import type { DropletMetadata } from './contracts';
import type { BcUrIngest, BcUrResult, BcUrContent } from '../bcur/decoder';
import { cborDecode } from './cbor';

const FOUNTAIN_BCUR_WASM_URL = new URL('../../../../wasm/fountain-bcur.wasm', import.meta.url);
const MODULE_URL = wasmModuleUrl(FOUNTAIN_BCUR_WASM_URL, 'fountain-bcur.wasm');
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

/**
 * The compiled module, once loaded: the one handle the fountain and bc-ur decoders read
 * synchronously. Compiles go through wasm-runtime's per-URL cache, so there is no second promise.
 */
let cachedModule: WebAssembly.Module | null = null;

/** Synchronously returns the compiled module: once loaded, or straight from disk under Node/Vitest. */
export function getFountainBcurModuleSync(): WebAssembly.Module | null {
  cachedModule ??= compileWasmFileSync(MODULE_URL);
  return cachedModule;
}

/** Compiles the fountain-bcur WebAssembly module once. */
export function loadFountainBcurModule(): Promise<WebAssembly.Module> {
  const sync = getFountainBcurModuleSync();
  if (sync) return Promise.resolve(sync);
  return compileWasmUrl(MODULE_URL).then((m) => {
    cachedModule = m;
    return m;
  });
}

/** Solves a GF(2) equation system using the compiled WebAssembly kernel. */
export function solveGF2Wasm(
  instance: WasmInstance,
  equations: GF2Equation[],
  unknowns: number[],
  blockSize: number
): GF2Solution {
  const solverNew = instance.fn('fountain_gf2_solver_new');
  const addEq = instance.fn('fountain_gf2_solver_add_eq');
  const solve = instance.fn('fountain_gf2_solver_solve');
  const solvedCountFn = instance.fn('fountain_gf2_solver_solved_count');
  const solvedKeyFn = instance.fn('fountain_gf2_solver_get_solved_key');
  const solvedDataFn = instance.fn('fountain_gf2_solver_get_solved_data');
  const residualCountFn = instance.fn('fountain_gf2_solver_residual_count');
  const residualColsPtrFn = instance.fn('fountain_gf2_solver_get_residual_cols_ptr');
  const residualColsLenFn = instance.fn('fountain_gf2_solver_get_residual_cols_len');
  const residualDataFn = instance.fn('fountain_gf2_solver_get_residual_data');
  const solverFree = instance.fn('fountain_gf2_solver_free');

  const solver = solverNew(blockSize) >>> 0;
  try {
    if (equations.length > 0) {
      let totalCols = 0;
      let totalDataBytes = 0;
      for (const eq of equations) {
        totalCols += eq.columns.length;
        totalDataBytes += eq.data.length;
      }

      const flatCols = new Uint32Array(totalCols);
      const flatData = new Uint8Array(totalDataBytes);
      let colWriteOffset = 0;
      let dataWriteOffset = 0;
      for (const eq of equations) {
        flatCols.set(eq.columns, colWriteOffset);
        colWriteOffset += eq.columns.length;
        flatData.set(eq.data, dataWriteOffset);
        dataWriteOffset += eq.data.length;
      }

      const colsByteView = new Uint8Array(flatCols.buffer, flatCols.byteOffset, flatCols.byteLength);
      instance.withBytes(colsByteView, (colsBasePtr) => {
        instance.withBytes(flatData, (dataBasePtr) => {
          let colOffset = 0;
          let dataOffset = 0;
          for (const eq of equations) {
            const colsLen = eq.columns.length;
            const dataLen = eq.data.length;
            addEq(solver, colsBasePtr + colOffset * 4, colsLen, dataBasePtr + dataOffset, dataLen);
            colOffset += colsLen;
            dataOffset += dataLen;
          }
        });
      });
    }

    const u32Unknowns = new Uint32Array(unknowns);
    const unkByteView = new Uint8Array(u32Unknowns.buffer, u32Unknowns.byteOffset, u32Unknowns.byteLength);
    const rank = instance.withBytes(unkByteView, (unkPtr) => {
      return solve(solver, unkPtr, unknowns.length) >>> 0;
    });

    const solved = new Map<number, Uint8Array>();
    const count = solvedCountFn(solver) >>> 0;
    for (let i = 0; i < count; i++) {
      const key = solvedKeyFn(solver, i) >>> 0;
      const dataPtr = solvedDataFn(solver, i) >>> 0;
      const data = instance.read(dataPtr, blockSize);
      solved.set(key, data);
    }

    const residual: GF2Equation[] = [];
    const resCount = residualCountFn(solver) >>> 0;
    for (let i = 0; i < resCount; i++) {
      const colsLen = residualColsLenFn(solver, i) >>> 0;
      const colsPtr = residualColsPtrFn(solver, i) >>> 0;
      const dataPtr = residualDataFn(solver, i) >>> 0;

      const rawColsBytes = instance.read(colsPtr, colsLen * 4);
      const cols = Array.from(new Uint32Array(rawColsBytes.buffer, rawColsBytes.byteOffset, colsLen));
      const data = instance.read(dataPtr, blockSize);
      residual.push({ columns: cols, data });
    }

    return { solved, residual, rank };
  } finally {
    solverFree(solver);
  }
}

/** WebAssembly-backed Fountain Decoder. */
export class WasmFountainDecoder {
  private readonly instance: WasmInstance;
  private readonly handle: number;
  private readonly ingestDropletFn: (handle: number, seq: number, ptr: number, len: number) => number;
  private readonly ingestEqFn: (handle: number, idxPtr: number, idxLen: number, dataPtr: number, dataLen: number) => number;
  private readonly progressFn: (handle: number) => number;
  private readonly solvedCountFn: (handle: number) => number;
  private readonly dropletsReceivedFn: (handle: number) => number;
  private readonly pendingCountFn: (handle: number) => number;
  private readonly receivedSeqCountFn: (handle: number) => number;
  private readonly rankFn: (handle: number) => number;
  private readonly isCompleteFn: (handle: number) => number;
  private readonly eliminationPassesFn: (handle: number) => number;
  private readonly finalizeFn: (handle: number) => number;
  private readonly finalizeLenFn: (handle: number) => number;
  private readonly resetFn: (handle: number) => void;
  private readonly freeFn: (handle: number) => void;

  public k: number;
  public messageLength: number;
  public checksum: number;
  public blockSize: number;

  constructor(module: WebAssembly.Module, k: number, messageLength: number, checksum: number, blockSize: number) {
    this.k = k;
    this.messageLength = messageLength;
    this.checksum = checksum;
    this.blockSize = blockSize;

    this.instance = instantiateWasmSync(module);
    const create = this.instance.fn('fountain_decoder_new');
    this.handle = create(k, messageLength, checksum >>> 0, blockSize) >>> 0;
    if (this.handle === 0) {
      throw new RangeError(`FountainDecoder parameters out of range (k=${k}, blockSize=${blockSize})`);
    }

    this.ingestDropletFn = this.instance.fn('fountain_decoder_ingest_droplet');
    this.ingestEqFn = this.instance.fn('fountain_decoder_ingest_equation');
    this.progressFn = this.instance.fn('fountain_decoder_progress');
    this.solvedCountFn = this.instance.fn('fountain_decoder_solved_count');
    this.dropletsReceivedFn = this.instance.fn('fountain_decoder_droplets_received');
    this.pendingCountFn = this.instance.fn('fountain_decoder_pending_count');
    this.receivedSeqCountFn = this.instance.fn('fountain_decoder_received_seq_count');
    this.rankFn = this.instance.fn('fountain_decoder_rank');
    this.isCompleteFn = this.instance.fn('fountain_decoder_is_complete');
    this.eliminationPassesFn = this.instance.fn('fountain_decoder_elimination_passes');
    this.finalizeFn = this.instance.fn('fountain_decoder_finalize');
    this.finalizeLenFn = this.instance.fn('fountain_decoder_finalize_len');
    this.resetFn = this.instance.fn('fountain_decoder_reset');
    this.freeFn = this.instance.fn('fountain_decoder_free');
  }

  public get progress(): number {
    return this.progressFn(this.handle) >>> 0;
  }

  public get resolvedBlockCount(): number {
    return this.solvedCountFn(this.handle) >>> 0;
  }

  public get dropletsReceived(): number {
    return this.dropletsReceivedFn(this.handle) >>> 0;
  }

  public get pendingCount(): number {
    return this.pendingCountFn(this.handle) >>> 0;
  }

  public get receivedSeqCount(): number {
    return this.receivedSeqCountFn(this.handle) >>> 0;
  }

  public get rank(): number {
    return this.rankFn(this.handle) >>> 0;
  }

  public get isComplete(): boolean {
    return this.isCompleteFn(this.handle) === 1;
  }

  public get eliminationPasses(): number {
    return this.eliminationPassesFn(this.handle) >>> 0;
  }

  public ingest(meta: DropletMetadata, data: Uint8Array): boolean {
    return this.instance.withBytes(data, (ptr, len) => {
      return this.ingestDropletFn(this.handle, meta.seq >>> 0, ptr, len) === 1;
    });
  }

  public ingestEquation(indices: number[], data: Uint8Array): boolean {
    const u32 = new Uint32Array(indices);
    const view = new Uint8Array(u32.buffer, u32.byteOffset, u32.byteLength);
    return this.instance.withBytes(view, (idxPtr) => {
      return this.instance.withBytes(data, (dataPtr, dataLen) => {
        return this.ingestEqFn(this.handle, idxPtr, indices.length, dataPtr, dataLen) === 1;
      });
    });
  }

  public finalize(): Uint8Array | null {
    const ptr = this.finalizeFn(this.handle) >>> 0;
    if (ptr === 0) return null;
    const len = this.finalizeLenFn(this.handle) >>> 0;
    return this.instance.read(ptr, len);
  }

  public reset(): void {
    this.resetFn(this.handle);
  }

  public free(): void {
    this.freeFn(this.handle);
  }
}

/** WebAssembly-backed BC-UR Decoder. */
export class WasmBcUrDecoder {
  private readonly instance: WasmInstance;
  private readonly handle: number;
  private readonly ingestFn: (handle: number, ptr: number, len: number) => number;
  private readonly progressFn: (handle: number) => number;
  private readonly receivedFn: (handle: number) => number;
  private readonly seqLenFn: (handle: number) => number;
  private readonly resPtrFn: (handle: number) => number;
  private readonly resLenFn: (handle: number) => number;
  private readonly resKindFn: (handle: number) => number;
  private readonly typePtrFn: (handle: number) => number;
  private readonly typeLenFn: (handle: number) => number;
  private readonly resetFn: (handle: number) => void;
  private readonly freeFn: (handle: number) => void;

  constructor(module: WebAssembly.Module) {
    this.instance = instantiateWasmSync(module);
    this.handle = this.instance.fn('bcur_decoder_new')() >>> 0;

    this.ingestFn = this.instance.fn('bcur_decoder_ingest_str');
    this.progressFn = this.instance.fn('bcur_decoder_progress');
    this.receivedFn = this.instance.fn('bcur_decoder_received_count');
    this.seqLenFn = this.instance.fn('bcur_decoder_seq_len');
    this.resPtrFn = this.instance.fn('bcur_decoder_result_ptr');
    this.resLenFn = this.instance.fn('bcur_decoder_result_len');
    this.resKindFn = this.instance.fn('bcur_decoder_result_kind');
    this.typePtrFn = this.instance.fn('bcur_decoder_ur_type_ptr');
    this.typeLenFn = this.instance.fn('bcur_decoder_ur_type_len');
    this.resetFn = this.instance.fn('bcur_decoder_reset');
    this.freeFn = this.instance.fn('bcur_decoder_free');
  }

  public get progress(): number {
    return this.progressFn(this.handle);
  }

  public ingest(text: string): BcUrIngest {
    const textBytes = TEXT_ENCODER.encode(text);
    const code = this.instance.withBytes(textBytes, (ptr, len) => {
      return this.ingestFn(this.handle, ptr, len);
    });

    if (code === 0) return { status: 'rejected' };
    if (code === 1) {
      const typePtr = this.typePtrFn(this.handle) >>> 0;
      const typeLen = this.typeLenFn(this.handle) >>> 0;
      const type = TEXT_DECODER.decode(this.instance.read(typePtr, typeLen));
      return {
        status: 'progress',
        type,
        received: this.receivedFn(this.handle) >>> 0,
        total: this.seqLenFn(this.handle) >>> 0,
      };
    }
    if (code === 2) {
      const typePtr = this.typePtrFn(this.handle) >>> 0;
      const typeLen = this.typeLenFn(this.handle) >>> 0;
      const type = TEXT_DECODER.decode(this.instance.read(typePtr, typeLen));

      const resPtr = this.resPtrFn(this.handle) >>> 0;
      const resLen = this.resLenFn(this.handle) >>> 0;
      const cbor = this.instance.read(resPtr, resLen);

      const kindNum = this.resKindFn(this.handle) >>> 0;
      let content: BcUrContent = { kind: 'cbor', bytes: cbor };
      if (kindNum === 0) {
        try {
          const val = cborDecode(cbor);
          if (val instanceof Uint8Array) content = { kind: 'file', bytes: val };
        } catch {
          // Fallback
        }
      } else if (kindNum === 1) {
        try {
          const val = cborDecode(cbor);
          if (typeof val === 'string') content = { kind: 'text', text: val };
        } catch {
          // Fallback
        }
      }

      const result: BcUrResult = { type, cbor, content };
      return { status: 'complete', result };
    }
    const resPtr = this.resPtrFn(this.handle) >>> 0;
    const resLen = this.resLenFn(this.handle) >>> 0;
    const reason = resLen > 0 ? TEXT_DECODER.decode(this.instance.read(resPtr, resLen)) : 'checksum mismatch';
    if (reason === 'too-large') {
      return { status: 'rejected', reason: 'too-large' };
    }
    return { status: 'failed', reason };
  }

  public reset(): void {
    this.resetFn(this.handle);
  }

  public free(): void {
    this.freeFn(this.handle);
  }
}
