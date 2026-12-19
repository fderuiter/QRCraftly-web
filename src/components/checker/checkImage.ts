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

import { scan } from '@/packages/optical-scanner';
import type { ScanCorners } from '@/packages/optical-scanner';
import type { PixelFrame, ScannabilityStatus } from '@/packages/scannability';
import { createScannabilityEvaluator } from '@/packages/scannability';
import { describeScan, type ScanDescription } from '@/components/scanner/describeScan';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { getLuminanceFromLinearRgb, SRGB_TO_LINEAR_LUT } from '@/packages/core/encoding';
import { QRErrorCorrectionLevel } from '@/packages/core/types';
import { loadQrEncoder } from '@/packages/qr-matrix/encoder';
import { getPrintGuidance } from '@/utils/printGuidance';

/** Side of the square the code is redrawn into for the print simulation, in pixels. */
const CHECK_SIZE = 512;
/** Margin kept around the code when cropping to it, as a fraction of the code's size (about the quiet zone). */
const CROP_MARGIN = 0.15;
/** Longest side, in pixels, an SVG file is drawn at before print checks run. */
const SVG_RASTER_SIZE = 1024;
/** Maximum decoded image pixel count (40 megapixels), matching the scanner's limit. */
const MAX_IMAGE_PIXELS = 40_000_000;
/** Minimum WCAG non-text contrast ratio for reliable print scanning. */
const MIN_PRINT_CONTRAST = 3.0;
/** Minimum relative margin around the detected code corners in the source image to treat the quiet zone as intact. */
const MIN_QUIET_ZONE_MARGIN_FRACTION = 0.05;
/** Minimum fraction of sampled quiet-zone border pixels that must read as light. */
const MIN_QUIET_ZONE_LIGHT_FRACTION = 0.85;

/** Corner point normalized to 0..1 within the cropped preview square. */
export interface NormalizedCorner {
  x: number;
  y: number;
}

/** Pre-print diagnostics derived from the cropped QR pixels and payload density. */
export interface CheckerPrintDiagnostics {
  /** Estimated WCAG luminance contrast ratio between dark and light modules (1..21), or null when unavailable. */
  contrastRatio: number | null;
  /** Whether the contrast ratio meets the print threshold. */
  contrastOk: boolean | null;
  /** Whether a clean light quiet-zone margin was detected around the code perimeter. */
  quietZoneOk: boolean | null;
  /** Estimated module count per side derived from the decoded payload, or null when unavailable. */
  moduleCount: number | null;
  /** Smallest recommended printed width in centimetres from printGuidance, or null when unavailable. */
  minWidthCm: number | null;
}

/** What checking one picture found. */
export type CheckOutcome =
  | { kind: 'unreadable'; message: string }
  | {
      kind: 'read';
      /** What the code holds, described like a scanner result. */
      scan: ScanDescription;
      /** Screen scan and print simulation result; null when the code is blocked, so no verdict is shown for it. */
      status: ScannabilityStatus | null;
      /** Whether the print simulation ran in this browser environment. */
      printSimulationRan?: boolean;
      /** Cropped square preview data URL of the checked code, when canvas capture succeeded. */
      previewDataUrl?: string | null;
      /** Corner points of the detected code normalized to 0..1 within the cropped preview. */
      normalizedCorners?: readonly NormalizedCorner[] | null;
      /** Pre-print diagnostics derived from the cropped pixels and payload density. */
      diagnostics?: CheckerPrintDiagnostics | null;
    };

interface LoadedCheckImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

interface FramedCheckImage {
  frame: PixelFrame;
  previewDataUrl: string | null;
  normalizedCorners: readonly NormalizedCorner[] | null;
  /** Smallest available margin around the corners in the source image, as a fraction of code side length. */
  sourceMarginFraction: number | null;
}

const NOT_FOUND_MESSAGE =
  'No QR code was found in this picture. Try a straighter, sharper picture with the whole code and its blank border in view.';

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function loadSvgImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load SVG image.'));
      img.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.onerror = () => reject(new Error('Failed to read SVG file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Rasterizes an SVG onto an offscreen canvas with a white background at {@link SVG_RASTER_SIZE}
 * on its longest side so it stays well within the 40-megapixel limit.
 */
async function rasterizeSvgForCheck(file: Blob): Promise<LoadedCheckImage | null> {
  if (typeof document === 'undefined' || typeof FileReader === 'undefined') return null;
  const img = await loadSvgImage(file);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  const scale = naturalWidth > 0 && naturalHeight > 0 ? SVG_RASTER_SIZE / Math.max(naturalWidth, naturalHeight) : 0;
  const width = scale > 0 ? Math.max(1, Math.round(naturalWidth * scale)) : SVG_RASTER_SIZE;
  const height = scale > 0 ? Math.max(1, Math.round(naturalHeight * scale)) : SVG_RASTER_SIZE;
  if (width * height > MAX_IMAGE_PIXELS) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return { source: canvas, width, height, close: () => {} };
}

async function loadImageForCheck(file: Blob): Promise<LoadedCheckImage | null> {
  if (file.type === 'image/svg+xml') {
    return rasterizeSvgForCheck(file);
  }
  if (typeof createImageBitmap !== 'function') return null;
  const bitmap = await createImageBitmap(file);
  if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) {
    bitmap.close();
    return null;
  }
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    close: () => bitmap.close(),
  };
}

