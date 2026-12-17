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
import type { ChangeEvent } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useBulkCsvFileLoader, parseBulkCsvContent } from './useBulkCsvFileLoader';
import * as bulkCsv from '@/packages/bulk-csv';
import { CsvParseError, MAX_BULK_CSV_CHARS } from '@/packages/bulk-csv';

vi.mock('@/packages/bulk-csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/bulk-csv')>();
  return {
    ...actual,
    parseExcelToCsv: vi.fn(actual.parseExcelToCsv),
  };
});

function fileChangeEvent(file?: File): ChangeEvent<HTMLInputElement> {
  const input = {
    files: file ? [file] : [],
    value: file ? `C:\\fakepath\\${file.name}` : '',
  };
  return { target: input } as unknown as ChangeEvent<HTMLInputElement>;
}

/** Builds a minimal uncompressed `.xlsx` ZIP archive containing one inlineStr worksheet. */
function makeMinimalXlsx(sheetXml: string): Uint8Array {
  const nameBytes = new TextEncoder().encode('xl/worksheets/sheet1.xml');
  const contentBytes = new TextEncoder().encode(sheetXml);

  const localHeader = new Uint8Array(30 + nameBytes.length + contentBytes.length);
  const view = new DataView(localHeader.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint32(18, contentBytes.length, true);
  view.setUint32(22, contentBytes.length, true);
  view.setUint16(26, nameBytes.length, true);
  localHeader.set(nameBytes, 30);
  localHeader.set(contentBytes, 30 + nameBytes.length);

  const cdEntry = new Uint8Array(46 + nameBytes.length);
  const cdView = new DataView(cdEntry.buffer);
  cdView.setUint32(0, 0x02014b50, true);
  cdView.setUint16(4, 20, true);
  cdView.setUint16(6, 20, true);
  cdView.setUint32(20, contentBytes.length, true);
  cdView.setUint32(24, contentBytes.length, true);
  cdView.setUint16(28, nameBytes.length, true);
  cdEntry.set(nameBytes, 46);

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, 1, true);
  eocdView.setUint16(10, 1, true);
  eocdView.setUint32(12, cdEntry.length, true);
  eocdView.setUint32(16, localHeader.length, true);

  const archive = new Uint8Array(localHeader.length + cdEntry.length + eocd.length);
  archive.set(localHeader, 0);
  archive.set(cdEntry, localHeader.length);
  archive.set(eocd, localHeader.length + cdEntry.length);
  return archive;
}

describe('parseBulkCsvContent', () => {
  it('returns an empty outcome for blank content and an error for malformed CSV', () => {
    expect(parseBulkCsvContent('').table?.rows).toEqual([]);
    expect(parseBulkCsvContent('URL\n"unclosed').error).toBeTruthy();
  });
});

