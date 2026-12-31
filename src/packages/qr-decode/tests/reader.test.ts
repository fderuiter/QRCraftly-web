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
import { WasmInstance, WasmModuleError, compileWasmUrl, instantiateWasm, wasmModuleUrl } from '@/packages/wasm-runtime';
import { qrEncoder } from '../../../../tests/fixtures/qrEncoder';
import { createQrReader, loadQrReader, type QrPoint, type QrReader } from '../index';
import type { QrSegmentInput, QrEncodeOptions } from '@/packages/qr-matrix';

const QR_DECODE_WASM_URL = new URL('../../../wasm/qr-decode.wasm', import.meta.url);

const SCALE = 4;

/** Draws a symbol at `left`, `top` (in pixels) into a white RGBA frame. */
function draw(frame: { data: Uint8ClampedArray; width: number }, value: string | QrSegmentInput[], left: number, top: number, options: QrEncodeOptions = {}, dark = 0, light = 255): number {
  const { size, data } = qrEncoder.create(value, options).modules;
  for (let y = -4 * SCALE; y < (size + 4) * SCALE; y++) {
    for (let x = -4 * SCALE; x < (size + 4) * SCALE; x++) {
      const row = Math.floor(y / SCALE);
      const col = Math.floor(x / SCALE);
      const on = row >= 0 && col >= 0 && row < size && col < size && data[row * size + col] === 1;
      const i = ((top + y) * frame.width + left + x) * 4;
      frame.data.fill(on ? dark : light, i, i + 3);
      frame.data[i + 3] = 255;
    }
  }
  return size * SCALE;
}

function frameOf(width: number, height: number) {
  return { data: new Uint8ClampedArray(width * height * 4).fill(255), width, height };
}

function readOne(reader: QrReader, value: string | QrSegmentInput[], options: QrEncodeOptions = {}) {
  const frame = frameOf(240, 240);
  draw(frame, value, 40, 40, options);
  return reader.read(frame.data, frame.width, frame.height);
}

