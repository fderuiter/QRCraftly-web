/**
 * Camera-frame decoding (#1096): one bounded reader pass per frame, rotating strategies.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { QrRead, QrReader } from '@/packages/qr-decode';
import { qrReader } from '../../../../tests/fixtures/qrReader';
import { renderCorpusFrame } from '../../../../tests/utils/scannerCorpus';
import { type CameraDecodeStrategy } from '../index';
import { FRAME_PASS_MAX_DIMENSION, cameraStrategyFor, decodeCameraCode, decodeCameraFrame as decodeWith } from '../lib/decodeSync';

const readerCalls = { count: 0 };

/** The test reader, counting its passes. */
const countingReader: QrReader = {
  read: (...args) => {
    readerCalls.count += 1;
    return qrReader.read(...args);
  },
  readTracked: (...args) => qrReader.readTracked(...args),
};

const decodeCameraFrame = (data: Uint8ClampedArray, width: number, height: number, strategy: CameraDecodeStrategy) =>
  decodeWith(countingReader, data, width, height, strategy);

const TEXT = 'https://qrcraftly.com/camera-decode';
const STRATEGIES: CameraDecodeStrategy[] = ['centre', 'frame', 'inverted'];

/** Runs the rotation for up to `frames` frames and returns the first decode. */
function decodeWithin(frame: { data: Uint8ClampedArray; width: number; height: number }, frames: number) {
  for (let sequenceId = 1; sequenceId <= frames; sequenceId++) {
    const decoded = decodeCameraFrame(frame.data, frame.width, frame.height, cameraStrategyFor(sequenceId));
    if (decoded) return { decoded, sequenceId };
  }
  return { decoded: null, sequenceId: frames };
}

