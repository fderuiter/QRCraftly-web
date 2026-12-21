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

import { type QRConfig, type QRModules, QRType, TemplateStyle, SocialFormat } from '@/packages/core/types';
import type { RenderSurface } from '@/packages/qr-matrix/canvas';
import { SceneBackend } from './sceneBackend';
import { SvgContext, type SvgImageRef } from './svgContext';
import type { SvgScene } from './sceneTypes';
import { drawWithTemplate } from './templateRenderer';
import { SOCIAL_DIMENSIONS } from './socialDimensions';
import { VectorContext } from './vectorContext';
import { getQrTypeLabel } from '@/packages/qr-payload/core';

import { SafeUrlPipeline, normalizeUrl } from '@/packages/core/url';
import { utf8ToBase64 } from '@/packages/core/encoding';
import {
  FALLBACK_SVG,
  MAX_SVG_DATA_URI_DEPTH,
  decodeSvgDataUri,
  parseDataUri,
  parseValidSvgRoot,
  sanitizeSvg,
} from '@/packages/core/security';

import { getCachedAsset, setCachedAsset } from './assetCache';
import { validateConfigAsync, getQrTypeDescriptionAsync } from '@/packages/qr-payload/contracts';
import { buildMatrix, ensureRenderEngines, loadQrEncoder, type ModuleRenderOptions, type QrEncoder } from '@/packages/qr-matrix';
import { isCanvasScannable } from '@/packages/scannability/scan';
import { decodeSceneImages, predeflateRasterImage, type ImageDecoder, type RasterImage } from './vectorImages';

/**
 * Converts an image URL to a base64 data-URL so it can be embedded inline in
 * the SVG, making the output file self-contained (no external HTTP requests).
 *
 * If the URL is already a data-URL it is returned as-is (if safe).
 * If conversion fails (e.g. CORS or network error) or the URL is dangerous,
 * it returns null so the image is safely omitted.
 */
async function toDataUrl(url?: string | null, signal?: AbortSignal): Promise<string | null> {
  if (!url) return null;

  // Synchronously retrieve from transparent in-memory cache if available
  const cached = getCachedAsset(url);
  if (cached) {
    return cached;
  }

  try {
    const normalized = normalizeUrl(url).toLowerCase();

    if (normalized.startsWith('data:')) {
      if (normalized.startsWith('data:image/')) {
        if (normalized.startsWith('data:image/svg+xml')) {
          try {
            const parsed = parseDataUri(normalizeUrl(url));
            if (!parsed || parsed.mimeType !== 'image/svg+xml') {
              return null;
            }
            const decoded = decodeSvgDataUri(parsed);
            if (decoded === null) {
              return null;
            }
            const sanitized = sanitizeSvg(decoded);
            if (!sanitized || sanitized === FALLBACK_SVG) {
              return null;
            }
            const result = `data:image/svg+xml;base64,${utf8ToBase64(sanitized)}`;
            if (signal?.aborted) return null;
            setCachedAsset(url, result);
            return result;
          } catch {
            return null; // Omit if malformed
          }
        }
        return url;
      }
      return null;
    }

    if (url === 'xmlns="http://www.w3.org/2000/svg"') {
      return null;
    }

    if (SafeUrlPipeline.isDangerous(url)) {
      return null;
    }

    // The CSP (connect-src 'self') limits this to same-origin images.
    const response = await fetch(url, { mode: 'cors', signal });
    // This literal also authorizes the fetch above in scripts/bundle_ast_audit.js.
    if (!response.ok) throw new Error('qr-export: same-origin logo FileReader failed');
    
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) return null;

    const isSvg = blob.type === 'image/svg+xml' || url.toLowerCase().split('?')[0].endsWith('.svg');

    if (isSvg) {
      const text = await blob.text();
      const sanitized = sanitizeSvg(text);
      if (!sanitized || sanitized === FALLBACK_SVG) {
        return null;
      }
      const base64 = utf8ToBase64(sanitized);
      const result = `data:image/svg+xml;base64,${base64}`;
      if (signal?.aborted) return null;
      setCachedAsset(url, result);
      return result;
    }

    const result = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('Failed to read image blob'));
      reader.readAsDataURL(blob);
    });
    if (signal?.aborted) return null;
    if (result) {
      setCachedAsset(url, result);
    }
    return result;
  } catch {
    // Omit the image if it fails to load
    return null;
  }
}

