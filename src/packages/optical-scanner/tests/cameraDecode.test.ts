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

  it('delegates oversized frame-pass downscaling to WASM via maxDimension and preserves frame coordinates', () => {
    const srcWidth = 1600;
    const srcHeight = 1200;
    const rgba = new Uint8ClampedArray(srcWidth * srcHeight * 4);

    let capturedPixels: Uint8ClampedArray | Uint8Array | null = null;
    let capturedWidth = 0;
    let capturedHeight = 0;
    let capturedOptions: unknown;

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
        { x: 200, y: 100 },
        { x: 600, y: 100 },
        { x: 600, y: 500 },
        { x: 200, y: 500 },
      ],
      finders: [
        { x: 220, y: 120 },
        { x: 580, y: 120 },
        { x: 220, y: 480 },
      ],
      alignment: null,
      structuredAppend: null,
      fnc1: null,
    };

    const spyReader: QrReader = {
      read: (pixels, width, height, options) => {
        capturedPixels = pixels;
        capturedWidth = width;
        capturedHeight = height;
        capturedOptions = options;
        return [fakeRead];
      },
      readTracked: (...args) => qrReader.readTracked(...args),
    };

    const decoded = decodeCameraCode(spyReader, rgba, srcWidth, srcHeight, 'frame');
    expect(decoded?.text).toBe(TEXT);
    expect(capturedPixels).toBe(rgba);
    expect(capturedWidth).toBe(srcWidth);
    expect(capturedHeight).toBe(srcHeight);
    expect(capturedOptions).toEqual({ maxDimension: FRAME_PASS_MAX_DIMENSION });
    expect(decoded?.corners).toEqual(fakeRead.corners);

    // End-to-end check with the real WASM reader on an oversized frame.
    const big = renderCorpusFrame({ text: TEXT, modulePx: 8, width: 1600, height: 1200 });
    const full = qrReader.read(big.data, big.width, big.height)[0];
    const fromFramePass = decodeCameraCode(qrReader, big.data, big.width, big.height, 'frame');
    expect(fromFramePass?.text).toBe(TEXT);
    expect(full).toBeDefined();
    expect(fromFramePass?.corners).not.toBeNull();
    if (fromFramePass?.corners) {
      for (let i = 0; i < 4; i++) {
        expect(fromFramePass.corners[i].x).toBeCloseTo(full.corners[i].x, -1);
        expect(fromFramePass.corners[i].y).toBeCloseTo(full.corners[i].y, -1);
      }
    }
  });

  it('passes centre crop ROI directly to reader without allocating a cropped RGBA buffer', () => {
    const srcWidth = 1280;
    const srcHeight = 720;
    const rgba = new Uint8ClampedArray(srcWidth * srcHeight * 4);
    const expectedCrop = { left: 280, top: 0, width: 720, height: 720 };

    let capturedPixels: Uint8ClampedArray | Uint8Array | null = null;
    let capturedWidth = 0;
    let capturedHeight = 0;
    let capturedOptions: unknown;

    const spyReader: QrReader = {
      read: (pixels, width, height, options) => {
        capturedPixels = pixels;
        capturedWidth = width;
        capturedHeight = height;
        capturedOptions = options;
        return [];
      },
      readTracked: (...args) => qrReader.readTracked(...args),
    };

    decodeCameraCode(spyReader, rgba, srcWidth, srcHeight, 'centre');
    expect(capturedPixels).toBe(rgba);
    expect(capturedWidth).toBe(srcWidth);
    expect(capturedHeight).toBe(srcHeight);
    expect(capturedOptions).toEqual({ crop: expectedCrop });

    decodeCameraCode(spyReader, rgba, srcWidth, srcHeight, 'inverted');
    expect(capturedPixels).toBe(rgba);
    expect(capturedOptions).toEqual({ invertedOnly: true, crop: expectedCrop });

    // End-to-end check: centre-cropped coordinates match full-frame coordinates.
    const frame = renderCorpusFrame({ text: TEXT, modulePx: 4, width: 1280, height: 720 });
    const full = qrReader.read(frame.data, frame.width, frame.height)[0];
    const fromCentre = decodeCameraCode(qrReader, frame.data, frame.width, frame.height, 'centre');
    expect(fromCentre?.text).toBe(TEXT);
    expect(full).toBeDefined();
    expect(fromCentre?.corners).not.toBeNull();
    if (fromCentre?.corners) {
      for (let i = 0; i < 4; i++) {
        expect(fromCentre.corners[i].x).toBeCloseTo(full.corners[i].x, 0);
        expect(fromCentre.corners[i].y).toBeCloseTo(full.corners[i].y, 0);
      }
    }
  });
});
