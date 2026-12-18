import type { QRConfig } from '@/packages/core/types';
import { pickStyle } from './styleFields';
import { extractStyleConfig } from './brandTemplateManager';

/** Marker that tells a style file from any other JSON file. */
export const STYLE_FILE_FORMAT = 'qrcraftly-style';
/** Current style file version. */
export const STYLE_FILE_VERSION = 1;
/** Largest style file read, in bytes. Real files are well under 2 KB. */
export const MAX_STYLE_FILE_BYTES = 16 * 1024;

/** Result of reading a style file. */
export type StyleFileResult =
  | { ok: true; style: Partial<QRConfig>; skipped: number }
  | { ok: false; reason: string };

/**
 * Reports whether an unknown value is a non-null, non-array object record.
 * @param value - Value to check.
 * @returns True when value is an object record.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Serialises the style of a config to the text of a style file. Content and uploaded images
 * are left out.
 * @param config - Current configuration.
 * @returns JSON text for a `.qrcraftly.json` file.
 */
export function serializeStyle(config: QRConfig): string {
  const { style } = pickStyle(Object.fromEntries<unknown>(Object.entries(extractStyleConfig(config))));
  return `${JSON.stringify({ format: STYLE_FILE_FORMAT, version: STYLE_FILE_VERSION, style }, null, 2)}\n`;
}

/**
 * Extracts the raw style record from a supported `.qrcraftly.json` payload.
 * Accepts `qrcraftly-style` v1 payloads, `qrcraftly-brand-template` export payloads,
 * and bare `{ name, config }` template objects.
 * @param data - Parsed JSON root value.
 * @returns The candidate style record, or an error reason.
 */
function extractStyleRecord(data: unknown): { ok: true; record: Record<string, unknown> } | { ok: false; reason: string } {
  if (!isRecord(data)) {
    return { ok: false, reason: 'That is not a QRCraftly style file.' };
  }
  if (data.format === STYLE_FILE_FORMAT) {
    if (data.version !== STYLE_FILE_VERSION) {
      return { ok: false, reason: 'That style file comes from a newer version of QRCraftly.' };
    }
    if (!isRecord(data.style)) {
      return { ok: false, reason: 'That style file has no settings.' };
    }
    return { ok: true, record: data.style };
  }
  if (data.type === 'qrcraftly-brand-template') {
    if (!isRecord(data.template) || !isRecord(data.template.config)) {
      return { ok: false, reason: 'That style file has no settings.' };
    }
    return { ok: true, record: data.template.config };
  }
  if (typeof data.name === 'string' && data.name.trim().length > 0 && isRecord(data.config)) {
    return { ok: true, record: data.config };
  }
  return { ok: false, reason: 'That is not a QRCraftly style file.' };
}

/**
 * Reads the text of a style file. It never throws; a file that is not a style file, or is too
 * large, comes back as `ok: false` with a reason a person can read.
 * @param text - File text.
 * @returns The accepted style fields, or why the file was refused.
 */
export function parseStyleFile(text: string): StyleFileResult {
  if (new TextEncoder().encode(text).byteLength > MAX_STYLE_FILE_BYTES) {
    return { ok: false, reason: 'That file is too large to be a QRCraftly style file.' };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file is not valid JSON.' };
  }
  const extracted = extractStyleRecord(data);
  if (!extracted.ok) return extracted;
  const picked = pickStyle(extracted.record);
  if (Object.keys(picked.style).length === 0) return { ok: false, reason: 'That style file has no usable settings.' };
  return { ok: true, ...picked };
}
