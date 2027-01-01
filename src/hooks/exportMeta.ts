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

import { type QRConfig, TemplateStyle } from '@/packages/core/types';
import { getContrastRatio } from '@/packages/core/encoding';
import type { ExportOptions } from '../utils/exportRiskPolicy';

export type { ExportOptions };

/** `Error.name` of an export refused because the code failed the scan check; it can be retried with `allowUnsafe`. */
export const SCAN_VALIDATION_ERROR = 'ScanValidationError';

/** Shown when an export is refused because the content is a script or data link. */
export const BLOCKED_EXPORT_MESSAGE = "This code contains a script or data link and can't be exported.";

/** Export choices from the Download options, on top of the safety-gate options. */
export interface AssetOptions extends ExportOptions {
  /** Width in pixels of a raster export; defaults to 1024. */
  size?: number;
  /** File name without extension; defaults to `<type>-qr-code-qrcraftly-<date>`. */
  filename?: string;
  /** Color space for vector EPS and PDF downloads ('rgb' | 'cmyk'). */
  colorSpace?: 'rgb' | 'cmyk';
}

/** Every export the hook performs. `svg-copy` copies the SVG markup as text. */
export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'svg' | 'eps' | 'pdf' | 'clipboard' | 'share' | 'svg-copy';

/**
 * Return type for QR export operations.
 */
export interface ExportStatus {
  /** Indicates whether the export operation succeeded. */
  success: boolean;
  /** Format of the exported asset. */
  format?: ExportFormat;
  /** Error object if export failed. */
  error?: Error;
  /** Indicates whether a fallback export mechanism was triggered. */
  fallbackTriggered?: boolean;
  /** Indicates whether remote logo was omitted during vector export. */
  logoOmitted?: boolean;
}

/**
 * Reports whether the effective exported background is transparent.
 * @param config - Active QR configuration.
 * @returns True when transparent pixels will be present in the background.
 */
export function isExportBackgroundTransparent(config: QRConfig): boolean {
  if (config.templateStyle === TemplateStyle.NONE) {
    return config.bgColor === 'transparent';
  }
  return (config.templateBgColor ?? config.bgColor) === 'transparent';
}

/**
 * Chooses a high-contrast matte (`#ffffff` or `#000000`) for flattening transparent
 * exports onto opaque formats such as JPEG, matching the contrast fallback in
 * `drawWifiCardChrome`.
 * @param config - Active QR configuration.
 * @returns `#ffffff` or `#000000`, whichever contrasts more with the foreground.
 */
export function getJpegFlatteningMatte(config: QRConfig): '#ffffff' | '#000000' {
  const fg = config.templateStyle === TemplateStyle.NONE
    ? config.fgColor
    : (config.templateTextColor ?? config.fgColor);
  return getContrastRatio(fg, '#ffffff') >= getContrastRatio(fg, '#000000')
    ? '#ffffff'
    : '#000000';
}