describe('qr-decode reader (#1178)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads once and reads text, bytes and the symbol', async () => {
    const reader = await loadQrReader();
    expect(await loadQrReader()).toBe(reader);
    const [code, ...rest] = readOne(reader, 'https://qrcraftly.com/ünïcode ✓', { errorCorrectionLevel: 'Q', maskPattern: 3 });
    expect(rest).toEqual([]);
    expect(code.text).toBe('https://qrcraftly.com/ünïcode ✓');
    expect(new TextDecoder().decode(code.bytes)).toBe(code.text);
    expect(code).toMatchObject({ level: 'Q', mask: 3, mirrored: false, inverted: false, structuredAppend: null, fnc1: null });
    expect(code.corners[0].x).toBeCloseTo(40, 0);
    expect(code.corners[0].y).toBeCloseTo(40, 0);
    expect(code.finders).toHaveLength(3);
  });

  it('decodes kanji, ECI and mixed segments as text', async () => {
    const reader = await loadQrReader();
    const kanji = Uint8Array.of(0x93, 0xfa, 0x96, 0x7b);
    const mixed = readOne(reader, [
      { mode: 'numeric', data: '2026' },
      { mode: 'alphanumeric', data: ' QR ' },
      { mode: 'kanji', data: kanji },
    ])[0];
    expect(mixed.text).toBe('2026 QR 日本');
    expect(mixed.segments.map((s) => s.mode)).toEqual(['numeric', 'alphanumeric', 'kanji']);

    const latin = readOne(reader, [{ mode: 'byte', data: Uint8Array.of(0x63, 0x61, 0x66, 0xe9) }], { eci: 3 })[0];
    expect(latin.text).toBe('café');
    expect(latin.segments[0].eci).toBe(3);
    // Without an ECI, bytes that are not UTF-8 read as Latin-1.
    expect(readOne(reader, [{ mode: 'byte', data: Uint8Array.of(0x63, 0x61, 0x66, 0xe9) }])[0].text).toBe('café');
  });

  it('reports structured append', async () => {
    const reader = await loadQrReader();
    const [code] = readOne(reader, 'part two', { structuredAppend: { index: 1, total: 3, parity: 0x5a } });
    expect(code.structuredAppend).toEqual({ index: 1, total: 3, parity: 0x5a });
  });

  it('finds several codes, light-on-dark codes when asked, and grey frames', async () => {
    const reader = await loadQrReader();
    const frame = frameOf(480, 240);
    draw(frame, 'left', 40, 40);
    draw(frame, 'right', 280, 40);
    const both = reader.read(frame.data, frame.width, frame.height, { maxCodes: 4 });
    expect(both.map((c) => c.text).sort()).toEqual(['left', 'right']);

    const dark = frameOf(240, 240);
    draw(dark, 'inverted', 40, 40, {}, 255, 0);
    expect(reader.read(dark.data, 240, 240)).toEqual([]);
    expect(reader.read(dark.data, 240, 240, { inverted: true })[0]).toMatchObject({ text: 'inverted', inverted: true });

    const grey = new Uint8Array(240 * 240);
    for (let i = 0; i < grey.length; i++) grey[i] = dark.data[i * 4];
    expect(reader.read(grey, 240, 240, { inverted: true })[0].text).toBe('inverted');

    // invertedOnly decodes light-on-dark codes, skips normal dark-on-light codes, and rejects inverted + invertedOnly.
    expect(reader.read(dark.data, 240, 240, { invertedOnly: true })[0]).toMatchObject({ text: 'inverted', inverted: true });
    expect(reader.read(frame.data, frame.width, frame.height, { invertedOnly: true })).toEqual([]);
    expect(() => reader.read(dark.data, 240, 240, { inverted: true, invertedOnly: true })).toThrow(/status/);
  });

  it('reads tracked tiles from their corners, versions and levels (the Prism fast path)', async () => {
    const reader = await loadQrReader();
    const frame = frameOf(480, 240);
    const side = draw(frame, 'tile one', 40, 40, { errorCorrectionLevel: 'M' });
    draw(frame, 'tile two', 280, 40, { errorCorrectionLevel: 'M' });
    const [found] = reader.read(frame.data, frame.width, frame.height);
    const corners = (x: number): [QrPoint, QrPoint, QrPoint, QrPoint] => [
      { x, y: 40 },
      { x: x + side, y: 40 },
      { x: x + side, y: 40 + side },
      { x, y: 40 + side },
    ];
    const version = found.version;

    const [one, two, wrongLevel, wrongVersion] = reader.readTracked(frame.data, frame.width, frame.height, [
      { corners: corners(40), version, level: 'M' },
      { corners: corners(280), version },
      { corners: corners(40), version, level: 'H' },
      { corners: corners(40), version: version + 1 },
    ]);
    expect(one).toMatchObject({ text: 'tile one', version, level: 'M', mirrored: false, inverted: false, alignment: null });
    expect(one?.corners).toEqual(corners(40));
    expect(two?.text).toBe('tile two');
    expect(wrongLevel).toBeNull();
    expect(wrongVersion).toBeNull();

    const dark = frameOf(240, 240);
    draw(dark, 'tile one', 40, 40, { errorCorrectionLevel: 'M' }, 255, 0);
    expect(reader.readTracked(dark.data, 240, 240, [{ corners: corners(40), version }])).toEqual([null]);
    expect(reader.readTracked(dark.data, 240, 240, [{ corners: corners(40), version, inverted: true }])[0]).toMatchObject({ text: 'tile one', inverted: true });

    expect(() => reader.readTracked(frame.data, frame.width, frame.height, [])).toThrow(/tiles/);
    expect(() => reader.readTracked(frame.data, frame.width, frame.height, [{ corners: corners(40), version: 41 }])).toThrow(/version/);
    const nan: [QrPoint, QrPoint, QrPoint, QrPoint] = [{ x: Number.NaN, y: 0 }, ...corners(40).slice(1)] as [QrPoint, QrPoint, QrPoint, QrPoint];
    expect(() => reader.readTracked(frame.data, frame.width, frame.height, [{ corners: nan, version }])).toThrow(/status/);
  });

  it('rejects pixels that do not match the size', async () => {
    const reader = await loadQrReader();
    expect(() => reader.read(new Uint8ClampedArray(10), 4, 4)).toThrow(/grey or RGBA/);
    expect(() => reader.read(new Uint8ClampedArray(0), 0, 0)).toThrow();
    expect(reader.read(new Uint8ClampedArray(64 * 64 * 4), 64, 64)).toEqual([]);
  });

  it('reuses WASM scratch buffers across repeated read and readTracked calls and grows cleanly', async () => {
    const mod = await compileWasmUrl(wasmModuleUrl(QR_DECODE_WASM_URL, 'qr-decode.wasm'));
    const instance = await instantiateWasm(mod);
    const allocSpy = vi.spyOn(instance, 'alloc');
    const freeSpy = vi.spyOn(instance, 'free');
    const reader = createQrReader(instance);

    // 1) Initial 240x240 read allocates request (12 + 240*240) and out buffer once.
    const smallA = frameOf(240, 240);
    draw(smallA, 'frame-a', 40, 40);
    expect(reader.read(smallA.data, 240, 240)[0]?.text).toBe('frame-a');
    expect(allocSpy).toHaveBeenCalledTimes(2);
    expect(freeSpy).toHaveBeenCalledTimes(0);

    // 2) Second 240x240 read reuses both buffers with zero new allocations.
    const smallB = frameOf(240, 240);
    draw(smallB, 'frame-b', 40, 40);
    expect(reader.read(smallB.data, 240, 240)[0]?.text).toBe('frame-b');
    expect(allocSpy).toHaveBeenCalledTimes(2);
    expect(freeSpy).toHaveBeenCalledTimes(0);

    // 3) Growing to 360x360 frees and reallocates only the request buffer.
    const medium = frameOf(360, 360);
    draw(medium, 'frame-medium', 60, 60);
    expect(reader.read(medium.data, 360, 360)[0]?.text).toBe('frame-medium');
    expect(allocSpy).toHaveBeenCalledTimes(3);
    expect(freeSpy).toHaveBeenCalledTimes(1);

    // 4) readTracked with 4-channel RGBA grows the request buffer (raw RGBA > 1-channel 360x360).
    const trackedFrame = frameOf(480, 240);
    const side1 = draw(trackedFrame, 'tracked-1', 40, 40, { errorCorrectionLevel: 'M' });
    const side2 = draw(trackedFrame, 'tracked-2', 280, 40, { errorCorrectionLevel: 'M' });
    const [found] = reader.read(trackedFrame.data, 480, 240);
    const version = found.version;
    const makeCorners = (x: number, side: number): [QrPoint, QrPoint, QrPoint, QrPoint] => [
      { x, y: 40 },
      { x: x + side, y: 40 },
      { x: x + side, y: 40 + side },
      { x, y: 40 + side },
    ];

    const singleTracked = reader.readTracked(trackedFrame.data, 480, 240, [{ corners: makeCorners(40, side1), version, level: 'M' }]);
    expect(singleTracked[0]?.text).toBe('tracked-1');
    const allocsAfterSingleTracked = allocSpy.mock.calls.length;
    const freesAfterSingleTracked = freeSpy.mock.calls.length;

    // 5) Growing to 2 tracked tiles grows both request (+36 bytes) and out (capacity for 2 codes), then repeats with 0 allocs.
    const twoTiles = [
      { corners: makeCorners(40, side1), version, level: 'M' as const },
      { corners: makeCorners(280, side2), version, level: 'M' as const },
    ];
    const pair1 = reader.readTracked(trackedFrame.data, 480, 240, twoTiles);
    expect(pair1.map((r) => r?.text)).toEqual(['tracked-1', 'tracked-2']);
    expect(allocSpy.mock.calls.length).toBeGreaterThan(allocsAfterSingleTracked);
    expect(freeSpy.mock.calls.length).toBeGreaterThan(freesAfterSingleTracked);

    const allocsAfterGrow = allocSpy.mock.calls.length;
    const freesAfterGrow = freeSpy.mock.calls.length;
    const pair2 = reader.readTracked(trackedFrame.data, 480, 240, twoTiles);
    expect(pair2.map((r) => r?.text)).toEqual(['tracked-1', 'tracked-2']);
    expect(reader.read(smallA.data, 240, 240)[0]?.text).toBe('frame-a');
    expect(allocSpy).toHaveBeenCalledTimes(allocsAfterGrow);
    expect(freeSpy).toHaveBeenCalledTimes(freesAfterGrow);
  });

  it('converts non-downscaled RGBA to 1-channel BT.601 luma and keeps 4-channel downscale parity', async () => {
    const mod = await compileWasmUrl(wasmModuleUrl(QR_DECODE_WASM_URL, 'qr-decode.wasm'));
    const instance = await instantiateWasm(mod);
    let capturedHeaderChannel = -1;
    let capturedDownscaleByte = -1;
    let capturedWidth = -1;
    let capturedHeight = -1;
    let capturedPayloadLength = -1;
    let capturedPayload: Uint8Array | null = null;
    const originalFn = instance.fn.bind(instance);
    vi.spyOn(instance, 'fn').mockImplementation((name: string) => {
      const target = originalFn(name);
      if (name !== 'qr_decode') return target;
      return (...args: number[]) => {
        const [reqPtr, reqLen] = args;
        const reqBytes = new Uint8Array(instance.memory.buffer, reqPtr, reqLen);
        const view = new DataView(reqBytes.buffer, reqBytes.byteOffset, reqBytes.byteLength);
        capturedWidth = view.getUint32(0, true);
        capturedHeight = view.getUint32(4, true);
        capturedHeaderChannel = reqBytes[8];
        capturedDownscaleByte = reqBytes[11];
        capturedPayload = reqBytes.slice(12);
        capturedPayloadLength = capturedPayload.length;
        return target(...args);
      };
    });

    const reader = createQrReader(instance);
    const width = 240;
    const height = 240;
    const rgba = new Uint8ClampedArray(width * height * 4);
    // Fill with varied non-grey background colors before drawing a colored QR code.
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = 220 + (i % 35);
      rgba[i * 4 + 1] = 200 + ((i * 3) % 55);
      rgba[i * 4 + 2] = 180 + ((i * 7) % 75);
      rgba[i * 4 + 3] = 255;
    }
    const { size, data } = qrEncoder.create('bt601-luma-parity', { errorCorrectionLevel: 'M' }).modules;
    for (let y = -4 * SCALE; y < (size + 4) * SCALE; y++) {
      for (let x = -4 * SCALE; x < (size + 4) * SCALE; x++) {
        const row = Math.floor(y / SCALE);
        const col = Math.floor(x / SCALE);
        const on = row >= 0 && col >= 0 && row < size && col < size && data[row * size + col] === 1;
        const idx = ((40 + y) * width + 40 + x) * 4;
        rgba[idx] = on ? 24 : 230;
        rgba[idx + 1] = on ? 52 : 212;
        rgba[idx + 2] = on ? 88 : 184;
        rgba[idx + 3] = 255;
      }
    }

    const expectedGrey = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < expectedGrey.length; i++, p += 4) {
      expectedGrey[i] = (306 * rgba[p] + 601 * rgba[p + 1] + 117 * rgba[p + 2] + 512) >> 10;
    }

    const fromRgba = reader.read(rgba, width, height);
    expect(capturedWidth).toBe(width);
    expect(capturedHeight).toBe(height);
    expect(capturedHeaderChannel).toBe(1);
    expect(capturedDownscaleByte).toBe(0);
    expect(capturedPayload).toEqual(expectedGrey);

    const fromGrey = reader.read(expectedGrey, width, height);
    expect(capturedHeaderChannel).toBe(1);
    expect(fromRgba).toHaveLength(1);
    expect(fromRgba[0].text).toBe('bt601-luma-parity');
    expect(fromRgba).toEqual(fromGrey);

    // Cropped ROI writes only the cropped 1-channel luma directly and offsets coordinates back to frame pixels.
    const crop = { left: 20, top: 20, width: 180, height: 180 };
    const fromCroppedRgba = reader.read(rgba, width, height, { crop });
    expect(capturedWidth).toBe(crop.width);
    expect(capturedHeight).toBe(crop.height);
    expect(capturedHeaderChannel).toBe(1);
    expect(capturedDownscaleByte).toBe(0);
    expect(capturedPayloadLength).toBe(crop.width * crop.height);
    expect(fromCroppedRgba).toHaveLength(1);
    expect(fromCroppedRgba[0].text).toBe('bt601-luma-parity');
    expect(fromCroppedRgba[0].corners[0].x).toBeCloseTo(40, 0);
    expect(fromCroppedRgba[0].corners[0].y).toBeCloseTo(40, 0);

    const fromCroppedGrey = reader.read(expectedGrey, width, height, { crop });
    expect(fromCroppedGrey).toEqual(fromCroppedRgba);

    expect(() => reader.read(rgba, width, height, { crop: { left: -1, top: 0, width: 10, height: 10 } })).toThrow(WasmModuleError);
    expect(() => reader.read(rgba, width, height, { crop: { left: 200, top: 0, width: 50, height: 10 } })).toThrow(WasmModuleError);

    // maxDimension encodes 16-pixel units into byte 11 and rescales decoded coordinates back to source pixels.
    const downscaled = reader.read(rgba, width, height, { maxDimension: 160 });
    expect(capturedHeaderChannel).toBe(4);
    expect(capturedDownscaleByte).toBe(10);
    expect(downscaled).toHaveLength(1);
    expect(downscaled[0].text).toBe('bt601-luma-parity');
    expect(downscaled[0].corners[0].x).toBeCloseTo(40, -1);
    expect(downscaled[0].corners[0].y).toBeCloseTo(40, -1);
  });

  it('produces bit-exact BT.601 luma for aligned, unaligned, tail-pixel, and odd-width cropped RGBA inputs', async () => {
    const mod = await compileWasmUrl(wasmModuleUrl(QR_DECODE_WASM_URL, 'qr-decode.wasm'));
    const instance = await instantiateWasm(mod);
    let capturedPayload: Uint8Array | null = null;
    const originalFn = instance.fn.bind(instance);
    vi.spyOn(instance, 'fn').mockImplementation((name: string) => {
      const target = originalFn(name);
      if (name !== 'qr_decode') return target;
      return (...args: number[]) => {
        const [reqPtr, reqLen] = args;
        capturedPayload = new Uint8Array(instance.memory.buffer, reqPtr, reqLen).slice(12);
        return target(...args);
      };
    });

    const reader = createQrReader(instance);
    // Odd dimensions (17 x 11 = 187 pixels, 187 % 4 === 3) exercise both packed words and tail pixels.
    const width = 17;
    const height = 11;
    const pixelCount = width * height;
    const byteLength = pixelCount * 4;
    const expectedFull = new Uint8Array(pixelCount);

    // Build an aligned RGBA buffer with varied RGB values and non-255 alpha (including <128 and >=128).
    const aligned = new Uint8ClampedArray(byteLength);
    for (let i = 0; i < pixelCount; i++) {
      const r = (i * 37 + 13) & 0xff;
      const g = (i * 73 + 59) & 0xff;
      const b = (i * 109 + 197) & 0xff;
      const a = (i * 53) & 0xff;
      aligned[i * 4] = r;
      aligned[i * 4 + 1] = g;
      aligned[i * 4 + 2] = b;
      aligned[i * 4 + 3] = a;
      expectedFull[i] = (306 * r + 601 * g + 117 * b + 512) >> 10;
    }

    // 1) Aligned full-frame RGBA with tail pixels.
    reader.read(aligned, width, height);
    expect(capturedPayload).toEqual(expectedFull);

    // 2) Unaligned RGBA subarrays (byteOffset % 4 === 1, 2, 3) must fall back cleanly with bit-exact parity.
    for (const pad of [1, 2, 3]) {
      const backing = new ArrayBuffer(byteLength + pad + 4);
      const unaligned = new Uint8ClampedArray(backing, pad, byteLength);
      unaligned.set(aligned);
      expect(unaligned.byteOffset % 4).toBe(pad);
      reader.read(unaligned, width, height);
      expect(capturedPayload).toEqual(expectedFull);
    }

    // 3) Cropped RGBA: both multiple-of-4 crop width (packed path) and odd crop width (byte-wise fallback).
    const crops = [
      { left: 1, top: 2, width: 12, height: 7 },
      { left: 2, top: 1, width: 13, height: 7 },
    ];
    for (const crop of crops) {
      const expectedCrop = new Uint8Array(crop.width * crop.height);
      for (let y = 0; y < crop.height; y++) {
        for (let x = 0; x < crop.width; x++) {
          expectedCrop[y * crop.width + x] = expectedFull[(crop.top + y) * width + crop.left + x];
        }
      }
      reader.read(aligned, width, height, { crop });
      expect(capturedPayload).toEqual(expectedCrop);

      // Unaligned subarray with the same crop.
      const backing = new ArrayBuffer(byteLength + 3);
      const unaligned = new Uint8ClampedArray(backing, 3, byteLength);
      unaligned.set(aligned);
      reader.read(unaligned, width, height, { crop });
      expect(capturedPayload).toEqual(expectedCrop);
    }
  });

  it('writes 1-byte BT.601 luma with channels = 1 in readTracked and decodes identically to greyscale', async () => {
    const mod = await compileWasmUrl(wasmModuleUrl(QR_DECODE_WASM_URL, 'qr-decode.wasm'));
    const instance = await instantiateWasm(mod);
    let capturedHeaderChannel = -1;
    let capturedReqLen = -1;
    let capturedLuma: Uint8Array | null = null;
    const originalFn = instance.fn.bind(instance);
    vi.spyOn(instance, 'fn').mockImplementation((name: string) => {
      const target = originalFn(name);
      if (name !== 'qr_decode_tracked') return target;
      return (...args: number[]) => {
        const [reqPtr, reqLen] = args;
        const reqBytes = new Uint8Array(instance.memory.buffer, reqPtr, reqLen);
        capturedHeaderChannel = reqBytes[8];
        capturedReqLen = reqLen;
        const tileCount = reqBytes[10];
        capturedLuma = reqBytes.slice(12 + tileCount * 36);
        return target(...args);
      };
    });

    const reader = createQrReader(instance);
    const width = 480;
    const height = 240;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = 224 + (i % 31);
      rgba[i * 4 + 1] = 205 + ((i * 5) % 50);
      rgba[i * 4 + 2] = 190 + ((i * 7) % 65);
      rgba[i * 4 + 3] = 255;
    }

    const drawColored = (value: string, left: number, top: number) => {
      const { size, data } = qrEncoder.create(value, { errorCorrectionLevel: 'M' }).modules;
      for (let y = -4 * SCALE; y < (size + 4) * SCALE; y++) {
        for (let x = -4 * SCALE; x < (size + 4) * SCALE; x++) {
          const row = Math.floor(y / SCALE);
          const col = Math.floor(x / SCALE);
          const on = row >= 0 && col >= 0 && row < size && col < size && data[row * size + col] === 1;
          const idx = ((top + y) * width + left + x) * 4;
          rgba[idx] = on ? 22 : 236;
          rgba[idx + 1] = on ? 48 : 218;
          rgba[idx + 2] = on ? 90 : 192;
          rgba[idx + 3] = 255;
        }
      }
      return size * SCALE;
    };

    const side1 = drawColored('tracked-luma-1', 40, 40);
    const side2 = drawColored('tracked-luma-2', 280, 40);
    const [found] = reader.read(rgba, width, height);
    const makeCorners = (x: number, side: number): [QrPoint, QrPoint, QrPoint, QrPoint] => [
      { x, y: 40 },
      { x: x + side, y: 40 },
      { x: x + side, y: 40 + side },
      { x, y: 40 + side },
    ];
    const tiles = [
      { corners: makeCorners(40, side1), version: found.version, level: 'M' as const },
      { corners: makeCorners(280, side2), version: found.version, level: 'M' as const },
    ];

    const expectedGrey = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < expectedGrey.length; i++, p += 4) {
      expectedGrey[i] = (306 * rgba[p] + 601 * rgba[p + 1] + 117 * rgba[p + 2] + 512) >> 10;
    }

    const fromRgba = reader.readTracked(rgba, width, height, tiles);
    expect(capturedHeaderChannel).toBe(1);
    expect(capturedReqLen).toBe(12 + tiles.length * 36 + width * height);
    expect(capturedLuma).toEqual(expectedGrey);

    const fromGrey = reader.readTracked(expectedGrey, width, height, tiles);
    expect(fromRgba.map((r) => r?.text)).toEqual(['tracked-luma-1', 'tracked-luma-2']);
    expect(fromRgba).toEqual(fromGrey);
  });

  it('accepts MAX_SIDE (8192) frames and rejects larger dimensions before WASM allocation', async () => {
    const mod = await compileWasmUrl(wasmModuleUrl(QR_DECODE_WASM_URL, 'qr-decode.wasm'));
    const instance = await instantiateWasm(mod);
    const allocSpy = vi.spyOn(instance, 'alloc');
    const reader = createQrReader(instance);

    const tile: { corners: [QrPoint, QrPoint, QrPoint, QrPoint]; version: number } = {
      corners: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
      version: 1,
    };

    const expectOversizedStatus = (run: () => unknown): void => {
      try {
        run();
      } catch (error: unknown) {
        expect(error).toBeInstanceOf(WasmModuleError);
        if (error instanceof WasmModuleError) {
          expect(error.kind).toBe('status');
          expect(error.message).toMatch(/8192/);
        }
        return;
      }
      throw new Error('expected WasmModuleError');
    };

    const overGrey = new Uint8Array(8193);
    const overRgba = new Uint8ClampedArray(8193 * 4);
    expectOversizedStatus(() => reader.read(overGrey, 8193, 1));
    expectOversizedStatus(() => reader.read(overGrey, 1, 8193));
    expectOversizedStatus(() => reader.read(overRgba, 8193, 1));
    expectOversizedStatus(() => reader.readTracked(overGrey, 8193, 1, [tile]));
    expectOversizedStatus(() => reader.readTracked(overGrey, 1, 8193, [tile]));
    expect(allocSpy).not.toHaveBeenCalled();

    const maxSideGrey = new Uint8Array(8192).fill(255);
    expect(reader.read(maxSideGrey, 8192, 1)).toEqual([]);
    expect(reader.read(maxSideGrey, 1, 8192)).toEqual([]);
    expect(allocSpy).toHaveBeenCalled();
  });

  it('resets the cached singleton after a WASM trap or memory error without clearing a newer load', async () => {
    const first = await loadQrReader();

    // Non-fatal status errors do not clear the cached singleton.
    expect(() => first.read(new Uint8Array(8193), 8193, 1)).toThrow(WasmModuleError);
    expect(() => first.read(new Uint8ClampedArray(10), 4, 4)).toThrow(WasmModuleError);
    expect(await loadQrReader()).toBe(first);

    // Use a frame larger than any earlier test's cached request buffer so alloc is invoked.
    const probeGrey = new Uint8Array(1000 * 1000).fill(255);
    const trackedTile: { corners: [QrPoint, QrPoint, QrPoint, QrPoint]; version: number } = {
      corners: [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ],
      version: 1,
    };

    // WasmModuleError('memory') clears the singleton so the next load creates a fresh reader.
    vi.spyOn(WasmInstance.prototype, 'alloc').mockImplementationOnce(() => {
      throw new WasmModuleError('memory', 'Simulated OOM');
    });
    expect(() => first.read(probeGrey, 1000, 1000)).toThrow(WasmModuleError);
    const second = await loadQrReader();
    expect(second).not.toBe(first);
    expect(readOne(second, 'recovered-after-memory')[0]?.text).toBe('recovered-after-memory');

    // A stale trap on the previously discarded reader must not clear the newer singleton.
    vi.spyOn(WasmInstance.prototype, 'alloc').mockImplementationOnce(() => {
      throw new WasmModuleError('trap', 'Stale instance trap');
    });
    expect(() => first.read(probeGrey, 1000, 1000)).toThrow(WasmModuleError);
    expect(await loadQrReader()).toBe(second);

    // WasmModuleError('trap') on the active singleton resets it.
    vi.spyOn(WasmInstance.prototype, 'alloc').mockImplementationOnce(() => {
      throw new WasmModuleError('trap', 'Active instance trap');
    });
    expect(() => second.read(probeGrey, 1000, 1000)).toThrow(WasmModuleError);
    const third = await loadQrReader();
    expect(third).not.toBe(second);
    expect(readOne(third, 'recovered-after-trap')[0]?.text).toBe('recovered-after-trap');

    // WebAssembly.RuntimeError on readTracked of the active singleton resets it.
    vi.spyOn(WasmInstance.prototype, 'alloc').mockImplementationOnce(() => {
      throw new WebAssembly.RuntimeError('unreachable');
    });
    expect(() => third.readTracked(probeGrey, 1000, 1000, [trackedTile])).toThrow(WebAssembly.RuntimeError);
    const fourth = await loadQrReader();
    expect(fourth).not.toBe(third);
    expect(readOne(fourth, 'recovered-after-runtime-error')[0]?.text).toBe('recovered-after-runtime-error');
  });
});
