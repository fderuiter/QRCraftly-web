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

import { useState, useEffect, useRef } from 'react';
import {
  createZip,
  categorizeCsvRows,
  runBatch,
  batchRows,
  batchZipName,
  batchPngSize,
  skippedFromReport,
  formatErrorLogCsv,
  errorLogFileName,
  type BulkContactMapping,
  type BulkContentType,
  type PreflightReport,
  type CsvRow,
  type SkippedRow,
} from '@/packages/bulk-csv';
import type { BulkCsvData } from '@/packages/qr-payload/core';
import { type QRConfig, QRType } from '@/packages/core/types';
import { QrEncodeError } from '@/packages/qr-matrix';
import { triggerFileDownload } from '@/utils/downloadManager';

type ToastFn = (toast: {
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
  duration?: number;
}) => void;

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** Plain-language reason a row that passed the checks still could not be turned into an image. */
function describeRowFailure(err: unknown, errorCorrectionLevel: string): string {
  if (err instanceof QrEncodeError && err.kind === 'too-long') {
    return `Too long for a QR code at error correction level ${errorCorrectionLevel}. Shorten it, or pick a lower level in Appearance.`;
  }
  if (err instanceof Error && (err.name === 'MissingImageError' || err.message.toLowerCase().includes('logo'))) {
    return `Custom logo asset could not be rendered: ${err.message}`;
  }
  return 'This row could not be drawn as a QR code.';
}

/**
 * Encodes a canvas as PNG bytes. Uses `toBlob`, and falls back to decoding the
 * data URL where `toBlob` is unavailable or yields nothing (for example jsdom).
 */
async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(resolve, 'image/png');
    } catch {
      resolve(null);
    }
  });
  if (blob) return new Uint8Array(await blob.arrayBuffer());

  const dataUrl = canvas.toDataURL('image/png');
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

export interface UseBulkCsvExportOptions {
  csvContent: string;
  fileName: string | undefined;
  exportFormat: BulkCsvData['exportFormat'];
  exportResolution: number | undefined;
  contentType: BulkContentType;
  isContact: boolean;
  payloadCol: string;
  filenameCol: string;
  effectiveContactMapping: BulkContactMapping;
  rows: CsvRow[];
  rowNumbers: number[];
  preflightReport: PreflightReport | null;
  currentConfig: QRConfig;
  validateRowConfig: (cfg: QRConfig) => string[];
  addToast: ToastFn;
}

export interface UseBulkCsvExportReturn {
  isGenerating: boolean;
  completedCount: number;
  totalCount: number;
  skippedRows: SkippedRow[];
  startBatchGeneration: () => Promise<void>;
  cancelBatch: () => void;
  handleExportErrorLog: () => void;
}

/**
 * Manages Bulk CSV batch QR generation, on-demand `@/packages/qr-export` loading,
 * PNG logo preflight and canvas reuse, progress/cancellation state, and ZIP download.
 */
