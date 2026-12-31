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

/**
 * The QR decoder (#1178): our Rust module `crates/qr-decode`, compiled to
 * `src/wasm/qr-decode.wasm`, behind a synchronous `read` once it has loaded.
 *
 * Load it with {@link loadQrReader} (pages and workers fetch it from the site;
 * Node reads it from disk). Tests and scripts that need it synchronously can
 * call {@link createQrReader} on an instance.
 */
import { ECC_LEVELS, type EccLevel } from '@/packages/core/ecc';
import {
  WASM_STATUS,
  WasmModuleError,
  compileWasmUrl,
  createWasmSingletonLoader,
  instantiateWasm,
  isFatalWasmError,
  type WasmInstance,
  wasmModuleUrl,
} from '@/packages/wasm-runtime';
import { decodeSegments, type QrReadSegment } from './text';

/** The module's URL in a build: Vite emits the file as an asset next to the bundle. */
const QR_DECODE_WASM_URL = new URL('../../../wasm/qr-decode.wasm', import.meta.url);

export type QrReadLevel = EccLevel;

export interface QrPoint {
  x: number;
  y: number;
}

/** Rectangular region of interest within a source frame, in pixels. */
export interface QrCrop {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface QrReadOptions {
  /** Also look for light-on-dark codes. */
  inverted?: boolean;
  /** Look for light-on-dark codes only, skipping the normal-polarity pass. Mutually exclusive with `inverted`. */
  invertedOnly?: boolean;
  /** If nothing is found, try once more with one threshold for the whole frame. */
  global?: boolean;
  /** If nothing is found, try once more at half size (for noise and large modules). */
  half?: boolean;
  /** Scan every other row instead of a step sized to the frame (slower, finds smaller codes). */
  dense?: boolean;
  /** The most codes to return, 1 to 8. Defaults to 1. */
  maxCodes?: number;
  /**
   * Optional longest-side pixel limit for WASM-side box downscaling (quantized to 16-pixel units,
   * up to 4080). Decoded coordinates are rescaled back to original frame pixels.
   */
  maxDimension?: number;
  /**
   * Optional region of interest in source-frame pixels. Only this rectangle is written as luma into
   * the WASM request buffer, and decoded coordinates are offset back into source-frame pixels.
   */
  crop?: QrCrop;
}

/** One code found in a frame. Points are in the frame's pixels. */
export interface QrRead {
  /** The data as text: each segment decoded by its mode and ECI (UTF-8 when it is valid, else Latin-1). */
  text: string;
  /** The data bytes of every segment, in order (Shift JIS for kanji). */
  bytes: Uint8Array;
  segments: QrReadSegment[];
  version: number;
  level: QrReadLevel;
  mask: number;
  /** The code was printed mirrored. */
  mirrored: boolean;
  /** The code was light on dark. */
  inverted: boolean;
  /** Codewords Reed-Solomon corrected. */
  corrected: number;
  /** Top-left, top-right, bottom-right and bottom-left corners of the symbol. */
  corners: [QrPoint, QrPoint, QrPoint, QrPoint];
  /** Centres of the top-left, top-right and bottom-left finder patterns. */
  finders: [QrPoint, QrPoint, QrPoint];
  /** Centre of the alignment pattern used, if any. */
  alignment: QrPoint | null;
  /** Structured append: this symbol's index, the symbol count and the parity. */
  structuredAppend: { index: number; total: number; parity: number } | null;
  /** FNC1: GS1 (first position) or AIM (second position). */
  fnc1: 'gs1' | 'aim' | null;
}

/** A tile whose place and shape are already known, as Prism's tracker knows them. */
export interface QrTile {
  /** The symbol's top-left, top-right, bottom-right and bottom-left corners (its modules' outer edges), in frame pixels. */
  corners: [QrPoint, QrPoint, QrPoint, QrPoint];
  /** 1 to 40. */
  version: number;
  /** Omit to accept any level. */
  level?: QrReadLevel;
  /** Also try the tile as light on dark. */
  inverted?: boolean;
}

/** Reads QR codes from pixels, synchronously. */
export interface QrReader {
  /**
   * @param pixels RGBA (4 bytes a pixel, as in `ImageData`) or grey (1 byte a pixel), row by row.
   * @returns The codes found, best first; empty when there are none.
   */
  read(pixels: Uint8ClampedArray | Uint8Array, width: number, height: number, options?: QrReadOptions): QrRead[];
  /**
   * The Prism fast path: reads up to 8 tiles from their known corners, versions
   * and levels without searching the frame, copying the frame in once.
   * @returns One entry per tile, in order: its code, or null when it does not read as that version and level there.
   */
  readTracked(pixels: Uint8ClampedArray | Uint8Array, width: number, height: number, tiles: readonly QrTile[]): Array<QrRead | null>;
}

const REQUEST_HEADER = 12;
const TILE_RECORD = 4 + 8 * 4;
const ANY_LEVEL = 255;
const CODE_HEADER = 8 + 16 * 4 + 8;
const SEGMENT_RECORD = 16;
/** Frames up to this many pixels a side (8K). Must match `MAX_SIDE` in `crates/qr-decode/src/lib.rs`. */
const MAX_SIDE = 8192;
const MAX_CODES = 8;
/** Request scratch buffers above this size are released after the call so one-off huge frames do not stick in memory. */
const MAX_CACHED_REQUEST_BYTES = 16 * 1024 * 1024;
const FLAG_DENSE = 1;
const FLAG_INVERTED = 2;
const FLAG_GLOBAL = 4;
const FLAG_HALF = 8;
const FLAG_INVERTED_ONLY = 16;
const RESULT_MIRRORED = 1;
const RESULT_INVERTED = 2;
const RESULT_STRUCTURED = 4;
const RESULT_GS1 = 8;
const RESULT_FNC1_SECOND = 16;

function flagsOf(options: QrReadOptions): number {
  return (
    (options.dense ? FLAG_DENSE : 0) |
    (options.inverted ? FLAG_INVERTED : 0) |
    (options.invertedOnly ? FLAG_INVERTED_ONLY : 0) |
    (options.global ? FLAG_GLOBAL : 0) |
    (options.half ? FLAG_HALF : 0)
  );
}

function point(view: DataView, at: number): QrPoint {
  return { x: view.getFloat32(at, true), y: view.getFloat32(at + 4, true) };
}

/**
 * Reads the records out of a `qr_decode` or `qr_decode_tracked` result (layout in
 * `crates/qr-decode/src/lib.rs`). A tracked tile that did not read is a record of
 * zeros, returned as null.
 */
function parseResult(out: Uint8Array): Array<QrRead | null> {
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const reads: Array<QrRead | null> = [];
  let at = 4;
  for (let i = 0; i < out[0]; i++) {
    if (out[at] === 0) {
      reads.push(null);
      at += CODE_HEADER;
      continue;
    }
    const flags = out[at + 3];
    const points = Array.from({ length: 8 }, (_, k) => point(view, at + 8 + k * 8));
    const alignment = points[7];
    const corrected = view.getUint16(at + CODE_HEADER - 8, true);
    const segmentCount = view.getUint16(at + CODE_HEADER - 6, true);
    const length = view.getUint32(at + CODE_HEADER - 4, true);
    const start = at + CODE_HEADER + segmentCount * SEGMENT_RECORD;
    const bytes = out.slice(start, start + length);
    const records = Array.from({ length: segmentCount }, (_, k) => {
      const r = at + CODE_HEADER + k * SEGMENT_RECORD;
      const eci = view.getUint32(r + 4, true);
      return { mode: out[r], eci: eci === 0xffffffff ? null : eci, start: view.getUint32(r + 8, true), length: view.getUint32(r + 12, true) };
    });
    const { text, segments } = decodeSegments(bytes, records);
    reads.push({
      text,
      bytes,
      segments,
      version: out[at],
      level: ECC_LEVELS[out[at + 1]] ?? 'L',
      mask: out[at + 2],
      mirrored: (flags & RESULT_MIRRORED) !== 0,
      inverted: (flags & RESULT_INVERTED) !== 0,
      corrected,
      corners: [points[0], points[1], points[2], points[3]],
      finders: [points[4], points[5], points[6]],
      alignment: Number.isNaN(alignment.x) ? null : alignment,
      structuredAppend: (flags & RESULT_STRUCTURED) !== 0 ? { index: out[at + 4], total: out[at + 5], parity: out[at + 6] } : null,
      fnc1: (flags & RESULT_GS1) !== 0 ? 'gs1' : (flags & RESULT_FNC1_SECOND) !== 0 ? 'aim' : null,
    });
    at = start + length;
  }
  return reads;
}

/** Checks the frame and returns its channels per pixel. */
function channelsOf(pixels: Uint8ClampedArray | Uint8Array, width: number, height: number): number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new WasmModuleError('status', `Expected ${width} x ${height} grey or RGBA pixels, got ${pixels.length} bytes.`);
  }
  if (width > MAX_SIDE || height > MAX_SIDE) {
    throw new WasmModuleError('status', `Frame dimensions ${width} x ${height} exceed maximum side ${MAX_SIDE}.`);
  }
  const channels = pixels.length === width * height ? 1 : 4;
  if (pixels.length !== width * height * channels) {
    throw new WasmModuleError('status', `Expected ${width} x ${height} grey or RGBA pixels, got ${pixels.length} bytes.`);
  }
  return channels;
}