describe('useBulkCsvFileLoader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads CSV and TXT files, resets input value, and clears existing contactMapping', async () => {
    const onChange = vi.fn();
    const addToast = vi.fn();
    const { result } = renderHook(() =>
      useBulkCsvFileLoader({ hasContactMapping: true, onChange, addToast })
    );

    const csv = 'URL,Name\nhttps://example.com/1,One';
    const event = fileChangeEvent(new File([csv], 'links.csv', { type: 'text/csv' }));
    await act(async () => {
      await result.current.handleFileUpload(event);
    });

    expect(event.target.value).toBe('');
    expect(onChange).toHaveBeenCalledWith({
      csvContent: csv,
      fileName: 'links.csv',
      contactMapping: undefined,
    });
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', message: 'Loaded links.csv.' }));

    // Empty selection is a no-op
    onChange.mockClear();
    await act(async () => {
      await result.current.handleFileUpload(fileChangeEvent());
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('decodes UTF-16 tab-delimited TXT files', async () => {
    const onChange = vi.fn();
    const addToast = vi.fn();
    const { result } = renderHook(() =>
      useBulkCsvFileLoader({ hasContactMapping: false, onChange, addToast })
    );

    const text = 'URL\tName\nhttps://example.com/1\tTab1';
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let i = 0; i < text.length; i++) {
      bytes[2 + i * 2] = text.charCodeAt(i) & 0xff;
      bytes[3 + i * 2] = text.charCodeAt(i) >> 8;
    }

    await act(async () => {
      await result.current.handleFileUpload(fileChangeEvent(new File([bytes], 'unicode.txt', { type: 'text/plain' })));
    });

    expect(onChange).toHaveBeenCalledWith({ csvContent: text, fileName: 'unicode.txt' });
  });

  it('rejects files larger than MAX_BULK_CSV_CHARS', async () => {
    const onChange = vi.fn();
    const addToast = vi.fn();
    const { result } = renderHook(() =>
      useBulkCsvFileLoader({ hasContactMapping: false, onChange, addToast })
    );

    const oversized = new File(['a'], 'huge.csv', { type: 'text/csv' });
    Object.defineProperty(oversized, 'size', { value: MAX_BULK_CSV_CHARS + 1 });

    await act(async () => {
      await result.current.handleFileUpload(fileChangeEvent(oversized));
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', message: expect.stringContaining('huge.csv is too large') })
    );
  });

  it('rejects legacy .xls files by extension or MIME type', async () => {
    const onChange = vi.fn();
    const addToast = vi.fn();
    const { result } = renderHook(() =>
      useBulkCsvFileLoader({ hasContactMapping: false, onChange, addToast })
    );

    await act(async () => {
      await result.current.handleFileUpload(
        fileChangeEvent(new File(['legacy'], 'old.xls', { type: 'application/vnd.ms-excel' }))
      );
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        message: 'Legacy .xls files are not supported. Please save your spreadsheet as .xlsx or .csv.',
      })
    );
  });

  it('decodes valid .xlsx files and surfaces errors for corrupt, blank, and oversized workbooks', async () => {
    const onChange = vi.fn();
    const addToast = vi.fn();
    const { result } = renderHook(() =>
      useBulkCsvFileLoader({ hasContactMapping: false, onChange, addToast })
    );

    const xlsxBytes = makeMinimalXlsx(
      '<worksheet><sheetData>' +
        '<row><c t="inlineStr"><is><t>URL</t></is></c><c t="inlineStr"><is><t>Name</t></is></c></row>' +
        '<row><c t="inlineStr"><is><t>https://example.com/1</t></is></c><c t="inlineStr"><is><t>One</t></is></c></row>' +
        '</sheetData></worksheet>'
    );

    await act(async () => {
      await result.current.handleFileUpload(
        fileChangeEvent(
          new File([xlsxBytes], 'valid.xlsx', {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          })
        )
      );
    });
    expect(onChange).toHaveBeenCalledWith({
      csvContent: 'URL,Name\nhttps://example.com/1,One',
      fileName: 'valid.xlsx',
    });

    // Blank workbook
    vi.mocked(bulkCsv.parseExcelToCsv).mockResolvedValueOnce('   ');
    await act(async () => {
      await result.current.handleFileUpload(fileChangeEvent(new File(['x'], 'blank.xlsx')));
    });
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', message: 'Could not read blank.xlsx. Choose the file again.' })
    );

    // Oversized workbook (CsvParseError)
    vi.mocked(bulkCsv.parseExcelToCsv).mockRejectedValueOnce(new CsvParseError('Too many cells'));
    await act(async () => {
      await result.current.handleFileUpload(fileChangeEvent(new File(['x'], 'big.xlsx')));
    });
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        message: 'big.xlsx is too large to import. Split it into a smaller file and try again.',
      })
    );

    // Corrupt workbook
    vi.mocked(bulkCsv.parseExcelToCsv).mockRejectedValueOnce(new Error('Invalid zip'));
    await act(async () => {
      await result.current.handleFileUpload(fileChangeEvent(new File(['x'], 'corrupt.xlsx')));
    });
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', message: 'Could not read corrupt.xlsx. Choose the file again.' })
    );
  });

  it('drops stale file loads when a newer file pick completes first (#1587)', async () => {
    let finishExcel!: (csv: string) => void;
    vi.mocked(bulkCsv.parseExcelToCsv).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finishExcel = resolve;
      })
    );

    const onChange = vi.fn();
    const addToast = vi.fn();
    const { result } = renderHook(() =>
      useBulkCsvFileLoader({ hasContactMapping: false, onChange, addToast })
    );

    let firstPromise!: Promise<void>;
    act(() => {
      firstPromise = result.current.handleFileUpload(fileChangeEvent(new File(['x'], 'first.xlsx')));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.handleFileUpload(
        fileChangeEvent(new File(['URL\nhttps://example.com/2'], 'second.csv', { type: 'text/csv' }))
      );
    });

    await act(async () => {
      finishExcel('URL\nhttps://example.com/1');
      await firstPromise;
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ csvContent: 'URL\nhttps://example.com/2', fileName: 'second.csv' });
    expect(addToast).toHaveBeenCalledTimes(1);
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Loaded second.csv.' }));
  });
});
