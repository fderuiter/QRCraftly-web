/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

import type { DropletMetadata } from './contracts';
import { buildRobustSolitonCdf, getNeighborsForSeq } from './soliton';
import { crc32 } from '@/packages/core/checksum';
import { solveGF2, type GF2Equation } from './gf2';
import { getFountainBcurModuleSync, loadFountainBcurModule, WasmFountainDecoder } from './wasmKernel';
import { LARGE_BLOCK_COUNT } from '../limits';

interface PendingEquation {
  neighbors: Set<number>;
  data: Uint8Array;
  /** True once Gaussian elimination proved this row independent of the rest. */
  independent: boolean;
}

function firstOf(set: Set<number>): number {
  for (const value of set) return value;
  return -1;
}

function xorInto(target: Uint8Array, source: Uint8Array, length: number): void {
  const words = length >>> 2;
  if (words > 0 && (target.byteOffset & 3) === 0 && (source.byteOffset & 3) === 0) {
    const t32 = new Uint32Array(target.buffer, target.byteOffset, words);
    const s32 = new Uint32Array(source.buffer, source.byteOffset, words);
    for (let i = 0; i < words; i++) t32[i] ^= s32[i];
    for (let i = words << 2; i < length; i++) target[i] ^= source[i];
    return;
  }
  for (let i = 0; i < length; i++) target[i] ^= source[i];
}

/** Elimination is skipped above this many unknowns to bound worst-case CPU time. */
const MAX_ELIMINATION_UNKNOWNS = 4096;
/** Maximum source blocks accepted by the LT fountain decoder (matching LARGE_BLOCK_COUNT / MAX_BCUR_FRAGMENTS). */
const MAX_SOURCE_BLOCKS = LARGE_BLOCK_COUNT;
/** Maximum unresolved multi-degree equations retained while peeling stalls (matching MAX_PENDING_PARTS). */
export const MAX_PENDING_EQUATIONS = 4096;
/** Hard ceiling on distinct sequence numbers tracked for deduplication (`2 * MAX_SOURCE_BLOCKS`). */
const MAX_RECEIVED_SEQ_NUMBERS = 1 << 17;

/** Computes the sequence-tracking cap for a session of `k` source blocks (`2 * k`, clamped to `[4096, 131_072]`). */
export function maxReceivedSeqNumbers(k: number): number {
  return Math.min(MAX_RECEIVED_SEQ_NUMBERS, Math.max(MAX_PENDING_EQUATIONS, k * 2));
}

/**
 * Rateless fountain decoder over GF(2).
 *
 * Droplets are first resolved by belief-propagation peeling (O(degree) per
 * droplet). When peeling stalls on a stopping set and there are at least as
 * many pending equations as unknown blocks, the decoder falls back to
 * Gauss-Jordan elimination ({@link solveGF2}) and feeds any recovered blocks
 * back into the peeling ripple. Any droplet can be the first one, which
 * enables stateless stream entry.
 */
export class FountainDecoder {
  private wasmDecoder: WasmFountainDecoder | null = null;
  public k: number | null = null;
  public messageLength: number | null = null;
  public checksum: number | null = null;
  public blockSize: number | null = null;

  private cdf: Float64Array | null = null;
  private solvedBlocks: Array<Uint8Array | null> = [];
  private solvedCount = 0;
  private pending: Array<PendingEquation | null> = [];
  private pendingCount = 0;
  private independentCount = 0;
  private blockToEquations: number[][] = [];
  private receivedSeqNumbers: Set<number> | null = null;
  private droplets = 0;
  private equationsSinceElimination = 0;
  private eliminationRuns = 0;

  constructor() {
    if (typeof __FOUNDRY_FOUNTAIN_BCUR__ !== 'undefined' && __FOUNDRY_FOUNTAIN_BCUR__ === 'wasm') {
      // Warm the shared module on first decoder use; until it loads, or if it cannot, the decoder runs in JavaScript.
      loadFountainBcurModule().catch(() => undefined);
    }
  }