/** The first 12 bytes of either request: width, height, channels and four more bytes. */
function headerOf(length: number, width: number, height: number, tail: [number, number, number, number]): Uint8Array {
  const header = new Uint8Array(length);
  const view = new DataView(header.buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  header.set(tail, 8);
  return header;
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** Converts `wordCount * 4` little-endian RGBA pixels from `src32` into `wordCount` packed BT.601 luma words in `dst32`. */
function writeRgbaRowPacked(
  dst32: Uint32Array,
  dstWordOffset: number,
  src32: Uint32Array,
  srcPixelOffset: number,
  wordCount: number
): void {
  let s = srcPixelOffset;
  for (let w = 0; w < wordCount; w++, s += 4) {
    const p0 = src32[s];
    const p1 = src32[s + 1];
    const p2 = src32[s + 2];
    const p3 = src32[s + 3];
    const y0 = (306 * (p0 & 0xff) + 601 * ((p0 >>> 8) & 0xff) + 117 * ((p0 >>> 16) & 0xff) + 512) >> 10;
    const y1 = (306 * (p1 & 0xff) + 601 * ((p1 >>> 8) & 0xff) + 117 * ((p1 >>> 16) & 0xff) + 512) >> 10;
    const y2 = (306 * (p2 & 0xff) + 601 * ((p2 >>> 8) & 0xff) + 117 * ((p2 >>> 16) & 0xff) + 512) >> 10;
    const y3 = (306 * (p3 & 0xff) + 601 * ((p3 >>> 8) & 0xff) + 117 * ((p3 >>> 16) & 0xff) + 512) >> 10;
    dst32[dstWordOffset + w] = y0 | (y1 << 8) | (y2 << 16) | (y3 << 24);
  }
}

/** Copies greyscale pixels or converts RGBA pixels to BT.601 luma into `dest` at `offset`. */
function writeLuma(
  dest: Uint8Array,
  offset: number,
  pixels: Uint8ClampedArray | Uint8Array,
  channels: number,
  pixelCount: number
): void {
  if (channels === 1) {
    dest.set(pixels, offset);
    return;
  }
  let i = 0;
  if (IS_LITTLE_ENDIAN && (pixels.byteOffset & 3) === 0 && ((dest.byteOffset + offset) & 3) === 0) {
    const words = pixelCount >>> 2;
    if (words > 0) {
      const src32 = new Uint32Array(pixels.buffer, pixels.byteOffset, pixelCount);
      const dst32 = new Uint32Array(dest.buffer, dest.byteOffset + offset, words);
      writeRgbaRowPacked(dst32, 0, src32, 0, words);
      i = words << 2;
    }
  }
  for (let p = i * 4; i < pixelCount; i++, p += 4) {
    dest[offset + i] = (306 * pixels[p] + 601 * pixels[p + 1] + 117 * pixels[p + 2] + 512) >> 10;
  }
}

/** Validates that `crop` is an integer rectangle lying within `width` x `height`. */
function validateCrop(crop: QrCrop, width: number, height: number): void {
  const { left, top, width: cropWidth, height: cropHeight } = crop;
  if (
    !Number.isInteger(left) ||
    !Number.isInteger(top) ||
    !Number.isInteger(cropWidth) ||
    !Number.isInteger(cropHeight) ||
    left < 0 ||
    top < 0 ||
    cropWidth < 1 ||
    cropHeight < 1 ||
    left + cropWidth > width ||
    top + cropHeight > height
  ) {
    throw new WasmModuleError('status', `Invalid crop (${left}, ${top}, ${cropWidth} x ${cropHeight}) for ${width} x ${height} frame.`);
  }
}

/** Copies a cropped rectangle of greyscale or RGBA pixels as BT.601 luma into `dest` at `offset`. */
function writeCroppedLuma(
  dest: Uint8Array,
  offset: number,
  pixels: Uint8ClampedArray | Uint8Array,
  srcWidth: number,
  channels: number,
  left: number,
  top: number,
  cropWidth: number,
  cropHeight: number
): void {
  if (channels === 1) {
    for (let y = 0; y < cropHeight; y++) {
      const from = (top + y) * srcWidth + left;
      dest.set(pixels.subarray(from, from + cropWidth), offset + y * cropWidth);
    }
    return;
  }
  if (IS_LITTLE_ENDIAN && (pixels.byteOffset & 3) === 0 && ((dest.byteOffset + offset) & 3) === 0 && (cropWidth & 3) === 0) {
    const rowWords = cropWidth >>> 2;
    const src32 = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength >>> 2);
    const dst32 = new Uint32Array(dest.buffer, dest.byteOffset + offset, rowWords * cropHeight);
    for (let y = 0; y < cropHeight; y++) {
      writeRgbaRowPacked(dst32, y * rowWords, src32, (top + y) * srcWidth + left, rowWords);
    }
    return;
  }
  for (let y = 0; y < cropHeight; y++) {
    let p = ((top + y) * srcWidth + left) * 4;
    let d = offset + y * cropWidth;
    for (let x = 0; x < cropWidth; x++, p += 4, d++) {
      dest[d] = (306 * pixels[p] + 601 * pixels[p + 1] + 117 * pixels[p + 2] + 512) >> 10;
    }
  }
}

/** Offsets decoded geometry from cropped-ROI pixels back into source-frame pixels. */
function offsetRead(read: QrRead, offsetX: number, offsetY: number): QrRead {
  const shift = ({ x, y }: QrPoint): QrPoint => ({ x: x + offsetX, y: y + offsetY });
  const [c0, c1, c2, c3] = read.corners;
  const [f0, f1, f2] = read.finders;
  return {
    ...read,
    corners: [shift(c0), shift(c1), shift(c2), shift(c3)],
    finders: [shift(f0), shift(f1), shift(f2)],
    alignment: read.alignment ? shift(read.alignment) : null,
  };
}

/** Wraps an instance of the module. The returned reader is synchronous. */
export function createQrReader(instance: WasmInstance): QrReader {
  const decode = instance.fn('qr_decode');
  const decodeTracked = instance.fn('qr_decode_tracked');
  const capacityFor = instance.fn('qr_decode_capacity');

  let requestPtr = 0;
  let requestCap = 0;
  let outPtr = 0;
  let outCap = 0;

  function ensureRequestBuffer(length: number): void {
    if (length <= requestCap) return;
    if (requestPtr !== 0) {
      instance.free(requestPtr, requestCap);
      requestPtr = 0;
      requestCap = 0;
    }
    requestPtr = instance.alloc(length);
    requestCap = length;
  }

  function ensureOutBuffer(length: number): void {
    if (length <= outCap) return;
    if (outPtr !== 0) {
      instance.free(outPtr, outCap);
      outPtr = 0;
      outCap = 0;
    }
    outPtr = instance.alloc(length);
    outCap = length;
  }

  /** Ensures reusable scratch buffers, populates the request, runs `exported`, and parses what it wrote. */
  function call(
    exported: typeof decode,
    name: string,
    requestLength: number,
    maxCodes: number,
    fill: (dest: Uint8Array) => void
  ): Array<QrRead | null> {
    const capacity = capacityFor(maxCodes) >>> 0;
    ensureRequestBuffer(requestLength);
    try {
      ensureOutBuffer(capacity);
      // Rebuild views after any alloc so memory.grow cannot detach prior views.
      fill(new Uint8Array(instance.memory.buffer, requestPtr, requestLength));
      const status = exported(requestPtr, requestLength, outPtr, capacity);
      if (status !== WASM_STATUS.OK) throw new WasmModuleError('status', `${name} failed with status ${status}.`);
      // Parsed in place: rebuild view after `exported` in case WASM grew linear memory.
      return parseResult(new Uint8Array(instance.memory.buffer, outPtr, capacity));
    } finally {
      if (requestCap > MAX_CACHED_REQUEST_BYTES) {
        instance.free(requestPtr, requestCap);
        requestPtr = 0;
        requestCap = 0;
      }
    }
  }

  return {
    read(pixels, width, height, options = {}) {
      const channels = channelsOf(pixels, width, height);
      const crop = options.crop;
      if (crop) validateCrop(crop, width, height);
      const cropLeft = crop?.left ?? 0;
      const cropTop = crop?.top ?? 0;
      const readWidth = crop?.width ?? width;
      const readHeight = crop?.height ?? height;
      const isCropped = crop !== undefined && (cropLeft !== 0 || cropTop !== 0 || readWidth !== width || readHeight !== height);

      const maxCodes = Math.min(MAX_CODES, Math.max(1, Math.floor(options.maxCodes ?? 1)));
      const maxDim = options.maxDimension;
      const downscaleUnit =
        maxDim !== undefined && Number.isFinite(maxDim) && maxDim > 0 && Math.max(readWidth, readHeight) > maxDim
          ? Math.min(255, Math.max(1, Math.round(maxDim / 16)))
          : 0;

      const sendLuma = downscaleUnit === 0 || isCropped;
      const headerChannels = sendLuma ? 1 : channels;
      const pixelCount = readWidth * readHeight;
      const payloadBytes = sendLuma ? pixelCount : pixels.length;
      const header = headerOf(REQUEST_HEADER, readWidth, readHeight, [headerChannels, flagsOf(options), maxCodes, downscaleUnit]);
      const reads = call(decode, 'qr_decode', REQUEST_HEADER + payloadBytes, maxCodes, (dest) => {
        dest.set(header, 0);
        if (!sendLuma) {
          dest.set(pixels, REQUEST_HEADER);
        } else if (isCropped) {
          writeCroppedLuma(dest, REQUEST_HEADER, pixels, width, channels, cropLeft, cropTop, readWidth, readHeight);
        } else {
          writeLuma(dest, REQUEST_HEADER, pixels, channels, pixelCount);
        }
      });
      const found = reads.filter((read): read is QrRead => read !== null);
      if (cropLeft === 0 && cropTop === 0) return found;
      return found.map((read) => offsetRead(read, cropLeft, cropTop));
    },
    readTracked(pixels, width, height, tiles) {
      const channels = channelsOf(pixels, width, height);
      if (tiles.length < 1 || tiles.length > MAX_CODES) {
        throw new WasmModuleError('status', `Expected 1 to ${MAX_CODES} tiles, got ${tiles.length}.`);
      }
      const pixelCount = width * height;
      const header = headerOf(REQUEST_HEADER + tiles.length * TILE_RECORD, width, height, [1, 0, tiles.length, 0]);
      const view = new DataView(header.buffer);
      tiles.forEach((tile, t) => {
        if (!Number.isInteger(tile.version) || tile.version < 1 || tile.version > 40) {
          throw new WasmModuleError('status', `Expected a version from 1 to 40, got ${tile.version}.`);
        }
        const at = REQUEST_HEADER + t * TILE_RECORD;
        header.set([tile.version, tile.level === undefined ? ANY_LEVEL : ECC_LEVELS.indexOf(tile.level), tile.inverted ? FLAG_INVERTED : 0, 0], at);
        tile.corners.forEach((corner, k) => {
          view.setFloat32(at + 4 + k * 8, corner.x, true);
          view.setFloat32(at + 8 + k * 8, corner.y, true);
        });
      });
      return call(decodeTracked, 'qr_decode_tracked', header.length + pixelCount, tiles.length, (dest) => {
        dest.set(header, 0);
        writeLuma(dest, header.length, pixels, channels, pixelCount);
      });
    },
  };
}

const readerLoader = createWasmSingletonLoader<QrReader>((invalidate) =>
  compileWasmUrl(wasmModuleUrl(QR_DECODE_WASM_URL, 'qr-decode.wasm'))
    .then(instantiateWasm)
    .then((instance): QrReader => {
      const reader = createQrReader(instance);
      const resetOnFatal = (error: unknown): never => {
        if (isFatalWasmError(error)) {
          invalidate();
        }
        throw error;
      };
      return {
        read(pixels, width, height, options) {
          try {
            return reader.read(pixels, width, height, options);
          } catch (error: unknown) {
            return resetOnFatal(error);
          }
        },
        readTracked(pixels, width, height, tiles) {
          try {
            return reader.readTracked(pixels, width, height, tiles);
          } catch (error: unknown) {
            return resetOnFatal(error);
          }
        },
      };
    })
    .catch((error: unknown) => {
      throw error instanceof WasmModuleError ? error : new WasmModuleError('compile', 'The QR reader did not load.', { cause: error });
    }),
);

/**
 * Loads the reader once per page or worker. A failed load is not kept, and a
 * runtime or memory trap clears the cached reader so a later call reloads a
 * fresh WebAssembly instance.
 */
export function loadQrReader(): Promise<QrReader> {
  return readerLoader.load();
}
