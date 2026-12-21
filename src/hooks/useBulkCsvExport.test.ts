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

import { act, renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useBulkCsvExport, type UseBulkCsvExportOptions } from './useBulkCsvExport';
import { parseCsv, categorizeCsvRows, type BulkContactMapping, type BulkContentType } from '@/packages/bulk-csv';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { type QRConfig, QRType, SocialFormat } from '@/packages/core/types';
import { describeViolation } from '@/packages/qr-payload/core';
import { registerGeneratorContract, validateConfigWithRegistry } from '@/packages/qr-payload/contracts';
import { VCardContract } from '@/packages/qr-payload/vcard';
import { QrEncodeError } from '@/packages/qr-matrix';
import * as qrExport from '@/packages/qr-export';
import * as downloadManager from '@/utils/downloadManager';

/** Lists the entry names in the central directory of a stored ZIP archive. */
function zipEntryNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const nameLen = view.getUint16(pos + 28, true);
    names.push(new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLen)));
    pos += 46 + nameLen + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
  }
  return names;
}

/** Lists entry names and decoded text contents in a stored ZIP archive. */
function zipEntries(bytes: Uint8Array): { name: string; content: string }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const entries: { name: string; content: string }[] = [];
  for (let i = 0; i < count; i++) {
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const name = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    const localOffset = view.getUint32(pos + 42, true);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataSize = view.getUint32(localOffset + 18, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    entries.push({ name, content: new TextDecoder().decode(bytes.subarray(dataStart, dataStart + dataSize)) });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function validateRowConfig(cfg: QRConfig): string[] {
  registerGeneratorContract(QRType.VCARD, VCardContract);
  return validateConfigWithRegistry(cfg).violations.map(describeViolation);
}

function buildOptions(
  csvContent: string,
  overrides: Partial<UseBulkCsvExportOptions> = {}
): { options: UseBulkCsvExportOptions; addToast: ReturnType<typeof vi.fn> } {
  const table = parseCsv(csvContent);
  const contentType: BulkContentType = overrides.contentType ?? 'link';
  const isContact = overrides.isContact ?? (contentType === 'vcard' || contentType === 'contact');
  const payloadCol = overrides.payloadCol ?? (table.headers[0] ?? '');
  const filenameCol = overrides.filenameCol ?? (table.headers[1] ?? '');
  const effectiveContactMapping: BulkContactMapping = overrides.effectiveContactMapping ?? {};
  const currentConfig: QRConfig = overrides.currentConfig ?? { ...DEFAULT_CONFIG };
  const preflightReport =
    overrides.preflightReport !== undefined
      ? overrides.preflightReport
      : table.rows.length > 0 && (isContact || payloadCol)
        ? categorizeCsvRows(table.rows, payloadCol, currentConfig, validateRowConfig, {
            contentType,
            rowNumbers: table.rowNumbers,
            contactMapping: effectiveContactMapping,
          })
        : null;
  const addToast = vi.fn();

  return {
    addToast,
    options: {
      csvContent,
      fileName: 'batch.csv',
      exportFormat: 'png',
      exportResolution: 1000,
      contentType,
      isContact,
      payloadCol,
      filenameCol,
      effectiveContactMapping,
      rows: table.rows,
      rowNumbers: table.rowNumbers,
      preflightReport,
      currentConfig,
      validateRowConfig,
      addToast,
      ...overrides,
    },
  };
}

function downloadedZip(): Uint8Array {
  const call = vi.mocked(downloadManager.triggerFileDownload).mock.calls[0];
  expect(call).toBeDefined();
  return call[0];
}

vi.spyOn(downloadManager, 'triggerFileDownload').mockImplementation(() => {});

HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => {
  callback(new Blob(['mock-png-data'], { type: 'image/png' }));
});
HTMLCanvasElement.prototype.toDataURL = vi.fn(
  () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
);

describe('useBulkCsvExport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.spyOn(downloadManager, 'triggerFileDownload').mockImplementation(() => {});
    HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => {
      callback(new Blob(['mock-png-data'], { type: 'image/png' }));
    });
  });

  it('generates a PNG ZIP reusing a single canvas, passing resolution/social dimensions, and skipping SVG serialization', async () => {
    const spyRaster = vi.spyOn(qrExport, 'renderQRRaster').mockImplementation(async (_cfg, _w, opts) => {
      const c = opts?.canvas ?? document.createElement('canvas');
      return c;
    });
    const spyPreload = vi.spyOn(qrExport, 'preloadRasterAssets');
    const spySvg = vi.spyOn(qrExport, 'generateQRSvg');

    const { options, addToast } = buildOptions('URL,Name\nhttps://example.com/1,A\nhttps://example.com/2,B', {
      exportFormat: 'png',
      exportResolution: 2000,
      currentConfig: { ...DEFAULT_CONFIG, socialFormat: SocialFormat.STORY_9_16 },
    });
    const { result } = renderHook(() => useBulkCsvExport(options));

    await act(async () => {
      await result.current.startBatchGeneration();
    });

    expect(spyPreload).toHaveBeenCalledTimes(1);
    expect(spySvg).not.toHaveBeenCalled();
    expect(spyRaster).toHaveBeenCalledTimes(2);
    expect(spyRaster.mock.calls[0][1]).toBe(2000);
    const canvas0 = spyRaster.mock.calls[0][2]?.canvas;
    const canvas1 = spyRaster.mock.calls[1][2]?.canvas;
    expect(canvas0).toBeDefined();
    expect(canvas0).toBe(canvas1);
    expect(canvas0?.width).toBe(2000);
    expect(canvas0?.height).toBeGreaterThan(2000);

    expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      'batch-qrcodes.zip',
      'application/zip'
    );
    expect(zipEntryNames(downloadedZip())).toEqual(['A.png', 'B.png']);
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', message: 'Downloaded a ZIP with 2 QR codes.' })
    );
  });

  it('falls back to canvas.toDataURL when canvas.toBlob yields null', async () => {
    HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => callback(null));
    vi.spyOn(qrExport, 'renderQRRaster').mockImplementation(async (_cfg, _w, opts) => opts?.canvas ?? document.createElement('canvas'));
    vi.spyOn(qrExport, 'preloadRasterAssets');

    const { options } = buildOptions('URL,Name\nhttps://example.com/1,One', { exportFormat: 'png' });
    const { result } = renderHook(() => useBulkCsvExport(options));

    await act(async () => {
      await result.current.startBatchGeneration();
    });

    expect(zipEntryNames(downloadedZip())).toEqual(['One.png']);
  });

  it('generates SVG, EPS, and PDF ZIP archives', async () => {
    vi.spyOn(qrExport, 'generateQRSvg').mockResolvedValue('<svg />');
    vi.spyOn(qrExport, 'generateQREps').mockResolvedValue('%!PS-Adobe-3.0 EPSF-3.0');
    vi.spyOn(qrExport, 'generateQRPdf').mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]));

    for (const [exportFormat, ext] of [
      ['svg', '.svg'],
      ['eps', '.eps'],
      ['pdf', '.pdf'],
    ] as const) {
      vi.mocked(downloadManager.triggerFileDownload).mockClear();
      const { options } = buildOptions('URL,Name\nhttps://example.com/1,Item1', { exportFormat });
      const { result } = renderHook(() => useBulkCsvExport(options));

      await act(async () => {
        await result.current.startBatchGeneration();
      });

      expect(zipEntryNames(downloadedZip())).toEqual([`Item1${ext}`]);
    }
  });

  it('shows validation errors when no content column or contact column is mapped', async () => {
    const { options: noPayload, addToast: toast1 } = buildOptions('URL\nhttps://example.com', { payloadCol: '' });
    const { result: r1 } = renderHook(() => useBulkCsvExport(noPayload));
    await act(async () => {
      await r1.current.startBatchGeneration();
    });
    expect(toast1).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', message: expect.stringContaining('Pick a Content Column first') })
    );

    const { options: noContact, addToast: toast2 } = buildOptions('First Name\nAlice', {
      contentType: 'vcard',
      isContact: true,
      effectiveContactMapping: {},
    });
    const { result: r2 } = renderHook(() => useBulkCsvExport(noContact));
    await act(async () => {
      await r2.current.startBatchGeneration();
    });
    expect(toast2).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', message: 'Map at least one contact column first.' })
    );
  });

  it('halts PNG export when logo preflight check fails and cancels cleanly if canceled during check', async () => {
    const spyPreflight = vi
      .spyOn(qrExport, 'preflightLogoCheck')
      .mockResolvedValueOnce({ ok: false, error: 'Logo unreachable' });

    const { options, addToast } = buildOptions('URL,Name\nhttps://example.com/1,A', {
      exportFormat: 'png',
      currentConfig: { ...DEFAULT_CONFIG, logoUrl: 'https://example.com/logo.png' },
    });
    const { result } = renderHook(() => useBulkCsvExport(options));

    await act(async () => {
      await result.current.startBatchGeneration();
    });

    expect(spyPreflight).toHaveBeenCalled();
    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', message: 'Logo unreachable' }));
    expect(result.current.isGenerating).toBe(false);

    // Cancel while preflightLogoCheck is pending
    let finishCheck: (res: { ok: boolean }) => void = () => {};
    spyPreflight.mockImplementationOnce(() => new Promise((resolve) => { finishCheck = resolve; }));

    const promise = act(async () => {
      const run = result.current.startBatchGeneration();
      await Promise.resolve();
      await Promise.resolve();
      result.current.cancelBatch();
      finishCheck({ ok: true });
      await run;
    });
    await promise;

    expect(result.current.isGenerating).toBe(false);
    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'info', message: 'Batch canceled. No ZIP was made.' })
    );
  });

  it('stops EPS/PDF batch with error toast on MissingImageError', async () => {
    vi.spyOn(qrExport, 'generateQREps').mockRejectedValue(new qrExport.MissingImageError());

    const { options, addToast } = buildOptions('URL,Name\nhttps://example.com/1,A\nhttps://example.com/2,B', {
      exportFormat: 'eps',
    });
    const { result } = renderHook(() => useBulkCsvExport(options));

    await act(async () => {
      await result.current.startBatchGeneration();
    });

    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        message: "The logo couldn't be embedded in EPS/PDF files. Upload the logo again, or choose PNG or SVG.",
      })
    );
  });

  it('warns when a remote logo is omitted during SVG export', async () => {
    vi.spyOn(qrExport, 'generateQRSvg').mockImplementation(async (_cfg, opts) => {
      opts?.onLogoOmitted?.();
      return '<svg />';
    });

    const { options, addToast } = buildOptions('URL,Name\nhttps://example.com/1,A', { exportFormat: 'svg' });
    const { result } = renderHook(() => useBulkCsvExport(options));

    await act(async () => {
      await result.current.startBatchGeneration();
    });

    expect(downloadManager.triggerFileDownload).toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'warning', message: expect.stringContaining('The logo was left out') })
    );
  });

  it('skips rows that fail validation or drawing (too-long) and supports exporting the error log CSV', async () => {
    vi.spyOn(qrExport, 'generateQRSvg').mockImplementation(async (cfg) => {
      if (cfg.value.includes('too-long')) {
        throw new QrEncodeError('too-long', 'Payload exceeds capacity');
      }
      return `<svg>${cfg.value}</svg>`;
    });

    const csv = 'URL,Name\nhttps://example.com/ok,Ok\njavascript:alert(1),Bad\nhttps://example.com/too-long,Long';
    const { options, addToast } = buildOptions(csv, { exportFormat: 'svg' });
    const { result, rerender } = renderHook((props) => useBulkCsvExport(props), { initialProps: options });

    await act(async () => {
      await result.current.startBatchGeneration();
    });

    expect(zipEntries(downloadedZip())).toEqual([{ name: 'Ok.svg', content: '<svg>https://example.com/ok</svg>' }]);
    expect(result.current.skippedRows).toHaveLength(2);
    expect(result.current.skippedRows[0].rowNumber).toBe(2);
    expect(result.current.skippedRows[1]).toEqual(
      expect.objectContaining({ rowNumber: 3, reason: expect.stringContaining('Too long for a QR code') })
    );
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', message: 'Downloaded a ZIP with 1 QR code. 2 rows were left out.' })
    );

    vi.mocked(downloadManager.triggerFileDownload).mockClear();
    act(() => {
      result.current.handleExportErrorLog();
    });
    expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
      expect.anything(),
      'batch-error-log.csv',
      'text/csv'
    );

    // Changing CSV content resets skippedRows
    rerender({ ...options, csvContent: 'URL,Name\nhttps://example.com/new,New' });
    expect(result.current.skippedRows).toEqual([]);
  });

  it('shows an error toast when all rows fail drawing', async () => {
    vi.spyOn(qrExport, 'generateQRSvg').mockRejectedValue(new Error('draw boom'));
    const { options, addToast } = buildOptions('URL,Name\nhttps://example.com/1,A', { exportFormat: 'svg' });
    const { result } = renderHook(() => useBulkCsvExport(options));

    await act(async () => {
      await result.current.startBatchGeneration();
    });

    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        message: 'None of the rows could be drawn as QR codes, so no ZIP was made. The list says why.',
      })
    );
  });

  it('cancels a running batch on cancelBatch and stops silently on unmount', async () => {
    let releaseFirst: () => void = () => {};
    vi.spyOn(qrExport, 'generateQRSvg').mockImplementationOnce(
      () => new Promise((resolve) => { releaseFirst = () => resolve('<svg />'); })
    );

    const { options, addToast } = buildOptions('URL,Name\nhttps://example.com/1,A\nhttps://example.com/2,B', {
      exportFormat: 'svg',
    });
    const { result, unmount } = renderHook(() => useBulkCsvExport(options));

    let runPromise!: Promise<void>;
    act(() => {
      runPromise = result.current.startBatchGeneration();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    unmount();
    await act(async () => {
      releaseFirst();
      await runPromise;
    });

    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
    expect(addToast).not.toHaveBeenCalled();
  });

  it('preloads vector assets once per SVG, EPS, and PDF batch and passes skipPayloadValidation', async () => {
    const mockPreload = vi.spyOn(qrExport, 'preloadVectorAssets');
    const spySvg = vi.spyOn(qrExport, 'generateQRSvg').mockResolvedValue('<svg />');
    const spyEps = vi.spyOn(qrExport, 'generateQREps').mockResolvedValue('%!PS-Adobe-3.0 EPSF-3.0');
    const spyPdf = vi.spyOn(qrExport, 'generateQRPdf').mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]));

    for (const exportFormat of ['svg', 'eps', 'pdf'] as const) {
      mockPreload.mockClear();
      const { options } = buildOptions('URL,Name\nhttps://example.com/1,A\nhttps://example.com/2,B', { exportFormat });
      const { result } = renderHook(() => useBulkCsvExport(options));

      await act(async () => {
        await result.current.startBatchGeneration();
      });

      expect(mockPreload).toHaveBeenCalledTimes(1);
      expect(mockPreload).toHaveBeenCalledWith(options.currentConfig, {
        decodeImages: exportFormat === 'eps' || exportFormat === 'pdf',
        format: exportFormat,
      });
    }

    expect(spySvg).toHaveBeenCalledTimes(2);
    expect(spySvg.mock.calls[0][1]).toMatchObject({ skipPayloadValidation: true, skipFinalSvgSanitize: true });
    expect(spyEps).toHaveBeenCalledTimes(2);
    expect(spyEps.mock.calls[0][1]).toMatchObject({ skipPayloadValidation: true });
    expect(spyPdf).toHaveBeenCalledTimes(2);
    expect(spyPdf.mock.calls[0][1]).toMatchObject({ skipPayloadValidation: true });
  });

  it('aborts cleanly if canceled while preloadVectorAssets is pending', async () => {
    let resolvePreload: (val: qrExport.PreloadedVectorAssets) => void = () => {};
    vi.spyOn(qrExport, 'preloadVectorAssets').mockImplementationOnce(
      () => new Promise((resolve) => { resolvePreload = resolve; })
    );
    const spySvg = vi.spyOn(qrExport, 'generateQRSvg');

    const { options, addToast } = buildOptions('URL,Name\nhttps://example.com/1,A', { exportFormat: 'svg' });
    const { result } = renderHook(() => useBulkCsvExport(options));

    let runPromise!: Promise<void>;
    act(() => {
      runPromise = result.current.startBatchGeneration();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      result.current.cancelBatch();
    });
    await act(async () => {
      resolvePreload({
        encoder: { create: () => ({ modules: { size: 21, get: () => false } }) },
        logoImg: null,
        borderLogoImg: null,
        logoOmitted: false,
      });
      await runPromise;
    });

    expect(spySvg).not.toHaveBeenCalled();
    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'info', message: 'Batch canceled. No ZIP was made.' })
    );
  });
});