  /**
   * Returns current decoding progress percentage (0 - 100) based on solved blocks.
   * @returns Percentage of solved source blocks.
   */
  public get progress(): number {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.progress;
    }
    if (!this.k) return 0;
    return Math.round((this.solvedCount / this.k) * 100);
  }

  /**
   * True once all K source blocks have been resolved.
   * @returns Whether decoding is complete.
   */
  public get isComplete(): boolean {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.isComplete;
    }
    return this.k !== null && this.solvedCount >= this.k;
  }

  /**
   * Number of source blocks resolved so far.
   * @returns Solved block count.
   */
  public get resolvedBlockCount(): number {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.resolvedBlockCount;
    }
    return this.solvedCount;
  }

  /**
   * Number of unique droplets accepted for the current session.
   * @returns Accepted droplet count.
   */
  public get dropletsReceived(): number {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.dropletsReceived;
    }
    return this.droplets;
  }

  /**
   * Number of unresolved multi-degree equations currently buffered.
   * @returns Pending equation count.
   */
  public get pendingEquationCount(): number {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.pendingCount;
    }
    return this.pendingCount;
  }

  /**
   * Number of distinct droplet sequence numbers currently tracked for deduplication.
   * @returns Tracked sequence count.
   */
  public get receivedSeqCount(): number {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.receivedSeqCount;
    }
    return this.receivedSeqNumbers?.size ?? 0;
  }

  /**
   * Known rank of the received equation system: solved blocks plus pending rows
   * proven independent by the last elimination pass. It is a lower bound between
   * elimination passes and equals K on completion.
   * @returns Rank lower bound.
   */
  public get rank(): number {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.rank;
    }
    return Math.min(this.k ?? 0, this.solvedCount + this.independentCount);
  }

  /**
   * Number of Gaussian elimination passes run for this session.
   * @returns Elimination pass count.
   */
  public get eliminationPasses(): number {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.eliminationPasses;
    }
    return this.eliminationRuns;
  }

  private initMetadata(meta: DropletMetadata, blockSize: number): void {
    this.k = meta.k;
    this.messageLength = meta.messageLength;
    this.checksum = meta.checksum;
    this.blockSize = blockSize;
  }

  private init(meta: DropletMetadata, blockSize: number): void {
    this.initMetadata(meta, blockSize);
    this.cdf = buildRobustSolitonCdf(meta.k);
    this.solvedBlocks = new Array<Uint8Array | null>(meta.k).fill(null);
    this.blockToEquations = Array.from({ length: meta.k }, () => []);
    this.receivedSeqNumbers = new Set<number>();
  }

  private addPendingEquation(neighbors: Set<number>, data: Uint8Array, independent: boolean): void {
    if (this.pendingCount >= MAX_PENDING_EQUATIONS) return;
    const id = this.pending.length;
    this.pending.push({ neighbors, data, independent });
    this.pendingCount += 1;
    if (independent) this.independentCount += 1;
    for (const idx of neighbors) {
      this.blockToEquations[idx].push(id);
    }
  }

  private removePendingEquation(id: number): PendingEquation | null {
    const eq = this.pending[id];
    if (!eq) return null;
    this.pending[id] = null;
    this.pendingCount -= 1;
    if (eq.independent) this.independentCount -= 1;
    return eq;
  }

  /**
   * Returns true if the metadata belongs to the session this decoder is locked to.
   * @param meta Droplet metadata.
   * @param blockSize Fragment length.
   * @returns Whether the droplet is compatible.
   */
  public matchesSession(meta: DropletMetadata, blockSize: number): boolean {
    return (
      this.k === null ||
      (this.k === meta.k &&
        this.messageLength === meta.messageLength &&
        this.checksum === meta.checksum &&
        this.blockSize === blockSize)
    );
  }

  /**
   * Ingests a parsed droplet.
   * @param meta Droplet metadata.
   * @param data Fragment bytes.
   * @returns True if the droplet advanced decoding.
   */
  public ingest(meta: DropletMetadata, data: Uint8Array): boolean {
    if (this.isComplete) return false;
    if (!this.matchesSession(meta, data.length)) return false;
    if (meta.k < 1 || meta.k > MAX_SOURCE_BLOCKS || data.length === 0) return false;

    if (this.k === null) {
      if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm') {
        const module = getFountainBcurModuleSync();
        if (module) {
          this.wasmDecoder = new WasmFountainDecoder(module, meta.k, meta.messageLength, meta.checksum, data.length);
          this.initMetadata(meta, data.length);
        } else {
          this.init(meta, data.length);
        }
      } else {
        this.init(meta, data.length);
      }
    }

    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.ingest(meta, data);
    }

    const received = this.receivedSeqNumbers;
    if (received?.has(meta.seq)) return false;
    if (received && received.size < maxReceivedSeqNumbers(meta.k)) {
      received.add(meta.seq);
    }
    this.droplets += 1;
    const { indices } = getNeighborsForSeq(meta.seq, meta.k, this.cdf ?? undefined);
    return this.ingestEquation(indices, data);
  }

  /**
   * Adds one XOR equation (the XOR of `indices` equals `data`) to the system.
   * Exposed so callers and tests can drive the solver with explicit neighbour sets.
   * @param indices Source block indices combined in the equation.
   * @param data Equation payload (one block).
   * @returns True if at least one new block was resolved.
   */
  public ingestEquation(indices: number[], data: Uint8Array): boolean {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      return this.wasmDecoder.ingestEquation(indices, data);
    }
    if (this.k === null || this.blockSize === null || this.isComplete) return false;
    const blockSize = this.blockSize;
    const payload = new Uint8Array(blockSize);
    payload.set(data.subarray(0, blockSize));

    const remaining = new Set<number>();
    for (const idx of indices) {
      if (idx < 0 || idx >= this.k) return false;
      const solved = this.solvedBlocks[idx];
      if (solved) {
        xorInto(payload, solved, blockSize);
      } else if (remaining.has(idx)) {
        remaining.delete(idx);
      } else {
        remaining.add(idx);
      }
    }
    if (remaining.size === 0) return false;

    const before = this.solvedCount;
    if (remaining.size === 1) {
      this.ripple([[firstOf(remaining), payload]]);
    } else if (this.pendingCount < MAX_PENDING_EQUATIONS) {
      this.addPendingEquation(remaining, payload, false);
      this.equationsSinceElimination += 1;
    }

    if (!this.isComplete) this.maybeEliminate();
    return this.solvedCount > before;
  }

  /**
   * Belief-propagation ripple: records solved blocks and substitutes them
   * into pending equations, cascading any that drop to degree one.
   */
  private ripple(queue: Array<[number, Uint8Array]>): void {
    const blockSize = this.blockSize ?? 0;
    let head = 0;
    while (head < queue.length) {
      const [index, blockData] = queue[head++];
      if (this.solvedBlocks[index] !== null) continue;
      this.solvedBlocks[index] = blockData;
      this.solvedCount += 1;

      const eqIds = this.blockToEquations[index];
      if (!eqIds || eqIds.length === 0) continue;
      for (let i = 0; i < eqIds.length; i++) {
        const id = eqIds[i];
        const eq = this.pending[id];
        if (!eq) continue;
        xorInto(eq.data, blockData, blockSize);
        eq.neighbors.delete(index);
        if (eq.neighbors.size === 1) {
          this.removePendingEquation(id);
          queue.push([firstOf(eq.neighbors), eq.data]);
        } else if (eq.neighbors.size === 0) {
          this.removePendingEquation(id);
        }
      }
      eqIds.length = 0;
    }
  }

  /**
   * Runs Gaussian elimination when peeling has stalled and the pending system
   * could be full rank. Re-runs are throttled to every ~1/16th of the unknowns.
   */
  private maybeEliminate(): void {
    if (this.k === null || this.blockSize === null) return;
    const unknownCount = this.k - this.solvedCount;
    if (unknownCount > MAX_ELIMINATION_UNKNOWNS) return;
    if (this.pendingCount < unknownCount) return;
    if (this.equationsSinceElimination < Math.max(1, Math.ceil(unknownCount / 16))) return;

    this.equationsSinceElimination = 0;
    this.eliminationRuns += 1;

    const unknowns: number[] = [];
    for (let i = 0; i < this.k; i++) if (this.solvedBlocks[i] === null) unknowns.push(i);

    const equations: GF2Equation[] = [];
    for (let i = 0; i < this.pending.length; i++) {
      const eq = this.pending[i];
      if (eq) equations.push({ columns: Array.from(eq.neighbors), data: eq.data });
    }

    const { solved, residual } = solveGF2(equations, unknowns, this.blockSize);

    this.pending = [];
    this.pendingCount = 0;
    this.independentCount = 0;
    for (let i = 0; i < this.blockToEquations.length; i++) {
      this.blockToEquations[i].length = 0;
    }
    for (const eq of residual) {
      this.addPendingEquation(new Set(eq.columns), eq.data, true);
    }
    this.ripple(Array.from(solved.entries()));
  }

  /**
   * Reconstructs the message once all K blocks are solved.
   * @returns The message bytes, or null while incomplete.
   * @throws Error when the reassembled message fails the CRC-32 check.
   */
  public finalize(): Uint8Array | null {
    if (__FOUNDRY_FOUNTAIN_BCUR__ === 'wasm' && this.wasmDecoder) {
      const res = this.wasmDecoder.finalize();
      if (!res && this.isComplete) {
        throw new Error(
          `Fountain integrity error: checksum mismatch (expected ${(this.checksum ?? 0).toString(16)})`
        );
      }
      return res;
    }
    if (!this.isComplete || this.k === null || this.blockSize === null || this.messageLength === null) {
      return null;
    }
    const full = new Uint8Array(this.k * this.blockSize);
    for (let i = 0; i < this.k; i++) {
      const block = this.solvedBlocks[i];
      if (!block) return null;
      full.set(block, i * this.blockSize);
    }
    const result = full.slice(0, this.messageLength);
    const actual = crc32(result);
    if (actual !== this.checksum) {
      throw new Error(
        `Fountain integrity error: checksum mismatch (expected ${(this.checksum ?? 0).toString(16)}, got ${actual.toString(16)})`
      );
    }
    return result;
  }

  /**
   * Resets the decoder to accept a new stream session.
   */
  public reset(): void {
    if (this.wasmDecoder) {
      try {
        this.wasmDecoder.free();
      } catch {
        // Ignore teardown errors if the WebAssembly instance previously trapped.
      } finally {
        this.wasmDecoder = null;
      }
    }
    this.k = null;
    this.messageLength = null;
    this.checksum = null;
    this.blockSize = null;
    this.cdf = null;
    this.solvedBlocks = [];
    this.solvedCount = 0;
    this.pending = [];
    this.pendingCount = 0;
    this.independentCount = 0;
    this.blockToEquations = [];
    this.receivedSeqNumbers?.clear();
    this.receivedSeqNumbers = null;
    this.droplets = 0;
    this.equationsSinceElimination = 0;
    this.eliminationRuns = 0;
  }
}