/**
 * Cuts the code out of the picture and redraws it on a white square, so the print simulation
 * judges the code and not the photo around it.
 * @param image - The decoded picture.
 * @param corners - Where the scanner found the code, when it knows.
 * @returns The redrawn square pixels, preview data URL, and normalized corners, or null when no canvas is available.
 */
function framePixels(image: LoadedCheckImage, corners: ScanCorners | null | undefined): FramedCheckImage | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = CHECK_SIZE;
  canvas.height = CHECK_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  let left = 0;
  let top = 0;
  let size = Math.max(image.width, image.height);
  let sourceMarginFraction: number | null = null;

  if (corners && corners.length >= 3) {
    const xs = corners.map((point) => point.x);
    const ys = corners.map((point) => point.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const side = Math.max(maxX - minX, maxY - minY);
    if (side > 0) {
      const margin = side * CROP_MARGIN;
      size = side + margin * 2;
      left = minX - margin;
      top = minY - margin;
      const minEdge = Math.min(minX, minY, image.width - maxX, image.height - maxY);
      sourceMarginFraction = minEdge / side;
    }
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CHECK_SIZE, CHECK_SIZE);
  const scale = CHECK_SIZE / size;
  ctx.drawImage(image.source, -left * scale, -top * scale, image.width * scale, image.height * scale);

  const frame = ctx.getImageData(0, 0, CHECK_SIZE, CHECK_SIZE);
  let previewDataUrl: string | null = null;
  try {
    const url = canvas.toDataURL('image/png');
    if (typeof url === 'string' && url.startsWith('data:image/')) {
      previewDataUrl = url;
    }
  } catch {
    previewDataUrl = null;
  }

  const normalizedCorners =
    corners && corners.length >= 3
      ? corners.map((point) => ({
          x: clampUnit((point.x - left) / size),
          y: clampUnit((point.y - top) / size),
        }))
      : null;

  return { frame, previewDataUrl, normalizedCorners, sourceMarginFraction };
}

function pixelLuminance(data: Uint8ClampedArray, index: number): number {
  const alpha = data[index + 3];
  if (alpha === 255) {
    return getLuminanceFromLinearRgb(
      SRGB_TO_LINEAR_LUT[data[index]],
      SRGB_TO_LINEAR_LUT[data[index + 1]],
      SRGB_TO_LINEAR_LUT[data[index + 2]],
    );
  }
  const a = alpha / 255;
  const inv = 1 - a;
  const r = Math.round(data[index] * a + 255 * inv);
  const g = Math.round(data[index + 1] * a + 255 * inv);
  const b = Math.round(data[index + 2] * a + 255 * inv);
  return getLuminanceFromLinearRgb(SRGB_TO_LINEAR_LUT[r], SRGB_TO_LINEAR_LUT[g], SRGB_TO_LINEAR_LUT[b]);
}

/**
 * Estimates module contrast ratio and quiet-zone integrity from the cropped QR frame using
 * WCAG relative luminance helpers from `@/packages/core/encoding`.
 */