export function useBulkCsvExport({
  csvContent,
  fileName,
  exportFormat,
  exportResolution,
  contentType,
  isContact,
  payloadCol,
  filenameCol,
  effectiveContactMapping,
  rows,
  rowNumbers,
  preflightReport,
  currentConfig,
  validateRowConfig,
  addToast,
}: UseBulkCsvExportOptions): UseBulkCsvExportReturn {
  const [isGenerating, setIsGenerating] = useState(false);
  const [completedCount, setCompletedCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [skippedRows, setSkippedRows] = useState<SkippedRow[]>([]);
  // The running batch checks this after every row, so Cancel or leaving the page stops it.
  const runRef = useRef<{ cancelled: boolean; unmounted: boolean } | null>(null);

  // A skipped-rows list belongs to the file and settings it was made from.
  useEffect(() => {
    setSkippedRows([]);
  }, [csvContent, payloadCol, contentType, effectiveContactMapping]);

  // Leaving the page stops a running batch, so no ZIP downloads on another page.
  useEffect(
    () => () => {
      if (runRef.current) Object.assign(runRef.current, { cancelled: true, unmounted: true });
    },
    []
  );

  const handleExportErrorLog = () => {
    if (skippedRows.length === 0) return;
    const bytes = formatErrorLogCsv(skippedRows);
    const downloadName = errorLogFileName(fileName);
    triggerFileDownload(bytes, downloadName, 'text/csv');
  };

  const cancelBatch = () => {
    if (runRef.current) runRef.current.cancelled = true;
  };

  const startBatchGeneration = async () => {
    if (!isContact && !payloadCol) {
      addToast({
        type: 'error',
        message: 'Pick a Content Column first. It holds what goes in each code.',
        duration: 4000,
      });
      return;
    }

    if (isContact && !Object.values(effectiveContactMapping).some(Boolean)) {
      addToast({
        type: 'error',
        message: 'Map at least one contact column first.',
        duration: 4000,
      });
      return;
    }

    const report =
      preflightReport ||
      categorizeCsvRows(rows, payloadCol, currentConfig, validateRowConfig, {
        contentType,
        rowNumbers,
        contactMapping: effectiveContactMapping,
      });
    const preflightSkipped = skippedFromReport(report);
    setSkippedRows(preflightSkipped);

    if (report.validRows.length === 0) {
      addToast({
        type: 'error',
        message:
          preflightSkipped.length > 0
            ? 'None of the rows can be used, so no ZIP was made. The list says why.'
            : 'No valid rows found to generate QR codes.',
        duration: 5000,
      });
      return;
    }

    const run = { cancelled: false, unmounted: false };
    runRef.current = run;
    setIsGenerating(true);
    setCompletedCount(0);
    setTotalCount(report.validRows.length);

    const abortIfCancelled = (): boolean => {
      if (!run.cancelled) return false;
      // Canceled before the batch loop opened: close the progress dialog.
      if (runRef.current === run) {
        runRef.current = null;
        setIsGenerating(false);
      }
      if (!run.unmounted) addToast({ type: 'info', message: 'Batch canceled. No ZIP was made.', duration: 4000 });
      return true;
    };

    try {
      const {
        generateQRSvg,
        generateQREps,
        generateQRPdf,
        renderQRRaster,
        preloadRasterAssets,
        preloadVectorAssets,
        preflightLogoCheck,
        SOCIAL_DIMENSIONS,
        MissingImageError,
      } = await import('@/packages/qr-export');
      if (abortIfCancelled()) return;

      if (exportFormat === 'png' && (currentConfig.logoUrl || (currentConfig.isBorderEnabled && currentConfig.borderLogoUrl))) {
        const logoCheck = await preflightLogoCheck(currentConfig, { timeoutMs: 3000 });
        if (abortIfCancelled()) return;
        if (!logoCheck.ok) {
          addToast({
            type: 'error',
            message: logoCheck.error || 'Could not load custom logo asset from the provided URL. Please check the logo URL or remove the logo before exporting PNG files.',
            duration: 5000,
          });
          return;
        }
      }

      // PNGs keep the design's shape: the chosen resolution is the width, the height follows the format.
      const png = batchPngSize(exportResolution || 1000, SOCIAL_DIMENSIONS[currentConfig.socialFormat] ?? { width: 1, height: 1 });
      let pngCanvas: HTMLCanvasElement | undefined;
      let rasterAssets: Awaited<ReturnType<typeof preloadRasterAssets>> | undefined;
      let vectorAssets: Awaited<ReturnType<typeof preloadVectorAssets>> | undefined;
      if (exportFormat === 'png') {
        pngCanvas = document.createElement('canvas');
        pngCanvas.width = png.width;
        pngCanvas.height = png.height;
        rasterAssets = await preloadRasterAssets(currentConfig);
        if (abortIfCancelled()) return;
      } else {
        vectorAssets = await preloadVectorAssets(currentConfig, {
          decodeImages: exportFormat === 'eps' || exportFormat === 'pdf',
          format: exportFormat,
        });
        if (abortIfCancelled()) return;
      }

      let remoteLogoOmitted = false;
      // Each row encodes its checked, previewed string as is (the Text type adds no further rewriting).
      const render = async (payload: string) => {
        const rowConfig: QRConfig = { ...currentConfig, value: payload, type: QRType.TEXT };
        if (exportFormat === 'png') {
          const canvas = await renderQRRaster(rowConfig, png.width, {
            canvas: pngCanvas,
            ...rasterAssets,
          });
          return canvasToPngBytes(canvas);
        }
        const onLogoOmitted = () => {
          remoteLogoOmitted = true;
        };
        const vectorOptions = {
          ...vectorAssets,
          onLogoOmitted,
          skipPayloadValidation: true,
        };
        if (exportFormat === 'eps') return generateQREps(rowConfig, vectorOptions);
        if (exportFormat === 'pdf') return generateQRPdf(rowConfig, vectorOptions);
        return generateQRSvg(rowConfig, { ...vectorOptions, skipFinalSvgSanitize: true });
      };

      let reportedDrawSkipped = 0;
      const result = await runBatch(batchRows(report, filenameCol, rowNumbers), {
        format: exportFormat,
        render,
        // The same custom logo fails vector conversion on every row, so that stops the batch.
        stopOn: (err) => err instanceof MissingImageError,
        // Any other row that cannot be drawn (too long, an image that never loads) costs that row only.
        describeFailure: (err) => describeRowFailure(err, currentConfig.errorCorrectionLevel),
        isCancelled: () => run.cancelled,
        onProgress: (done, drawSkipped) => {
          setCompletedCount(done);
          if (drawSkipped.length > reportedDrawSkipped) {
            reportedDrawSkipped = drawSkipped.length;
            setSkippedRows([...preflightSkipped, ...drawSkipped]);
          }
        },
      });
      const skippedCount = preflightSkipped.length + result.skipped.length;
      if (!run.unmounted && result.skipped.length > reportedDrawSkipped) {
        setSkippedRows([...preflightSkipped, ...result.skipped]);
      }

      if (result.stoppedBy) {
        addToast({
          type: 'error',
          message: "The logo couldn't be embedded in EPS/PDF files. Upload the logo again, or choose PNG or SVG.",
          duration: 5000,
        });
        return;
      }

      if (result.cancelled) {
        if (!run.unmounted) addToast({ type: 'info', message: 'Batch canceled. No ZIP was made.', duration: 4000 });
        return;
      }

      if (result.entries.length === 0) {
        addToast({
          type: 'error',
          message: 'None of the rows could be drawn as QR codes, so no ZIP was made. The list says why.',
          duration: 5000,
        });
        return;
      }

      triggerFileDownload(createZip(result.entries), batchZipName(fileName), 'application/zip');

      if (remoteLogoOmitted) {
        addToast({
          type: 'warning',
          message: 'The logo was left out of these codes because it could not be loaded. Upload the logo again or choose another image file to include it.',
          duration: 5000,
        });
      } else {
        const made = plural(result.entries.length, 'QR code', 'QR codes');
        addToast({
          type: 'success',
          message:
            skippedCount > 0
              ? `Downloaded a ZIP with ${made}. ${plural(skippedCount, 'row was', 'rows were')} left out.`
              : `Downloaded a ZIP with ${made}.`,
          duration: 5000,
        });
      }
    } catch (err) {
      console.error('Batch generation failed:', err);
      addToast({
        type: 'error',
        message: 'The batch stopped before the ZIP was made. Try again, or try a smaller file.',
        duration: 5000,
      });
    } finally {
      if (runRef.current === run) {
        runRef.current = null;
        setIsGenerating(false);
      }
    }
  };

  return {
    isGenerating,
    completedCount,
    totalCount,
    skippedRows,
    startBatchGeneration,
    cancelBatch,
    handleExportErrorLog,
  };
}