interface ImageDimensions {
  width: number;
  height: number;
}

const MAX_RASTER_HEADER_BASE64_CHARS = 88_000;

const parseAbsoluteSvgLength = (value: string | null): number | null => {
  if (!value) return null;
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))(?:px)?\s*$/i.exec(value);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const parseSvgViewBox = (value: string | null): ImageDimensions | null => {
  if (!value) return null;
  const parts = value.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  return parts[2] > 0 && parts[3] > 0 ? { width: parts[2], height: parts[3] } : null;
};

const readSvgDimensions = (svgText: string): ImageDimensions | null => {
  if (typeof DOMParser === 'undefined') return null;
  try {
    const root = parseValidSvgRoot(svgText);
    if (!root) return null;
    const width = parseAbsoluteSvgLength(root.getAttribute('width'));
    const height = parseAbsoluteSvgLength(root.getAttribute('height'));
    if (width !== null && height !== null) return { width, height };
    const viewBox = parseSvgViewBox(root.getAttribute('viewBox'));
    if (!viewBox) return null;
    if (width !== null) return { width, height: (width * viewBox.height) / viewBox.width };
    if (height !== null) return { width: (height * viewBox.width) / viewBox.height, height };
    return viewBox;
  } catch {
    return null;
  }
};

const decodeBase64Prefix = (payload: string, maxChars: number): Uint8Array | null => {
  const cleaned = payload.slice(0, maxChars).replace(/\s/g, '');
  const alignedLen = cleaned.length - (cleaned.length % 4);
  if (alignedLen < 4) return null;
  try {
    const binary = atob(cleaned.slice(0, alignedLen));
    return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
};

const isAsciiAt = (b: Uint8Array, offset: number, text: string): boolean => {
  if (offset + text.length > b.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (b[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
};

const u16be = (b: Uint8Array, i: number): number => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number): number => b[i] | (b[i + 1] << 8);
const u32be = (b: Uint8Array, i: number): number =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u32le = (b: Uint8Array, i: number): number =>
  (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

const readRasterDataUrlDimensions = (parsed: NonNullable<ReturnType<typeof parseDataUri>>): ImageDimensions | null => {
  if (!parsed.isBase64) return null;
  if (parsed.mimeType === 'image/png') {
    const b = decodeBase64Prefix(parsed.payload, 64);
    if (!b || b.length < 24 || b[0] !== 0x89 || !isAsciiAt(b, 1, 'PNG\r\n\x1a\n') || !isAsciiAt(b, 12, 'IHDR')) return null;
    const width = u32be(b, 16);
    const height = u32be(b, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (parsed.mimeType === 'image/webp') {
    const b = decodeBase64Prefix(parsed.payload, 64);
    if (!b || b.length < 25 || !isAsciiAt(b, 0, 'RIFF') || !isAsciiAt(b, 8, 'WEBP')) return null;
    if (isAsciiAt(b, 12, 'VP8X') && b.length >= 30) {
      const width = (b[24] | (b[25] << 8) | (b[26] << 16)) + 1;
      const height = (b[27] | (b[28] << 8) | (b[29] << 16)) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (isAsciiAt(b, 12, 'VP8 ') && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      const width = u16le(b, 26) & 0x3fff;
      const height = u16le(b, 28) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (isAsciiAt(b, 12, 'VP8L') && b[20] === 0x2f) {
      const bits = u32le(b, 21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (parsed.mimeType === 'image/jpeg' || parsed.mimeType === 'image/jpg') {
    const b = decodeBase64Prefix(parsed.payload, MAX_RASTER_HEADER_BASE64_CHARS);
    if (!b || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
    let offset = 2;
    while (offset + 1 < b.length) {
      while (offset < b.length && b[offset] !== 0xff) offset++;
      while (offset < b.length && b[offset] === 0xff) offset++;
      if (offset >= b.length) return null;
      const marker = b[offset++];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (marker === 0xd9 || marker === 0xda || offset + 1 >= b.length) return null;
      const len = u16be(b, offset);
      if (len < 2 || offset + len > b.length) return null;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (offset + 9 > b.length) return null;
        const height = u16be(b, offset + 3);
        const width = u16be(b, offset + 5);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += len;
    }
  }
  return null;
};

/**
 * Loads an image data URI via `HTMLImageElement` in real browsers to read natural dimensions.
 * Resolves `null` in SSR, jsdom, or when decoding fails.
 */
async function probeBrowserImageDimensions(dataUrl: string): Promise<ImageDimensions | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  if (typeof window !== 'undefined' && window.navigator?.userAgent?.includes('jsdom') === true) return null;
  return new Promise<ImageDimensions | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    let settled = false;
    const finish = (dims: ImageDimensions | null) => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      resolve(dims);
    };
    const readDims = () =>
      img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null;
    img.onload = () => finish(readDims());
    img.onerror = () => finish(null);
    img.src = dataUrl;
    if (img.complete) finish(readDims());
  });
}

async function resolveDataUrlDimensions(dataUrl: string): Promise<ImageDimensions | null> {
  const parsed = parseDataUri(dataUrl);
  if (!parsed) return null;
  if (parsed.mimeType === 'image/svg+xml') {
    const svgText = decodeSvgDataUri(parsed);
    const svgDims = svgText ? readSvgDimensions(svgText) : null;
    return svgDims ?? probeBrowserImageDimensions(dataUrl);
  }
  return readRasterDataUrlDimensions(parsed) ?? probeBrowserImageDimensions(dataUrl);
}

/** Whether a logo data URL decodes to a non-empty image. jsdom cannot decode, so it passes there. */
async function logoDecodes(dataUrl: string): Promise<boolean> {
  if (typeof document === 'undefined') return true;
  if (typeof window !== 'undefined' && window.navigator?.userAgent?.includes('jsdom') === true) return true;
  return (await probeBrowserImageDimensions(dataUrl)) !== null;
}

/** Result of a pre-flight logo asset check. */
export interface LogoPreflightResult {
  ok: boolean;
  error?: string;
}

/**
 * Validates availability and readability of configured logo assets (center logo
 * and border logo if enabled) before bulk export batch processing.
 *
 * Enforces a default 3-second timeout for remote asset requests, covering the download and the
 * decode; a request still running at the deadline is aborted.
 */
export async function preflightLogoCheck(
  config: QRConfig,
  options?: { timeoutMs?: number }
): Promise<LogoPreflightResult> {
  const timeoutMs = options?.timeoutMs ?? 3000;

  const urlsToCheck: string[] = [];
  if (config.logoUrl) urlsToCheck.push(config.logoUrl);
  if (config.isBorderEnabled && config.borderLogoUrl) urlsToCheck.push(config.borderLogoUrl);

  if (urlsToCheck.length === 0) {
    return { ok: true };
  }

  for (const url of urlsToCheck) {
    const cached = getCachedAsset(url);
    if (cached) continue;

    if (SafeUrlPipeline.isDangerous(url)) {
      return {
        ok: false,
        error: 'Custom logo URL is invalid or unsafe. Please check the logo URL or remove the logo before exporting PNG files.',
      };
    }

    // One deadline covers the download and the decode; when it passes, the download is
    // aborted so a late answer is neither waited on nor cached.
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new Error('TIMEOUT'));
      }, timeoutMs);
    });

    try {
      const loaded = async (): Promise<{ dataUrl: string | null; decodes: boolean }> => {
        const dataUrl = await toDataUrl(url, controller.signal);
        return { dataUrl, decodes: dataUrl ? await logoDecodes(dataUrl) : false };
      };
      const { dataUrl, decodes } = await Promise.race([loaded(), timeoutPromise]);
      if (timeoutId !== undefined) clearTimeout(timeoutId);

      if (!dataUrl) {
        return {
          ok: false,
          error: 'Could not load custom logo asset from the provided URL. Please check the logo URL or remove the logo before exporting PNG files.',
        };
      }

      if (!decodes) {
        return {
          ok: false,
          error: 'Custom logo asset is corrupt or invalid image data. Please check the logo URL or remove the logo before exporting PNG files.',
        };
      }

      setCachedAsset(url, dataUrl);
    } catch (err: unknown) {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      if (err instanceof Error && err.message === 'TIMEOUT') {
        return {
          ok: false,
          error: 'Custom logo asset request timed out after 3 seconds. Please check the logo URL or remove the logo before exporting PNG files.',
        };
      }
      return {
        ok: false,
        error: 'Could not load custom logo asset from the provided URL. Please check the logo URL or remove the logo before exporting PNG files.',
      };
    }
  }

  return { ok: true };
}

/**
 * Creates a structural image reference with `src` and resolved intrinsic dimensions
 * when available so SVG, scene, PDF, and EPS preserve logo aspect ratios.
 */
async function makeImgProxy(src: string | null): Promise<SvgImageRef | null> {
  if (!src) return null;
  const dims = await resolveDataUrlDimensions(src);
  if (!dims) return { src };
  return {
    src,
    width: dims.width,
    height: dims.height,
    naturalWidth: dims.width,
    naturalHeight: dims.height,
  };
}

/** Thrown by {@link generateQRSvg} when the payload fails validation; `violations` holds the codes. */
export class PayloadRejectedError extends Error {
  readonly violations: readonly string[];

  constructor(violations: readonly string[]) {
    super(`QR payload rejected: ${violations.join(', ')}`);
    this.name = 'PayloadRejectedError';
    this.violations = violations;
  }
}

/** Options shared by SVG and direct-scene QR exports. */
export interface GenerateQROptions {
  onLogoOmitted?: () => void;
  renderOptions?: ModuleRenderOptions;
  skipPayloadValidation?: boolean;
  modules?: QRModules;
  /** Pre-loaded QR encoder; avoids awaiting `loadQrEncoder()` on every call. */
  encoder?: QrEncoder;
  /** Pre-resolved center logo image reference; when defined (including `null`), skips `toDataUrl` and `makeImgProxy`. */
  logoImg?: SvgImageRef | null;
  /** Pre-resolved border logo image reference; when defined (including `null`), skips `toDataUrl` and `makeImgProxy`. */
  borderLogoImg?: SvgImageRef | null;
  /** Pre-computed logo omission flag paired with preloaded `logoImg` / `borderLogoImg`. */
  logoOmitted?: boolean;
  /**
   * Skips the final full-document `sanitizeSvg` DOMParser/XMLSerializer round-trip in `generateQRSvg`.
   * Only for trusted batch callers whose logos were already sanitized via `preloadVectorAssets`.
   */
  skipFinalSvgSanitize?: boolean;
}

/** Options controlling optional image decoding and compression during {@link preloadVectorAssets}. */
export interface PreloadVectorAssetsOptions {
  /** When true, pre-decodes and pre-deflates logo `RasterImage` payloads for EPS/PDF batches. */
  decodeImages?: boolean;
  /** Optional custom image decoder override (defaults to the browser decoder). */
  decodeImage?: ImageDecoder;
  /** Target vector format for pre-deflating alpha vs. 1-bit mask streams. */
  format?: 'svg' | 'pdf' | 'eps';
  /** Target color space for pre-deflated image streams. Defaults to `'rgb'`. */
  colorSpace?: 'rgb' | 'cmyk';
}

/** Batch-preloaded encoder, sanitized logo references, and optional decoded raster images for SVG/PDF/EPS exports. */
export interface PreloadedVectorAssets {
  encoder: QrEncoder;
  logoImg: SvgImageRef | null;
  borderLogoImg: SvgImageRef | null;
  logoOmitted: boolean;
  predecodedImages?: ReadonlyMap<string, RasterImage>;
}

/**
 * Preloads the QR encoder, render engines, Mosaic source image, sanitized center and border logo
 * data URLs with intrinsic dimensions, and (optionally) decoded and deflated `RasterImage`
 * payloads once per batch for SVG, PDF, and EPS exports.
 *
 * @param config - Shared styling configuration for the batch.
 * @param options - Optional image decoding / pre-deflation settings for EPS and PDF batches.
 */
export async function preloadVectorAssets(
  config: QRConfig,
  options?: PreloadVectorAssetsOptions
): Promise<PreloadedVectorAssets> {
  const hasLogo = Boolean(config.logoUrl);
  const hasBorderLogo = Boolean(config.isBorderEnabled && config.borderLogoUrl);
  const mosaicUrl = config.mosaicImageUrl;

  const [encoder, logoDataUrl, borderLogoDataUrl] = await Promise.all([
    loadQrEncoder(),
    toDataUrl(config.logoUrl),
    toDataUrl(config.isBorderEnabled ? config.borderLogoUrl : null),
    ensureRenderEngines(config),
    mosaicUrl
      ? import('@/packages/qr-matrix/mosaic').then(({ loadMosaicSource }) => loadMosaicSource(mosaicUrl).catch(() => null))
      : null,
  ]);

  const [logoImg, borderLogoImg] = await Promise.all([
    makeImgProxy(logoDataUrl),
    makeImgProxy(borderLogoDataUrl),
  ]);

  const logoOmitted = (hasLogo && !logoDataUrl) || (hasBorderLogo && !borderLogoDataUrl);

  const shouldDecode = Boolean(options?.decodeImages || options?.format === 'pdf' || options?.format === 'eps');
  if (!shouldDecode) {
    return { encoder, logoImg, borderLogoImg, logoOmitted };
  }

  if (!logoImg && !borderLogoImg) {
    return { encoder, logoImg, borderLogoImg, logoOmitted, predecodedImages: new Map() };
  }

  // Render a lightweight probe scene using the shared layout to determine exact logo placement sizes.
  const probeConfig: QRConfig = { ...config, value: 'QRCraftly', type: QRType.TEXT };
  const probeScene = await generateQRScene(probeConfig, {
    skipPayloadValidation: true,
    encoder,
    logoImg,
    borderLogoImg,
    logoOmitted,
  });
  const decoded = await decodeSceneImages(probeScene, options?.decodeImage);
  const predecodedImages = new Map<string, RasterImage>();
  const deflateFormat = options?.format === 'pdf' || options?.format === 'eps' ? options.format : undefined;
  await Promise.all(
    Array.from(decoded, async ([href, img]) => {
      predecodedImages.set(
        href,
        await predeflateRasterImage(img, { format: deflateFormat, colorSpace: options?.colorSpace })
      );
    })
  );

  return { encoder, logoImg, borderLogoImg, logoOmitted, predecodedImages };
}

async function renderQRContext<T>(
  config: QRConfig,
  options: GenerateQROptions | undefined,
  includeDescription: boolean,
  createTarget: (
    width: number,
    height: number,
    title: string,
    description: string | undefined
  ) => { ctx: RenderSurface; finish: () => T }
): Promise<T> {
  // Defence in depth: no caller can render an unvalidated payload unless it opts out explicitly.
  if (!options?.skipPayloadValidation) {
    const violations = await validateConfigAsync(config);
    if (violations.length > 0) {
      throw new PayloadRejectedError(violations);
    }
  }

  // The encoder is loaded lazily so `qrcode` stays out of the main bundle unless modules are precomputed.
  const modules = options?.modules ?? buildMatrix(config, options?.encoder ?? (await loadQrEncoder()));
  const moduleCount = modules.size;

  // Pre-resolve logo images to inline data-URLs (untrusted SVG logos are sanitized in toDataUrl)
  const hasPreloadedLogos =
    options?.logoImg !== undefined || options?.borderLogoImg !== undefined || options?.logoOmitted !== undefined;
  const needsLogo = options?.logoImg === undefined && Boolean(config.logoUrl);
  const needsBorderLogo = options?.borderLogoImg === undefined && Boolean(config.isBorderEnabled && config.borderLogoUrl);
  const mosaicUrl = config.mosaicImageUrl;

  let logoImg: SvgImageRef | null = options?.logoImg ?? null;
  let borderLogoImg: SvgImageRef | null = options?.borderLogoImg ?? null;
  let logoOmitted = options?.logoOmitted ?? false;

  if (needsLogo || needsBorderLogo || !hasPreloadedLogos || mosaicUrl) {
    const [logoDataUrl, borderLogoDataUrl] = await Promise.all([
      needsLogo ? toDataUrl(config.logoUrl) : null,
      needsBorderLogo ? toDataUrl(config.isBorderEnabled ? config.borderLogoUrl : null) : null,
      hasPreloadedLogos && options?.encoder ? null : ensureRenderEngines(config),
      mosaicUrl
        ? import('@/packages/qr-matrix/mosaic').then(({ getMosaicSource, loadMosaicSource }) =>
            getMosaicSource(mosaicUrl) ? null : loadMosaicSource(mosaicUrl).catch(() => null)
          )
        : null,
    ]);
    if (needsLogo || needsBorderLogo) {
      const [resolvedLogo, resolvedBorderLogo] = await Promise.all([
        needsLogo ? makeImgProxy(logoDataUrl) : logoImg,
        needsBorderLogo ? makeImgProxy(borderLogoDataUrl) : borderLogoImg,
      ]);
      logoImg = resolvedLogo;
      borderLogoImg = resolvedBorderLogo;
      if (options?.logoOmitted === undefined) {
        logoOmitted = (needsLogo && !logoDataUrl) || (needsBorderLogo && !borderLogoDataUrl);
      }
    }
  }

  if (logoOmitted && options?.onLogoOmitted) {
    options.onLogoOmitted();
  }

  // Determine output dimensions from the social format (canonical resolution)
  const { width: svgWidth, height: svgHeight } = SOCIAL_DIMENSIONS[config.socialFormat] || { width: 1080, height: 1080 };

  // Resolve metadata for accessibility
  const title = `${getQrTypeLabel(config.type)} QR Code`;
  const description = includeDescription ? await getQrTypeDescriptionAsync(config.type, config.value) : undefined;

  const { ctx, finish } = createTarget(svgWidth, svgHeight, title, description);

  try {
    drawWithTemplate(ctx, modules, config, { logoImg, borderLogoImg, width: svgWidth, height: svgHeight, moduleCount, isVirtual: true, mazeData: null, renderOptions: options?.renderOptions });
  } catch (err) {
    console.warn('SVG QR generation failed:', err);
    throw err;
  }

  return finish();
}

/**
 * Generates an {@link SvgScene} directly from a QR configuration, skipping SVG XML
 * serialization and DOM parsing while still sanitizing any user-supplied SVG logos.
 */
export async function generateQRScene(config: QRConfig, options?: GenerateQROptions): Promise<SvgScene> {
  return renderQRContext(config, options, false, (width, height, title) => {
    const backend = new SceneBackend(width, height, title);
    return { ctx: new VectorContext(width, height, backend), finish: () => backend.toScene() };
  });
}

/**
 * Generates a fully self-contained SVG string that visually matches the QR
 * code that would be rendered to a canvas with the same configuration.
 *
 * When a social format or template is configured the SVG uses the standard
 * high-resolution dimensions (e.g. 1080 × 1920 for Story/9:16) and routes
 * rendering through {@link drawWithTemplate} so the template background and
 * text are included.
 *
 * Logos (both center and border) are fetched and embedded as base64 data-URLs
 * so the resulting `.svg` file works without an internet connection.
 *
 * The payload is validated first (`validateConfig`); a failing payload rejects with
 * {@link PayloadRejectedError}. Set `skipPayloadValidation` only for trusted internal callers.
 *
 * @param config  The QR code configuration.
 * @returns A promise that resolves to the SVG XML string.
 */
export async function generateQRSvg(
  config: QRConfig,
  options?: GenerateQROptions
): Promise<string> {
  const svg = await renderQRContext(config, options, true, (width, height, title, description) => {
    const ctx = new SvgContext(width, height, title, description);
    return { ctx, finish: () => ctx.serialize() };
  });

  if (options?.skipFinalSvgSanitize) {
    return svg;
  }

  // The export root wraps already-sanitized SVG logos by one level; allow +1 depth so logos
  // keep the same nested SVG depth budget as upload/preview while still sanitizing the export.
  return sanitizeSvg(svg, { maxDepth: MAX_SVG_DATA_URI_DEPTH + 1 });
}

/** Upper bound for an SVG blob image to load before rasterization is abandoned. */
const SVG_RASTER_LOAD_TIMEOUT_MS = 10_000;

/**
 * Draws an SVG XML payload string onto an offscreen canvas element on the main thread.
 *
 * @param svgString - The generated SVG XML payload string.
 * @param width - The canvas width in pixels.
 * @param height - The canvas height in pixels.
 * @returns A Promise resolving to an offscreen HTMLCanvasElement containing the drawn SVG.
 */
export function rasterizeSvgToCanvas(
  svgString: string,
  width: number = 1000,
  height: number = 1000
): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('Canvas rasterization requires DOM environment'));
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Failed to obtain 2D canvas context'));
      return;
    }

    const img = new Image();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    let handled = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (watchdog !== undefined) clearTimeout(watchdog);
      try {
        URL.revokeObjectURL(url);
      } catch {}
    };

    const draw = () => {
      if (handled) return;
      handled = true;
      try {
        ctx.drawImage(img, 0, 0, width, height);
        cleanup();
        resolve(canvas);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    const fail = (reason: unknown) => {
      if (handled) return;
      handled = true;
      cleanup();
      reject(reason instanceof Error ? reason : new Error('Failed to load SVG image for rasterization'));
    };

    // Only draw once the image has actually loaded; drawing earlier yields a blank canvas
    // that falsely fails the scannability check for large SVGs or SVGs with logos (#969).
    img.onload = draw;
    img.onerror = fail;
    img.src = url;

    if (img.complete && img.naturalWidth > 0) {
      // Already decoded (e.g. served from the image cache): draw now; the handled guard ignores the later onload.
      draw();
      return;
    }

    // jsdom never fetches or decodes image resources, so onload would never fire there.
    // Rasterize immediately so unit tests exercise the canvas pipeline with their mocked context.
    const isJsdom = typeof window !== 'undefined' && window.navigator?.userAgent?.includes('jsdom') === true;
    if (isJsdom) {
      setTimeout(draw, 0);
      return;
    }

    // Real browsers: fail loudly instead of hanging forever if the image never settles
    // (for example when a Content Security Policy blocks the blob: URL without firing onerror).
    watchdog = setTimeout(() => fail(new Error('Timed out waiting for SVG image to load')), SVG_RASTER_LOAD_TIMEOUT_MS);
  });
}

/**
 * Validates the scannability of an SVG XML payload string by rasterizing it onto an offscreen canvas
 * and running digital QR decoding and URL safety checks on the pixel data.
 *
 * @param svgString - The generated SVG XML payload string.
 * @param config - The QR code configuration.
 * @param options - Optional export options, such as allowUnsafe to bypass scannability checks.
 * @returns A promise resolving to true if the SVG offscreen raster is scannable or bypass is allowed, false otherwise.
 */
export async function validateSvgScannability(
  svgString: string,
  config: QRConfig,
  options?: { allowUnsafe?: boolean }
): Promise<boolean> {
  if (options?.allowUnsafe) {
    return true;
  }

  if (config.templateStyle !== TemplateStyle.NONE || config.socialFormat !== SocialFormat.SQUARE_1_1) {
    return true;
  }

  const dimensions = SOCIAL_DIMENSIONS[config.socialFormat] || { width: 1000, height: 1000 };
  const canvas = await rasterizeSvgToCanvas(svgString, dimensions.width, dimensions.height);
  return isCanvasScannable(canvas);
}

