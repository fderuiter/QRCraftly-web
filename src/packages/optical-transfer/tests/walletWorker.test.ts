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

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QrSymbolEncoder } from '@/packages/qr-matrix/encoder';
import { BcUrDecoder, type BcUrIngest } from '../bcur';
import { TRANSFER_DENSITY_PROFILES } from '../index';

type Handler = (event: { data: unknown }) => Promise<void> | void;
type Posted = { type: string; [key: string]: unknown };

const globalScope = globalThis as unknown as {
  self: unknown;
  onmessage: Handler | null;
  postMessage: (message: Posted) => void;
};

let sliceHandler: Handler;
let qrEncoder: QrSymbolEncoder;
let posted: Posted[] = [];
let qrCalls: Array<{ text: string; ecc: string | undefined; version: number }> = [];

async function pump(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await sliceHandler({ data: { type: 'ACK', payload: { index: i } } });
  }
}

describe('worker-slice wallet-compatible BC-UR mode', () => {
  beforeAll(async () => {
    globalScope.self = globalThis;
    vi.resetModules();
    await import('../worker-slice');
    sliceHandler = globalScope.onmessage as Handler;
    const { loadQrEncoder } = await import('@/packages/qr-matrix/encoder');
    qrEncoder = await loadQrEncoder();
  });

  beforeEach(() => {
    posted = [];
    qrCalls = [];
    globalScope.postMessage = (message: Posted) => posted.push(message);
    const realCreate = qrEncoder.create.bind(qrEncoder);
    vi.spyOn(qrEncoder, 'create').mockImplementation((value, options) => {
      const text = typeof value === 'string' ? value : '';
      qrCalls.push({ text, ecc: options?.errorCorrectionLevel, version: options?.version ?? 0 });
      return realCreate(value, options);
    });
  });

  afterEach(async () => {
    await sliceHandler({ data: { type: 'STOP' } });
    vi.restoreAllMocks();
  });

  it('encodes uppercase ur:bytes parts in the worker that BcUrDecoder reassembles across loss', async () => {
    const file = Uint8Array.from({ length: 700 }, (_, i) => (i * 37 + 11) & 0xff);
    await sliceHandler({
      data: {
        type: 'START',
        payload: {
          file: new File([file], 'seed.bin', { type: 'application/octet-stream' }),
          fps: 15,
          density: 'balanced',
          wallet: true,
        },
      },
    });
    await pump(36);

    const { errorCorrectionLevel, maxVersion } = TRANSFER_DENSITY_PROFILES.balanced;
    expect(qrCalls.length).toBeGreaterThan(20);
    for (const call of qrCalls) {
      expect(call.text).toMatch(/^UR:BYTES\/\d+-\d+\/[A-Z]+$/);
      expect(call.ecc).toBe(errorCorrectionLevel);
      expect(call.version).toBe(maxVersion);
    }

    // Does not emit INITIALIZED (wallet streams are not Prism fountain sessions).
    expect(posted.some((m) => m.type === 'INITIALIZED')).toBe(false);
    expect(posted.some((m) => m.type === 'PROGRESS')).toBe(true);
    expect(posted.filter((m) => m.type === 'FRAME').length).toBe(qrCalls.length);

    // Pure parts first, then mixed ones: a receiver that missed every other part still finishes.
    const decoder = new BcUrDecoder();
    let outcome: BcUrIngest = { status: 'rejected' };
    for (const [index, call] of qrCalls.entries()) {
      if (index % 2 === 0 || outcome.status === 'complete') continue;
      outcome = decoder.ingest(call.text);
    }
    expect(outcome).toMatchObject({ status: 'complete', result: { type: 'bytes', content: { kind: 'file', bytes: file } } });
  });

  it('enforces MAX_BCUR_FRAGMENTS and posts ERROR without generating frames (#1302)', async () => {
    // Reliable frames carry 19-byte fragments, so 2 MB exceeds MAX_BCUR_FRAGMENTS (65,536).
    const file = new File([new Uint8Array(2_000_000)], 'big.bin', { type: 'application/octet-stream' });
    await sliceHandler({
      data: {
        type: 'START',
        payload: { file, fps: 15, density: 'reliable', wallet: true },
      },
    });

    const err = posted.find((m) => m.type === 'ERROR');
    expect(err?.message).toMatch(/too large for wallet-compatible mode/);
    expect(posted.filter((m) => m.type === 'FRAME')).toHaveLength(0);
    expect(qrCalls).toHaveLength(0);
  }, 20_000);

  it('clears wallet encoder state on STOP so subsequent ACK/HEAL emit nothing', async () => {
    const file = new File([new Uint8Array(400)], 'small.bin', { type: 'application/octet-stream' });
    await sliceHandler({
      data: {
        type: 'START',
        payload: { file, fps: 15, density: 'balanced', wallet: true },
      },
    });
    expect(posted.filter((m) => m.type === 'FRAME').length).toBeGreaterThan(0);

    await sliceHandler({ data: { type: 'STOP' } });
    posted = [];
    qrCalls = [];

    await sliceHandler({ data: { type: 'ACK', payload: { index: 0 } } });
    await sliceHandler({ data: { type: 'HEAL', payload: { lastAckedIndex: 0 } } });
    expect(posted).toEqual([]);
    expect(qrCalls).toEqual([]);
  });
});