describe('camera-frame decoding', () => {
  beforeEach(() => {
    readerCalls.count = 0;
  });

  it('runs at most one reader pass on a frame with no code, whatever the strategy', () => {
    const empty = renderCorpusFrame({ text: null });
    for (const pass of STRATEGIES) {
      readerCalls.count = 0;
      expect(decodeCameraFrame(empty.data, empty.width, empty.height, pass)).toBeNull();
      expect(readerCalls.count).toBe(1);
    }
  });

  it('runs one pass on a grainy low-light frame too', () => {
    const grainy = renderCorpusFrame({ text: null, noise: 20 });
    expect(decodeCameraFrame(grainy.data, grainy.width, grainy.height, 'centre')).toBeNull();
    expect(readerCalls.count).toBe(1);
  });

  it('rotates centre crop, whole frame and an inverted pass across frames', () => {
    expect([1, 2, 3, 4, 5].map(cameraStrategyFor)).toEqual(['centre', 'frame', 'centre', 'inverted', 'centre']);
  });

  it('decodes a code in the centre on the first frame', () => {
    const frame = renderCorpusFrame({ text: TEXT, modulePx: 2 });
    expect(decodeWithin(frame, 1)).toEqual({ decoded: TEXT, sequenceId: 1 });
  });

  it('decodes an inverted code within one rotation', () => {
    const frame = renderCorpusFrame({ text: TEXT, invert: true });
    expect(decodeWithin(frame, 4).decoded).toBe(TEXT);
  });

  it('decodes a code through sensor noise', () => {
    const frame = renderCorpusFrame({ text: TEXT, noise: 14 });
    expect(decodeWithin(frame, 4).decoded).toBe(TEXT);
  });

  it('decodes a code away from the centre with the whole-frame pass', () => {
    const frame = renderCorpusFrame({ text: TEXT, modulePx: 4, width: 1280, height: 720 });
    // Shift the code to the left edge, outside the centre square.
    const shifted = new Uint8ClampedArray(frame.data.length).fill(128);
    for (let y = 0; y < frame.height; y++) {
      const row = y * frame.width * 4;
      shifted.set(frame.data.subarray(row + 400 * 4, row + frame.width * 4), row);
    }
    expect(decodeCameraFrame(shifted, frame.width, frame.height, 'centre')).toBeNull();
    expect(decodeCameraFrame(shifted, frame.width, frame.height, 'frame')).toBe(TEXT);
  });

  it('passes invertedOnly option to reader without mutating frame data for inverted strategy', () => {
    let capturedOptions: unknown;
    const testReader: QrReader = {
      read: (_data, _w, _h, options) => {
        capturedOptions = options;
        return [];
      },
      readTracked: (...args) => qrReader.readTracked(...args),
    };
    const frameData = new Uint8ClampedArray([10, 20, 30, 255]);
    const originalCopy = new Uint8ClampedArray(frameData);
    decodeWith(testReader, frameData, 1, 1, 'inverted');
    expect(capturedOptions).toEqual({ invertedOnly: true });
    expect(frameData).toEqual(originalCopy);

    const normal = renderCorpusFrame({ text: TEXT });
    expect(decodeCameraFrame(normal.data, normal.width, normal.height, 'inverted')).toBeNull();
  });

  it('downscales oversized frame passes to a 1-channel luma buffer capped at FRAME_PASS_MAX_DIMENSION and maps corners back', () => {
    const srcWidth = 1600;
    const srcHeight = 1200;
    const rgba = new Uint8ClampedArray(srcWidth * srcHeight * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 100;
      rgba[i + 1] = 150;
      rgba[i + 2] = 200;
      rgba[i + 3] = 255;
    }
    // Set the top-left 2x2 source block to a black/white checkerboard to verify box-averaging
    // (point sampling would yield 0 or 255; box-averaging yields 128).
    const setPixel = (x: number, y: number, v: number) => {
      const idx = (y * srcWidth + x) * 4;
      rgba[idx] = v;
      rgba[idx + 1] = v;
      rgba[idx + 2] = v;
      rgba[idx + 3] = 255;
    };
    setPixel(0, 0, 0);
    setPixel(1, 0, 255);
    setPixel(0, 1, 255);
    setPixel(1, 1, 0);

    let capturedPixels: Uint8ClampedArray | Uint8Array | null = null;
    let capturedWidth = 0;
    let capturedHeight = 0;

    const fakeRead: QrRead = {
      text: TEXT,
      bytes: new Uint8Array([1, 2, 3]),
      segments: [],
      version: 2,
      level: 'M',
      mask: 0,
      mirrored: false,
      inverted: false,
      corrected: 0,
      corners: [
        { x: 100, y: 50 },
        { x: 300, y: 50 },
        { x: 300, y: 250 },
        { x: 100, y: 250 },
      ],
      finders: [
        { x: 110, y: 60 },
        { x: 290, y: 60 },
        { x: 110, y: 240 },
      ],
      alignment: null,
      structuredAppend: null,
      fnc1: null,
    };

    const spyReader: QrReader = {
      read: (pixels, width, height) => {
        capturedPixels = pixels;
        capturedWidth = width;
        capturedHeight = height;
        return [fakeRead];
      },
      readTracked: (...args) => qrReader.readTracked(...args),
    };

    const decoded = decodeCameraCode(spyReader, rgba, srcWidth, srcHeight, 'frame');
    expect(decoded?.text).toBe(TEXT);
    expect(capturedWidth).toBe(FRAME_PASS_MAX_DIMENSION);
    expect(capturedHeight).toBe(600);
    expect(capturedPixels).toBeInstanceOf(Uint8Array);
    expect(capturedPixels).toHaveLength(FRAME_PASS_MAX_DIMENSION * 600);
    // Top-left 2x2 block is a black/white checkerboard: box-average = round(127.5) = 128
    expect(capturedPixels?.[0]).toBe(128);
    // Remaining pixels are uniform RGB(100, 150, 200): (306*100 + 601*150 + 117*200 + 512) >> 10 = 141
    expect(capturedPixels?.[1]).toBe(141);
    expect(decoded?.corners).toEqual([
      { x: 200, y: 100 },
      { x: 600, y: 100 },
      { x: 600, y: 500 },
      { x: 200, y: 500 },
    ]);
  });
});