function analyzeFrameDiagnostics(
  frame: PixelFrame,
  hasCorners: boolean,
  sourceMarginFraction: number | null,
): Pick<CheckerPrintDiagnostics, 'contrastRatio' | 'contrastOk' | 'quietZoneOk'> {
  const { data, width, height } = frame;
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return { contrastRatio: null, contrastOk: null, quietZoneOk: null };
  }

  const marginFraction = hasCorners ? CROP_MARGIN / (1 + 2 * CROP_MARGIN) : 0.1;
  const innerStart = Math.floor(width * marginFraction);
  const innerEnd = Math.ceil(width * (1 - marginFraction));
  const step = Math.max(1, Math.floor(width / 128));

  const innerLuminances: number[] = [];
  for (let y = innerStart; y < innerEnd; y += step) {
    for (let x = innerStart; x < innerEnd; x += step) {
      innerLuminances.push(pixelLuminance(data, (y * width + x) * 4));
    }
  }
  if (innerLuminances.length === 0) {
    return { contrastRatio: null, contrastOk: null, quietZoneOk: null };
  }

  innerLuminances.sort((a, b) => a - b);
  const darkLum = innerLuminances[Math.floor(innerLuminances.length * 0.1)];
  const lightLum = innerLuminances[Math.min(innerLuminances.length - 1, Math.floor(innerLuminances.length * 0.9))];
  const rawRatio = (lightLum + 0.05) / (darkLum + 0.05);
  const contrastRatio = Math.round(rawRatio * 10) / 10;
  const contrastOk = contrastRatio >= MIN_PRINT_CONTRAST;

  // Inspect the quiet-zone ring just outside the detected code area.
  const threshold = (darkLum + lightLum) / 2;
  const ringInner = Math.max(2, Math.floor(innerStart * 0.85));
  let ringTotal = 0;
  let ringLight = 0;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const inOuterRing = x < ringInner || x >= width - ringInner || y < ringInner || y >= height - ringInner;
      if (!inOuterRing) continue;
      ringTotal += 1;
      if (pixelLuminance(data, (y * width + x) * 4) >= threshold) {
        ringLight += 1;
      }
    }
  }

  const marginIntact = sourceMarginFraction === null || sourceMarginFraction >= MIN_QUIET_ZONE_MARGIN_FRACTION;
  const ringClean = ringTotal > 0 ? ringLight / ringTotal >= MIN_QUIET_ZONE_LIGHT_FRACTION : true;
  const quietZoneOk = marginIntact && ringClean;

  return { contrastRatio, contrastOk, quietZoneOk };
}

async function estimatePrintMinimum(payload: string): Promise<Pick<CheckerPrintDiagnostics, 'moduleCount' | 'minWidthCm'>> {
  try {
    const encoder = await loadQrEncoder();
    const symbol = encoder.create(payload, { errorCorrectionLevel: QRErrorCorrectionLevel.M });
    const moduleCount = symbol.modules.size;
    const guidance = getPrintGuidance(1, moduleCount, QRErrorCorrectionLevel.M);
    return { moduleCount, minWidthCm: guidance.minWidthCm };
  } catch {
    return { moduleCount: null, minWidthCm: null };
  }
}

/**
 * Checks a picture of a QR code, even one made elsewhere: reads it, then redraws it and runs the
 * same screen-scan and print-simulation checks the generator runs on its own codes. Everything
 * happens in this browser; the picture is never sent anywhere.
 * @param file - The picture.
 * @returns What the code holds and how well it scans, or why it could not be read.
 */
export async function checkQrImage(file: Blob): Promise<CheckOutcome> {
  const scanned = await scan(file);
  if (scanned.status !== 'pass' || scanned.data === null) {
    return { kind: 'unreadable', message: scanned.error && scanned.error !== 'NOT_FOUND' ? scanned.error : NOT_FOUND_MESSAGE };
  }
  const description = describeScan(scanned.data);
  if (description.blocked) return { kind: 'read', scan: description, status: null };

  // The scanner read it, so the code scans on a screen. The print simulation can only upgrade that.
  let status: ScannabilityStatus = 'digital-pass';
  let printSimulationRan = false;
  let previewDataUrl: string | null = null;
  let normalizedCorners: readonly NormalizedCorner[] | null = null;
  let frameDiagnostics: Pick<CheckerPrintDiagnostics, 'contrastRatio' | 'contrastOk' | 'quietZoneOk'> = {
    contrastRatio: null,
    contrastOk: null,
    quietZoneOk: null,
  };

  const printMinimumPromise = estimatePrintMinimum(scanned.data);

  try {
    const loaded = await loadImageForCheck(file);
    if (loaded) {
      let framed: FramedCheckImage | null = null;
      try {
        framed = framePixels(loaded, scanned.corners);
      } finally {
        loaded.close();
      }
      if (framed) {
        previewDataUrl = framed.previewDataUrl;
        normalizedCorners = framed.normalizedCorners;
        frameDiagnostics = analyzeFrameDiagnostics(framed.frame, Boolean(scanned.corners?.length), framed.sourceMarginFraction);

        const evaluator = createScannabilityEvaluator({
          config: { ...DEFAULT_CONFIG },
        });
        try {
          const assessment = await evaluator.check({ imageData: framed.frame });
          if (assessment) {
            printSimulationRan = true;
            if (assessment.status === 'physical-pass') {
              status = 'physical-pass';
            }
          }
        } finally {
          evaluator.destroy();
        }
      }
    }
  } catch {
    // No canvas or bitmap support: report the screen scan only.
  }

  const printMinimum = await printMinimumPromise;
  const diagnostics: CheckerPrintDiagnostics = {
    ...frameDiagnostics,
    ...printMinimum,
  };

  return {
    kind: 'read',
    scan: description,
    status,
    printSimulationRan,
    previewDataUrl,
    normalizedCorners,
    diagnostics,
  };
}
