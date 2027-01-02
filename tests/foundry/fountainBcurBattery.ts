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
 * A fixed workload for the `fountain-bcur` WebAssembly module whose output must be identical,
 * byte for byte, in Node and in every browser engine. Vitest pins its SHA-256 and Playwright
 * compares each engine's worker digest with Node's.
 */

/** SHA-256 of {@link runFountainBcurBattery}'s output for the committed `src/wasm/fountain-bcur.wasm`. */
export const FOUNTAIN_BCUR_BATTERY_SHA256 = 'cbf00198b1694c393970ab992182cc59d49a1d9dac40c774bebad1db231f13e6';

/**
 * Exercises GF(2) elimination, LT fountain decoding (stopping set + systematic droplets + invalid
 * parameter rejection), and BC-UR single-part and multipart decoding, returning all results as one
 * deterministic byte stream.
 *
 * Playwright copies this function's source into a worker, so it must stay self-contained: no
 * imports, helpers or values from outside its body.
 * @param exports - The raw exports of an instantiated `fountain-bcur.wasm`.
 * @returns The concatenated results.
 */
export function runFountainBcurBattery(exports: WebAssembly.Exports): Uint8Array {
  const call = (name: string, ...args: number[]): number => {
    const target = exports[name];
    if (typeof target !== 'function') throw new Error(`fountain-bcur.wasm has no ${name} export`);
    return Number(Reflect.apply(target, undefined, args));
  };
  const memory = exports.memory;
  if (!(memory instanceof WebAssembly.Memory)) throw new Error('fountain-bcur.wasm does not export its memory');

  const out: number[] = [];
  const pushU32 = (value: number): void => {
    const v = value >>> 0;
    out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  };
  const pushBytes = (bytes: Uint8Array): void => {
    for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
  };
  const withBytes = <T>(bytes: Uint8Array, fn: (ptr: number, len: number) => T): T => {
    const len = bytes.length;
    const ptr = len > 0 ? call('alloc', len) >>> 0 : 0;
    try {
      if (len > 0) new Uint8Array(memory.buffer, ptr, len).set(bytes);
      return fn(ptr, len);
    } finally {
      if (len > 0) call('free', ptr, len);
    }
  };
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let b = 0; b < 8; b++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  // 1. GF(2) Gauss-Jordan solver: full-rank 4x4 system and underdetermined 2x3 system.
  const gf2Cases: Array<{
    blockSize: number;
    unknowns: number[];
    equations: Array<{ cols: number[]; data: number[] }>;
  }> = [
    {
      blockSize: 4,
      unknowns: [0, 1, 2, 3],
      equations: [
        { cols: [0, 1], data: [10, 20, 30, 40] },
        { cols: [1, 2], data: [5, 15, 25, 35] },
        { cols: [2, 3], data: [1, 2, 3, 4] },
        { cols: [0, 1, 3], data: [15, 19, 27, 47] },
      ],
    },
    {
      blockSize: 3,
      unknowns: [0, 1, 2],
      equations: [
        { cols: [0, 1], data: [0xaa, 0x55, 0x11] },
        { cols: [1, 2], data: [0x0f, 0xf0, 0x33] },
      ],
    },
  ];

  for (const tc of gf2Cases) {
    const solver = call('fountain_gf2_solver_new', tc.blockSize) >>> 0;
    for (const eq of tc.equations) {
      const cols = new Uint32Array(eq.cols);
      const colsBytes = new Uint8Array(cols.buffer, cols.byteOffset, cols.byteLength);
      const dataBytes = new Uint8Array(eq.data);
      withBytes(colsBytes, (colsPtr) => {
        withBytes(dataBytes, (dataPtr, dataLen) => {
          call('fountain_gf2_solver_add_eq', solver, colsPtr, eq.cols.length, dataPtr, dataLen);
        });
      });
    }
    const unk = new Uint32Array(tc.unknowns);
    const unkBytes = new Uint8Array(unk.buffer, unk.byteOffset, unk.byteLength);
    const rank = withBytes(unkBytes, (unkPtr) => call('fountain_gf2_solver_solve', solver, unkPtr, tc.unknowns.length) >>> 0);
    pushU32(rank);

    const solvedCount = call('fountain_gf2_solver_solved_count', solver) >>> 0;
    pushU32(solvedCount);
    for (let i = 0; i < solvedCount; i++) {
      pushU32(call('fountain_gf2_solver_get_solved_key', solver, i) >>> 0);
      const dataPtr = call('fountain_gf2_solver_get_solved_data', solver, i) >>> 0;
      pushBytes(new Uint8Array(memory.buffer, dataPtr, tc.blockSize));
    }

    const resCount = call('fountain_gf2_solver_residual_count', solver) >>> 0;
    pushU32(resCount);
    for (let i = 0; i < resCount; i++) {
      const colsLen = call('fountain_gf2_solver_get_residual_cols_len', solver, i) >>> 0;
      const colsPtr = call('fountain_gf2_solver_get_residual_cols_ptr', solver, i) >>> 0;
      const dataPtr = call('fountain_gf2_solver_get_residual_data', solver, i) >>> 0;
      pushU32(colsLen);
      pushBytes(new Uint8Array(memory.buffer, colsPtr, colsLen * 4));
      pushBytes(new Uint8Array(memory.buffer, dataPtr, tc.blockSize));
    }
    call('fountain_gf2_solver_free', solver);
  }

  // 2. FountainDecoder: invalid params rejected, stopping set via ingest_equation, systematic droplets.
  pushU32(call('fountain_decoder_new', 0, 8, 0, 8) >>> 0);
  pushU32(call('fountain_decoder_new', 65537, 65537 * 8, 0, 8) >>> 0);
  pushU32(call('fountain_decoder_new', 4, 32, 0, 0) >>> 0);

  const k = 4;
  const blockSize = 13;
  const blocks: Uint8Array[] = [];
  const message = new Uint8Array(k * blockSize);
  for (let i = 0; i < k; i++) {
    const blk = new Uint8Array(blockSize);
    for (let b = 0; b < blockSize; b++) blk[b] = (i * 53 + b * 19 + 5) & 0xff;
    blocks.push(blk);
    message.set(blk, i * blockSize);
  }
  const msgCrc = crc32(message);

  // 2a. Stopping set solved via Gaussian elimination
  const stopHandle = call('fountain_decoder_new', k, message.length, msgCrc, blockSize) >>> 0;
  for (const cols of [[0, 1], [1, 2], [2, 3], [0, 2], [0, 1, 3]]) {
    const data = new Uint8Array(blockSize);
    for (const c of cols) {
      for (let b = 0; b < blockSize; b++) data[b] ^= blocks[c][b];
    }
    const idx = new Uint32Array(cols);
    const idxBytes = new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength);
    const adv = withBytes(idxBytes, (idxPtr) =>
      withBytes(data, (dataPtr, dataLen) => call('fountain_decoder_ingest_equation', stopHandle, idxPtr, cols.length, dataPtr, dataLen) >>> 0),
    );
    pushU32(adv);
    pushU32(call('fountain_decoder_progress', stopHandle) >>> 0);
    pushU32(call('fountain_decoder_rank', stopHandle) >>> 0);
    pushU32(call('fountain_decoder_elimination_passes', stopHandle) >>> 0);
  }
  pushU32(call('fountain_decoder_is_complete', stopHandle) >>> 0);
  const stopPtr = call('fountain_decoder_finalize', stopHandle) >>> 0;
  const stopLen = call('fountain_decoder_finalize_len', stopHandle) >>> 0;
  pushU32(stopLen);
  if (stopPtr !== 0 && stopLen > 0) pushBytes(new Uint8Array(memory.buffer, stopPtr, stopLen));
  call('fountain_decoder_free', stopHandle);

  // 2b. Systematic droplets via ingest_droplet
  const sysHandle = call('fountain_decoder_new', k, message.length, msgCrc, blockSize) >>> 0;
  for (let seq = 1; seq <= k; seq++) {
    const adv = withBytes(blocks[seq - 1], (dataPtr, dataLen) =>
      call('fountain_decoder_ingest_droplet', sysHandle, seq, dataPtr, dataLen) >>> 0,
    );
    pushU32(adv);
  }
  pushU32(call('fountain_decoder_is_complete', sysHandle) >>> 0);
  const sysPtr = call('fountain_decoder_finalize', sysHandle) >>> 0;
  const sysLen = call('fountain_decoder_finalize_len', sysHandle) >>> 0;
  pushU32(sysLen);
  if (sysPtr !== 0 && sysLen > 0) pushBytes(new Uint8Array(memory.buffer, sysPtr, sysLen));
  call('fountain_decoder_free', sysHandle);

  // 3. BcUrDecoder: invalid input, single-part UR, and multipart UR stream.
  const encoder = new TextEncoder();
  const bcur = call('bcur_decoder_new') >>> 0;
  const ingestUr = (text: string): void => {
    const bytes = encoder.encode(text);
    const code = withBytes(bytes, (ptr, len) => call('bcur_decoder_ingest_str', bcur, ptr, len) >>> 0);
    pushU32(code);
    pushU32(call('bcur_decoder_received_count', bcur) >>> 0);
    pushU32(call('bcur_decoder_seq_len', bcur) >>> 0);
    if (code === 2) {
      pushU32(call('bcur_decoder_result_kind', bcur) >>> 0);
      const typePtr = call('bcur_decoder_ur_type_ptr', bcur) >>> 0;
      const typeLen = call('bcur_decoder_ur_type_len', bcur) >>> 0;
      pushU32(typeLen);
      if (typePtr !== 0 && typeLen > 0) pushBytes(new Uint8Array(memory.buffer, typePtr, typeLen));
      const resPtr = call('bcur_decoder_result_ptr', bcur) >>> 0;
      const resLen = call('bcur_decoder_result_len', bcur) >>> 0;
      pushU32(resLen);
      if (resPtr !== 0 && resLen > 0) pushBytes(new Uint8Array(memory.buffer, resPtr, resLen));
    }
  };

  ingestUr('not-a-valid-ur');
  ingestUr('ur:bytes/gagygmfxjphsiyjyjzkksojozccl');
  call('bcur_decoder_reset', bcur);

  const multipart = [
    'ur:bytes/1-4/lpadaacskncyzenedylshdcthdksbddygoknnesswlbaeohdkioestwpbyenhplaonsgwsbbeshylspdsnwzchvabbrefl',
    'ur:bytes/2-4/lpaoaacskncyzenedylshdctfnhslnpytiykcyfhieldplteyacafwiolkpatbzocxfeimmyqztazecnfdjnmoroflmwke',
    'ur:bytes/3-4/lpaxaacskncyzenedylshdctrluoaddsgrjomdrduraadtgljkmkryvoatdwgykondrtvwbkdlghkknnsrvsbtlubscefz',
    'ur:bytes/4-4/lpaaaacskncyzenedylshdcteyhgkeoyswwmbeechtlboxsowybwethllfossfwncmfrhnlppktkwkcffmaeaeoycmmums',
  ];
  for (const part of multipart) ingestUr(part);
  call('bcur_decoder_free', bcur);

  pushU32(call('abi_version') >>> 0);
  return new Uint8Array(out);
}
