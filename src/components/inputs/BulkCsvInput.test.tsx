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

import React from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { BulkCsvInput } from './BulkCsvInput';
import { LazyBulkCsvInput } from './LazyBulkCsvInput';
import type { BulkCsvData } from '@/packages/qr-payload';
import { SocialFormat } from '@/packages/core/types';
import { QRProvider, useQRStore, type QRStore } from '@/context/QRContext';
import { ToastProvider } from '../ui/Toast';
import * as downloadManager from '@/utils/downloadManager';
import * as qrExport from '@/packages/qr-export';
import * as bulkCsv from '@/packages/bulk-csv';
import {
  MAX_BULK_CSV_ROWS,
  SAMPLE_CSV_TEMPLATE,
  SAMPLE_TEXT_CSV_TEMPLATE,
  SAMPLE_VCARD_CSV_TEMPLATE,
} from '@/packages/bulk-csv';

// The real row check and Excel parser, wrapped so a test can count calls or hold one open.
vi.mock('@/packages/bulk-csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/bulk-csv')>();
  return {
    ...actual,
    categorizeCsvRows: vi.fn(actual.categorizeCsvRows),
    parseExcelToCsv: vi.fn(actual.parseExcelToCsv),
  };
});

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

/** Lists entry names and text contents in the central directory of a stored ZIP archive. */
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
    const content = new TextDecoder().decode(bytes.subarray(dataStart, dataStart + dataSize));
    entries.push({ name, content });

    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function downloadedZip(): Uint8Array {
  const call = vi.mocked(downloadManager.triggerFileDownload).mock.calls[0];
  expect(call).toBeDefined();
  return call[0];
}

// Spy on file download trigger
vi.spyOn(downloadManager, 'triggerFileDownload').mockImplementation(() => {});

// Mock HTMLCanvasElement methods for jsdom
HTMLCanvasElement.prototype.toBlob = vi.fn((callback) => {
  callback(new Blob(['mock-png-data'], { type: 'image/png' }));
});
HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');

function renderWithProvider(ui: React.ReactElement) {
  return render(<QRProvider>{ui}</QRProvider>);
}

function renderWithToasts(ui: React.ReactElement) {
  return render(
    <ToastProvider>
      <QRProvider>{ui}</QRProvider>
    </ToastProvider>
  );
}

/** The payload each generated code was asked to encode, in call order. */
function encodedValues(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls.map((call) => (call[0] as { value: string }).value);
}

describe('BulkCsvInput Component', () => {
  const initialData: BulkCsvData = {
    csvContent: '',
    payloadColumn: '',
    filenameColumn: '',
    exportFormat: 'png',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders upload prompt and sample template button when no CSV content is loaded', () => {
    renderWithProvider(<BulkCsvInput data={initialData} onChange={vi.fn()} />);

    expect(screen.getByText('Upload CSV, TXT, or Excel File')).toBeInTheDocument();
    expect(screen.getByText('Choose File')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download Sample Template' })).toBeInTheDocument();
  });

  it('triggers download of sample CSV template when Download Sample Template button is clicked', () => {
    renderWithProvider(<BulkCsvInput data={initialData} onChange={vi.fn()} />);

    const downloadBtn = screen.getByRole('button', { name: 'Download Sample Template' });
    fireEvent.click(downloadBtn);

    expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
      expect.anything(),
      'qrcraftly-sample-template.csv',
      'text/csv'
    );

    const callArgs = vi.mocked(downloadManager.triggerFileDownload).mock.calls[0];
    const downloadedText = new TextDecoder().decode(callArgs[0]);
    expect(downloadedText).toBe(SAMPLE_CSV_TEMPLATE);
  });

  it('parses uploaded CSV file, detects columns, and displays controls', async () => {
    const csvContent = 'URL,Name\nhttps://example.com/1,Code1\nhttps://example.com/2,Code2';
    const onChange = vi.fn();

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      fileName: 'test-batch.csv',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={onChange} />);

    expect(screen.getByText('test-batch.csv')).toBeInTheDocument();
    expect(screen.getByText('2 rows found • 2 columns detected')).toBeInTheDocument();

    const payloadSelect = screen.getByLabelText('Content Column');
    expect(payloadSelect).toHaveValue('URL');

    const filenameSelect = screen.getByLabelText('File Name Column');
    expect(filenameSelect).toHaveValue('Name');

    const formatSelect = screen.getByLabelText('Image Format');
    expect(formatSelect).toHaveValue('png');

    // Accessibility test: aria-describedby linkage and select attributes
    expect(payloadSelect).toHaveAttribute('aria-describedby', 'bulk-payload-column-desc');
    expect(filenameSelect).toHaveAttribute('aria-describedby', 'bulk-filename-column-desc');
    expect(payloadSelect).not.toHaveAttribute('data-testid');
    expect(filenameSelect).not.toHaveAttribute('data-testid');
    expect(document.getElementById('bulk-payload-column-desc')).toHaveTextContent('Auto-matched column choice');
    expect(document.getElementById('bulk-filename-column-desc')).toHaveTextContent('Auto-matched column choice');
  });

  it('lists unusual addresses without leaving them out (#1159)', () => {
    const csvContent = 'URL,Name\nhttps://example.com/1,A\nhttps://paypa1.com/login,B\nhttps://192.168.0.1/,C';
    renderWithProvider(<BulkCsvInput data={{ ...initialData, csvContent, fileName: 'x.csv' }} onChange={vi.fn()} />);
    const list = screen.getByTestId('bulk-unusual-rows');
    expect(list).toHaveTextContent(/Row 2: .*imitates paypal/);
    expect(list).toHaveTextContent(/Row 3: .*number instead of a name/);
    expect(list).not.toHaveTextContent('Row 1');
    expect(screen.getByText(/2 addresses look unusual/)).toBeInTheDocument();
  });

  it('displays warning when CSV contains over 100 rows', () => {
    // Generate CSV with 105 rows
    const header = 'URL,Name\n';
    const rows = Array.from({ length: 105 }, (_, i) => `https://example.com/${i + 1},Name_${i + 1}`).join('\n');
    const csvContent = header + rows;

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      fileName: 'large-batch.csv',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    expect(screen.getByText(/Large batch processing time/)).toBeInTheDocument();
    expect(screen.getByText(/This CSV file contains 105 rows/)).toBeInTheDocument();
  });

  it('renders preflight summary card and updates button label when CSV contains rows with empty payload values', async () => {
    const csvContent = 'URL,Name\nhttps://example.com/1,Code1\n,Code2\nhttps://example.com/3,Code3';

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'png',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    expect(screen.getByTestId('preflight-summary-card')).toBeInTheDocument();
    expect(screen.getByTestId('count-total')).toHaveTextContent('3');
    expect(screen.getByTestId('count-valid')).toHaveTextContent('2');
    expect(screen.getByTestId('count-empty')).toHaveTextContent('1');

    // Toggle row details
    const toggleBtn = screen.getByTestId('preflight-expand-toggle');
    fireEvent.click(toggleBtn);

    expect(screen.getByTestId('preflight-details-list')).toBeInTheDocument();
    expect(screen.getByText("Missing value in payload column 'URL'")).toBeInTheDocument();

    const generateBtn = screen.getByRole('button', { name: 'Generate Batch for 2 Valid Rows' });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        'qr-codes-batch.zip',
        'application/zip'
      );
    });
  });

  it('generates ZIP batch and triggers file download for valid CSV rows in SVG format', async () => {
    const csvContent = 'URL,Name\nhttps://example.com/1,Code1\nhttps://example.com/2,Code2';

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'svg',
      fileName: 'urls.csv',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    const generateBtn = screen.getByRole('button', { name: 'Generate Batch' });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        'urls-qrcodes.zip',
        'application/zip'
      );
    });
    expect(zipEntryNames(downloadedZip())).toEqual(['Code1.svg', 'Code2.svg']);
  });

  it('generates ZIP batch and triggers file download for valid CSV rows in PNG format', async () => {
    const csvContent = 'URL,Name\nhttps://example.com/1,Code1\nhttps://example.com/2,Code2';

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'png',
      fileName: 'urls.csv',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    const generateBtn = screen.getByRole('button', { name: 'Generate Batch' });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        'urls-qrcodes.zip',
        'application/zip'
      );
    });
  });

  it('generates ZIP batch and triggers file download for valid CSV rows in EPS format', async () => {
    const convertEpsSpy = vi.spyOn(qrExport, 'convertSvgToEps');
    const csvContent = 'URL,Name\nhttps://example.com/1,Code1\nhttps://example.com/2,Code2';

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'eps',
      fileName: 'urls.csv',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    const generateBtn = screen.getByRole('button', { name: 'Generate Batch' });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        'urls-qrcodes.zip',
        'application/zip'
      );
    });
    expect(convertEpsSpy).toHaveBeenCalledTimes(2);
    const epsEntries = zipEntries(downloadedZip());
    expect(epsEntries.map((e) => e.name)).toEqual(['Code1.eps', 'Code2.eps']);
    expect(epsEntries[0].content).toMatch(/^%!PS-Adobe-3\.0 EPSF-3\.0/);
    expect(epsEntries[1].content).toMatch(/^%!PS-Adobe-3\.0 EPSF-3\.0/);
    convertEpsSpy.mockRestore();
  });

  it('generates ZIP batch and triggers file download for valid CSV rows in PDF format', async () => {
    const convertPdfSpy = vi.spyOn(qrExport, 'convertSvgToPdf');
    const csvContent = 'URL,Name\nhttps://example.com/1,Code1\nhttps://example.com/2,Code2';

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'pdf',
      fileName: 'urls.csv',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    const generateBtn = screen.getByRole('button', { name: 'Generate Batch' });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        'urls-qrcodes.zip',
        'application/zip'
      );
    });
    expect(convertPdfSpy).toHaveBeenCalledTimes(2);
    const pdfEntries = zipEntries(downloadedZip());
    expect(pdfEntries.map((e) => e.name)).toEqual(['Code1.pdf', 'Code2.pdf']);
    expect(pdfEntries[0].content).toMatch(/^%PDF-/);
    expect(pdfEntries[1].content).toMatch(/^%PDF-/);
    convertPdfSpy.mockRestore();
  });

  it('stops batch, creates no ZIP, and shows error toast when MissingImageError is thrown during vector conversion', async () => {
    const convertEpsSpy = vi.spyOn(qrExport, 'convertSvgToEps').mockRejectedValue(new qrExport.MissingImageError());
    const csvContent = 'URL,Name\nhttps://example.com/1,Code1\nhttps://example.com/2,Code2';

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'eps',
    };

    renderWithToasts(<BulkCsvInput data={data} onChange={vi.fn()} />);

    const generateBtn = screen.getByRole('button', { name: 'Generate Batch' });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/The logo couldn't be embedded in EPS\/PDF files/i);
    });

    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
    convertEpsSpy.mockRestore();
  });

  it('skips rows with dangerous payloads, lists them, and still zips the rest (#1152)', async () => {
    const csvContent = [
      'URL,Name',
      'https://example.com/ok,Good',
      'javascript:alert(1),Bad1',
      'data:text/html;base64,PHNjcmlwdD4=,Bad2',
      'intent://x#Intent;scheme=http;end,Bad3',
      'mailto:a@example.com,Mail',
    ].join('\n');
    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'svg',
      fileName: `../evil${String.fromCharCode(0x202e)}fdp.csv`,
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Generate Batch/ }));

    await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());
    expect(zipEntryNames(downloadedZip())).toEqual(['Good.svg', 'Mail.svg']);
    // The ZIP name built from the uploaded file name is sanitised too.
    expect(vi.mocked(downloadManager.triggerFileDownload).mock.calls[0][1]).toBe('_evilfdp-qrcodes.zip');

    const list = await screen.findByTestId('bulk-skipped-rows');
    expect(list.textContent).toContain('Row 2');
    expect(list.textContent).toContain('Row 3');
    expect(list.textContent).toContain('Row 4');
    expect(list.textContent).not.toContain('Row 1:');
  });

  it('triggers download of error log CSV when Export Error Log (CSV) button is clicked for skipped rows', async () => {
    const csvContent = [
      'URL,Name',
      'https://example.com/ok,Good',
      'javascript:alert(1),Bad',
    ].join('\n');
    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'svg',
      fileName: 'my-list.csv',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Generate Batch/ }));

    await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());
    vi.mocked(downloadManager.triggerFileDownload).mockClear();

    const exportBtn = screen.getAllByTestId('export-error-log-button')[0];
    expect(exportBtn).toBeInTheDocument();
    fireEvent.click(exportBtn);

    expect(downloadManager.triggerFileDownload).toHaveBeenCalledTimes(1);
    const [bytes, fileName, mimeType] = vi.mocked(downloadManager.triggerFileDownload).mock.calls[0];
    expect(ArrayBuffer.isView(bytes)).toBe(true);
    expect(fileName).toBe('my-list-error-log.csv');
    expect(mimeType).toBe('text/csv');

    const downloadedText = new TextDecoder().decode(bytes);
    expect(downloadedText).toContain('Row Number,Category,Reason,Payload');
    expect(downloadedText).toContain('2,skipped,Unsafe URL scheme or malicious protocol detected.,');
  });

  it('makes no ZIP and disables button when every row is blocked', async () => {
    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'URL,Name\njavascript:alert(1),A',
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'svg',
    };
    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    const btn = screen.getByRole('button', { name: 'No Valid Rows to Generate' });
    expect(btn).toBeDisabled();
    expect(screen.getByTestId('count-unsafe')).toHaveTextContent('1');
    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
  });

  it('skips rows without a payload and de-duplicates file names directly', async () => {
    const csvContent = 'URL,Name\nhttps://example.com/1,Same\n,Empty\nhttps://example.com/3,same\nhttps://example.com/4,a/b';
    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'svg',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch for 3 Valid Rows' }));

    await waitFor(() => {
      expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        'qr-codes-batch.zip',
        'application/zip'
      );
    });
    expect(zipEntryNames(downloadedZip())).toEqual(['Same.svg', 'same_2.svg', 'a_b.svg']);
  });

  it(`warns and keeps only the first ${MAX_BULK_CSV_ROWS} rows of a larger file`, () => {
    const lines = Array.from({ length: MAX_BULK_CSV_ROWS + 20 }, (_, i) => `https://example.com/${i},N${i}`);
    const data: BulkCsvData = { ...initialData, csvContent: `URL,Name\n${lines.join('\n')}` };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    expect(screen.getByText(/Row limit reached/)).toBeInTheDocument();
    expect(screen.getByText(`${MAX_BULK_CSV_ROWS} rows found • 2 columns detected`)).toBeInTheDocument();
  });

  it('shows a parse error for malformed CSV and disables generation', () => {
    const data: BulkCsvData = { ...initialData, csvContent: 'URL,Name\n"https://example.com,unterminated' };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    expect(screen.getByText(/Could not read this CSV/)).toBeInTheDocument();
    expect(screen.getByText(/Unterminated quoted field/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'No Valid Rows to Generate' })).toBeDisabled();
  });

  it('stores the detected column defaults', async () => {
    const onChange = vi.fn();
    const data: BulkCsvData = { ...initialData, csvContent: 'id,link\n1,https://example.com' };

    renderWithProvider(<BulkCsvInput data={data} onChange={onChange} />);

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ payloadColumn: 'link', filenameColumn: 'id' });
    });
  });

  it('reads an uploaded file into memory', async () => {
    const onChange = vi.fn();
    renderWithProvider(<BulkCsvInput data={initialData} onChange={onChange} />);

    const file = new File(['URL,Name\nhttps://example.com,One'], 'batch.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('Upload CSV, TXT, or Excel file'), { target: { files: [file] } });

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({
        csvContent: 'URL,Name\nhttps://example.com,One',
        fileName: 'batch.csv',
      });
    });
  });

  it('loads the batch generator lazily through the registry wrapper', async () => {
    renderWithProvider(<LazyBulkCsvInput data={initialData} onChange={vi.fn()} />);
    expect(await screen.findByText('Upload CSV, TXT, or Excel File')).toBeInTheDocument();
  });

  it('renders resolution selector when PNG format is active and updates BulkCsvData on selection', () => {
    const onChange = vi.fn();
    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'URL,Name\nhttps://example.com/1,Code1',
      exportFormat: 'png',
      exportResolution: 1000,
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={onChange} />);

    const resSelect = screen.getByLabelText('PNG Width');
    expect(resSelect).toBeInTheDocument();
    expect(resSelect).toHaveValue('1000');

    fireEvent.change(resSelect, { target: { value: '2000' } });
    expect(onChange).toHaveBeenCalledWith({ exportResolution: 2000 });
  });

  it('hides resolution selector when vector formats (SVG, EPS, PDF) are active', () => {
    const dataSvg: BulkCsvData = {
      ...initialData,
      csvContent: 'URL,Name\nhttps://example.com/1,Code1',
      exportFormat: 'svg',
    };
    const { rerender } = renderWithProvider(<BulkCsvInput data={dataSvg} onChange={vi.fn()} />);
    expect(screen.queryByLabelText('PNG Width')).not.toBeInTheDocument();

    const dataEps: BulkCsvData = { ...dataSvg, exportFormat: 'eps' };
    rerender(
      <QRProvider>
        <BulkCsvInput data={dataEps} onChange={vi.fn()} />
      </QRProvider>
    );
    expect(screen.queryByLabelText('PNG Width')).not.toBeInTheDocument();

    const dataPdf: BulkCsvData = { ...dataSvg, exportFormat: 'pdf' };
    rerender(
      <QRProvider>
        <BulkCsvInput data={dataPdf} onChange={vi.fn()} />
      </QRProvider>
    );
    expect(screen.queryByLabelText('PNG Width')).not.toBeInTheDocument();
  });

  it('updates export format when EPS or PDF is selected in the format dropdown', () => {
    const onChange = vi.fn();
    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'URL,Name\nhttps://example.com/1,Code1',
      exportFormat: 'png',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={onChange} />);

    const formatSelect = screen.getByLabelText('Image Format');
    expect(formatSelect).toBeInTheDocument();

    fireEvent.change(formatSelect, { target: { value: 'eps' } });
    expect(onChange).toHaveBeenCalledWith({ exportFormat: 'eps' });

    fireEvent.change(formatSelect, { target: { value: 'pdf' } });
    expect(onChange).toHaveBeenCalledWith({ exportFormat: 'pdf' });
  });

  it('passes configured resolution to renderQRRaster during PNG batch generation', async () => {
    const rasterSpy = vi.spyOn(qrExport, 'renderQRRaster');
    const csvContent = 'URL,Name\nhttps://example.com/1,Code1';

    const data: BulkCsvData = {
      ...initialData,
      csvContent,
      payloadColumn: 'URL',
      filenameColumn: 'Name',
      exportFormat: 'png',
      exportResolution: 2000,
      fileName: 'urls.csv',
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

    const generateBtn = screen.getByRole('button', { name: 'Generate Batch' });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(rasterSpy).toHaveBeenCalledWith(
        expect.objectContaining({ value: 'https://example.com/1' }),
        2000,
        expect.objectContaining({ canvas: expect.any(HTMLCanvasElement) })
      );
    });
    const renderedCanvas = await rasterSpy.mock.results[0].value;
    expect(renderedCanvas.width).toBe(2000);
    expect(renderedCanvas.height).toBe(2000);

    rasterSpy.mockRestore();
  });

  it('keeps the design shape for Story and Portrait PNGs (#1289)', async () => {
    const rasterSpy = vi.spyOn(qrExport, 'renderQRRaster');
    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'URL,Name\nhttps://example.com/1,Code1',
      exportResolution: 1080,
    };
    render(
      <QRProvider initialConfig={{ socialFormat: SocialFormat.STORY_9_16 }}>
        <BulkCsvInput data={data} onChange={vi.fn()} />
      </QRProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
    await waitFor(() =>
      expect(rasterSpy).toHaveBeenCalledWith(
        expect.objectContaining({ value: 'https://example.com/1' }),
        1080,
        expect.objectContaining({ canvas: expect.any(HTMLCanvasElement) })
      )
    );
    const renderedCanvas = await rasterSpy.mock.results[0].value;
    expect(renderedCanvas.width).toBe(1080);
    expect(renderedCanvas.height).toBe(1920);
    rasterSpy.mockRestore();
  });

  it('renders bulk PNG rows directly with renderQRRaster, reuses one canvas, and skips SVG serialization', async () => {
    const rasterSpy = vi.spyOn(qrExport, 'renderQRRaster');
    const svgSpy = vi.spyOn(qrExport, 'generateQRSvg');
    const rasterizeSpy = vi.spyOn(qrExport, 'rasterizeSvgToCanvas');

    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'URL,Name\nhttps://example.com/1,Code1\nhttps://example.com/2,Code2\nhttps://example.com/3,Code3',
      exportFormat: 'png',
      exportResolution: 512,
    };

    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));

    await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());

    expect(rasterSpy).toHaveBeenCalledTimes(3);
    expect(svgSpy).not.toHaveBeenCalled();
    expect(rasterizeSpy).not.toHaveBeenCalled();

    const canvases = rasterSpy.mock.calls.map((call) => call[2]?.canvas);
    expect(canvases[0]).toBeInstanceOf(HTMLCanvasElement);
    expect(canvases[1]).toBe(canvases[0]);
    expect(canvases[2]).toBe(canvases[0]);

    const encoders = rasterSpy.mock.calls.map((call) => call[2]?.encoder);
    expect(encoders[0]).toBeDefined();
    expect(encoders[1]).toBe(encoders[0]);
    expect(encoders[2]).toBe(encoders[0]);

    rasterSpy.mockRestore();
    svgSpy.mockRestore();
    rasterizeSpy.mockRestore();
  });

  it('encodes links exactly as the single Link generator does, spaces included (#1285)', async () => {
    const svgSpy = vi.spyOn(qrExport, 'generateQRSvg');
    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'URL,Name\nhttps://example.com/ok,A\nhttps://example.com/my file.pdf,B\nexample.com,C',
      exportFormat: 'svg',
    };
    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
    await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());
    expect(zipEntryNames(downloadedZip())).toEqual(['A.svg', 'B.svg', 'C.svg']);
    expect(encodedValues(svgSpy)).toEqual([
      'https://example.com/ok',
      'https://example.com/my%20file.pdf',
      'https://example.com/',
    ]);
    svgSpy.mockRestore();
  });

  it('encodes plain text as typed in Text mode (#1285)', async () => {
    const svgSpy = vi.spyOn(qrExport, 'generateQRSvg');
    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'qr,Name\n"BEGIN:VCARD\nFN:Jane Doe\nEND:VCARD",Jane\nOrder no. 5,Order\njohn.doe@example.com,John',
      exportFormat: 'svg',
      contentType: 'text',
    };
    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    expect(screen.getByLabelText('Content Type')).toHaveValue('text');
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
    await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());
    expect(encodedValues(svgSpy)).toEqual(['BEGIN:VCARD\nFN:Jane Doe\nEND:VCARD', 'Order no. 5', 'john.doe@example.com']);
    svgSpy.mockRestore();
  });

  it('switches the content type', () => {
    const onChange = vi.fn();
    renderWithProvider(<BulkCsvInput data={{ ...initialData, csvContent: 'URL\nhttps://example.com' }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Content Type'), { target: { value: 'text' } });
    expect(onChange).toHaveBeenCalledWith({ contentType: 'text' });
  });

  it('says beside the preview when the previewed row is left out (#1285)', () => {
    const data: BulkCsvData = { ...initialData, csvContent: 'URL,Name\njavascript:alert(1),A\nhttps://example.com,B' };
    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    expect(screen.getByTestId('bulk-preview-row')).toHaveTextContent(/Preview: row 1\..*This row is left out of the ZIP: /);
  });

  it('skips a row too long for a QR code and zips the rest (#1286)', async () => {
    const long = `https://example.com/${'a'.repeat(3000)}`;
    const data: BulkCsvData = {
      ...initialData,
      csvContent: `URL,Name\nhttps://example.com/1,One\n${long},Two\nhttps://example.com/3,Three`,
      exportFormat: 'svg',
    };
    renderWithToasts(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
    await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());
    expect(zipEntryNames(downloadedZip())).toEqual(['One.svg', 'Three.svg']);
    const list = await screen.findByTestId('bulk-skipped-rows');
    expect(list).toHaveTextContent(/Row 2: Too long for a QR code at error correction level/);
    expect(await screen.findByText(/Downloaded a ZIP with 2 QR codes\. 1 row was left out\./)).toBeInTheDocument();
  });

  it('reads semicolon-separated files (#1287)', async () => {
    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'URL;Name\nhttps://example.com/1;Code1\nhttps://example.com/2;Code2',
      exportFormat: 'svg',
    };
    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    expect(screen.getByText(/2 rows found • 2 columns detected • semicolon-separated/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
    await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());
    expect(zipEntryNames(downloadedZip())).toEqual(['Code1.svg', 'Code2.svg']);
  });

  it('reads an uploaded UTF-16 tab-delimited file, as Excel saves "Unicode Text" (#1287)', async () => {
    const text = 'URL\tName\r\nhttps://example.com/1\tCode1\r\n';
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) bytes[2 + i * 2] = text.charCodeAt(i);
    const onChange = vi.fn();
    renderWithProvider(<BulkCsvInput data={initialData} onChange={onChange} />);
    const file = new File([bytes], 'export.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('Upload CSV, TXT, or Excel file'), { target: { files: [file] } });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ csvContent: text, fileName: 'export.txt' }));
  });

  it('cancels a running batch: no ZIP, and a notice (#1290)', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `https://example.com/${i},N${i}`);
    const data: BulkCsvData = { ...initialData, csvContent: `URL,Name\n${lines.join('\n')}`, exportFormat: 'svg' };
    renderWithToasts(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Batch canceled. No ZIP was made.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument());
    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
  });

  it('stops the batch when the page is left (#1290)', async () => {
    const svgSpy = vi.spyOn(qrExport, 'generateQRSvg');
    const lines = Array.from({ length: 30 }, (_, i) => `https://example.com/${i},N${i}`);
    const data: BulkCsvData = { ...initialData, csvContent: `URL,Name\n${lines.join('\n')}`, exportFormat: 'svg' };
    const { unmount } = renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
    await waitFor(() => expect(svgSpy).toHaveBeenCalled());
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
    expect(svgSpy.mock.calls.length).toBeLessThan(30);
    svgSpy.mockRestore();
  });

  it('clears the skipped-rows list when another file is loaded (#1291)', async () => {
    const one: BulkCsvData = { ...initialData, csvContent: 'URL,Name\nhttps://example.com/1,A\njavascript:alert(1),B', exportFormat: 'svg' };
    const { rerender } = renderWithProvider(<BulkCsvInput data={one} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Generate Batch/ }));
    expect(await screen.findByTestId('bulk-skipped-rows')).toBeInTheDocument();
    const two: BulkCsvData = { ...one, csvContent: 'URL,Name\nhttps://example.com/2,C', fileName: 'two.csv' };
    rerender(
      <QRProvider>
        <BulkCsvInput data={two} onChange={vi.fn()} />
      </QRProvider>
    );
    await waitFor(() => expect(screen.queryByTestId('bulk-skipped-rows')).not.toBeInTheDocument());
  });

  it('reports spreadsheet row numbers and names fallback files after them (#1291)', async () => {
    const data: BulkCsvData = {
      ...initialData,
      csvContent: 'URL,Name\njavascript:alert(1),Bad\n\nhttps://example.com/3,',
      exportFormat: 'svg',
    };
    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Generate Batch/ }));
    await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());
    expect(zipEntryNames(downloadedZip())).toEqual(['qr_3.svg']);
    expect(await screen.findByTestId('bulk-skipped-rows')).toHaveTextContent('Row 1:');
  });

  it('renders a CSV whose header is __proto__ (#1291)', () => {
    const data: BulkCsvData = { ...initialData, csvContent: '__proto__\nhttps://example.com/1' };
    renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);
    expect(screen.getByText('1 rows found • 1 columns detected')).toBeInTheDocument();
    expect(screen.getByTestId('count-valid')).toHaveTextContent('1');
  });

  it('does not pick a URL column as the file name column (#1291)', async () => {
    const onChange = vi.fn();
    renderWithProvider(<BulkCsvInput data={{ ...initialData, csvContent: 'Video URL,Title\nhttps://example.com,Intro' }} onChange={onChange} />);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ payloadColumn: 'Video URL', filenameColumn: 'Title' }));
  });

  it('previews the first rows under the chosen content and file name columns', () => {
    const csvContent = 'URL,Name,Note\nhttps://example.com/1,first,a\nhttps://example.com/2,second,b\nhttps://example.com/3,third,c\nhttps://example.com/4,fourth,d';
    const onChange = vi.fn();
    const base = { ...initialData, csvContent, fileName: 'batch.csv', payloadColumn: 'URL', filenameColumn: 'Name' };
    const { rerender } = renderWithProvider(<BulkCsvInput data={base} onChange={onChange} />);

    const table = screen.getByRole('table');
    expect(within(table).getByRole('caption')).toHaveTextContent('First 3 rows');
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(screen.queryByText('fourth')).not.toBeInTheDocument();

    // Changing the File Name Column in the select reports the mapping; the table follows the new data.
    fireEvent.change(screen.getByLabelText('File Name Column'), { target: { value: 'Note' } });
    expect(onChange).toHaveBeenCalledWith({ filenameColumn: 'Note' });
    rerender(
      <QRProvider>
        <BulkCsvInput data={{ ...base, filenameColumn: 'Note' }} onChange={onChange} />
      </QRProvider>
    );
    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual(['Row', 'URLContent', 'NoteFile name']);
    expect(screen.getByText('c')).toBeInTheDocument();

    rerender(
      <QRProvider>
        <BulkCsvInput data={{ ...base, payloadColumn: 'Name', filenameColumn: 'URL' }} onChange={onChange} />
      </QRProvider>
    );
    expect(screen.getAllByRole('columnheader')[1]).toHaveTextContent('NameContent');
    expect(screen.getByText('second')).toBeInTheDocument();
  });

  describe('Pre-flight Logo Asset Validation', () => {
    it('halts PNG batch generation and shows actionable error toast when custom logo URL fails preflight check', async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
      });

      try {
        const spyPreflight = vi.spyOn(qrExport, 'preflightLogoCheck');
        const csvContent = 'URL,Name\nhttps://example.com/1,Code1\nhttps://example.com/2,Code2';
        const data: BulkCsvData = {
          ...initialData,
          csvContent,
          payloadColumn: 'URL',
          filenameColumn: 'Name',
          exportFormat: 'png',
        };

        renderWithToasts(
          <QRProvider
            initialConfig={{
              logoUrl: 'https://example.com/unreachable-logo.png',
            }}
          >
            <BulkCsvInput data={data} onChange={vi.fn()} />
          </QRProvider>
        );

        const generateBtn = screen.getByRole('button', { name: 'Generate Batch' });
        fireEvent.click(generateBtn);

        await waitFor(() => {
          expect(spyPreflight).toHaveBeenCalled();
        });

        await waitFor(() => {
          expect(screen.getByRole('alert')).toHaveTextContent(/Could not load custom logo asset/i);
        });

        expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
        spyPreflight.mockRestore();
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('continues SVG batch export and warns user with toast when remote logo loading fails', async () => {
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
      });

      try {
        const csvContent = 'URL,Name\nhttps://example.com/1,Code1';
        const data: BulkCsvData = {
          ...initialData,
          csvContent,
          payloadColumn: 'URL',
          filenameColumn: 'Name',
          exportFormat: 'svg',
        };

        renderWithToasts(
          <QRProvider
            initialConfig={{
              logoUrl: 'https://example.com/unreachable-logo.png',
            }}
          >
            <BulkCsvInput data={data} onChange={vi.fn()} />
          </QRProvider>
        );

        const generateBtn = screen.getByRole('button', { name: 'Generate Batch' });
        fireEvent.click(generateBtn);

        await waitFor(() => {
          expect(downloadManager.triggerFileDownload).toHaveBeenCalled();
        });

        await waitFor(() => {
          expect(screen.getByRole('alert')).toHaveTextContent(/The logo was left out of these codes/i);
        });
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('closes the progress dialog when the batch is canceled during the logo check', async () => {
      let finishCheck: (result: { ok: boolean }) => void = () => {};
      const spyPreflight = vi
        .spyOn(qrExport, 'preflightLogoCheck')
        .mockImplementation(() => new Promise((resolve) => { finishCheck = resolve; }));
      const data: BulkCsvData = { ...initialData, csvContent: 'URL,Name\nhttps://example.com/1,Code1', exportFormat: 'png' };
      renderWithToasts(
        <QRProvider initialConfig={{ logoUrl: 'data:image/png;base64,AA==' }}>
          <BulkCsvInput data={data} onChange={vi.fn()} />
        </QRProvider>
      );
      fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
      await waitFor(() => expect(spyPreflight).toHaveBeenCalled());
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      finishCheck({ ok: true });

      expect(await screen.findByText('Batch canceled. No ZIP was made.')).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Generate Batch' })).toBeEnabled();
      expect(downloadManager.triggerFileDownload).not.toHaveBeenCalled();
      spyPreflight.mockRestore();
    });
  });
});

describe('BulkCsvInput preflight (#1481)', () => {
  it('re-checks the rows only when design text changes, not on colour or size changes', () => {
    const store: { current: QRStore | null } = { current: null };
    const Capture = () => {
      store.current = useQRStore();
      return null;
    };
    const csvContent = 'url,name\nhttps://example.com,one\nhttps://example.org,two\n';
    renderWithProvider(
      <>
        <Capture />
        <BulkCsvInput data={{ csvContent, payloadColumn: 'url', filenameColumn: 'name', exportFormat: 'png' }} onChange={vi.fn()} />
      </>
    );
    const categorize = vi.mocked(bulkCsv.categorizeCsvRows);
    const before = categorize.mock.calls.length;
    expect(before).toBeGreaterThan(0);

    act(() => store.current?.updateConfig({ fgColor: '#123456' }));
    act(() => store.current?.updateConfig({ logoSize: 0.3 }));
    expect(categorize.mock.calls.length).toBe(before);

    act(() => store.current?.updateConfig({ frameText: 'Scan me' }));
    expect(categorize.mock.calls.length).toBe(before + 1);
  });
});

describe('Interactive CSV Column Mapping UI', () => {
  it('displays auto-matched badges and inline sample cell previews', () => {
    const csvContent = 'promo_link,member_id\nhttps://example.com/promo1,MEM001\nhttps://example.com/promo2,MEM002';
    const onChange = vi.fn();
    renderWithProvider(
      <BulkCsvInput
        data={{ csvContent, payloadColumn: 'promo_link', filenameColumn: 'member_id', exportFormat: 'png' }}
        onChange={onChange}
      />
    );

    expect(screen.getByTestId('payload-auto-matched-badge')).toHaveTextContent('Auto-matched');
    expect(screen.getByTestId('filename-auto-matched-badge')).toHaveTextContent('Auto-matched');

    expect(screen.getByTestId('bulk-payload-sample-preview')).toHaveTextContent('https://example.com/promo1');
    expect(screen.getByTestId('bulk-filename-sample-preview')).toHaveTextContent('MEM001');
  });

  it('updates badge to Mapped when a column is manually chosen', () => {
    const csvContent = 'promo_link,member_id,extra_col,notes\nhttps://example.com/promo1,MEM001,EXT1,Note1';
    const onChange = vi.fn();
    renderWithProvider(
      <BulkCsvInput
        data={{ csvContent, payloadColumn: 'member_id', filenameColumn: 'notes', exportFormat: 'png' }}
        onChange={onChange}
      />
    );

    expect(screen.getByTestId('payload-mapped-badge')).toHaveTextContent('Mapped');
    expect(screen.getByTestId('filename-mapped-badge')).toHaveTextContent('Mapped');
    expect(document.getElementById('bulk-payload-column-desc')).toHaveTextContent('Manually mapped column choice');
    expect(document.getElementById('bulk-filename-column-desc')).toHaveTextContent('Manually mapped column choice');
    expect(within(screen.getByLabelText('Content Column')).queryByRole('option', { name: '(None)' })).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('File Name Column')).queryByRole('option', { name: '(None)' })).not.toBeInTheDocument();
    expect(screen.getByText('File Name')).toHaveClass('text-fg-soft');
  });

  it('displays (empty) in sample previews when first-row cells are blank', () => {
    const csvContent = 'URL,Name,Notes\n,,first-row-note\nhttps://example.com/2,Code2,ok';
    renderWithProvider(
      <BulkCsvInput
        data={{ csvContent, payloadColumn: 'URL', filenameColumn: 'Name', exportFormat: 'png' }}
        onChange={vi.fn()}
      />
    );

    expect(screen.getByTestId('bulk-payload-sample-preview')).toHaveTextContent('(empty)');
    expect(screen.getByTestId('bulk-filename-sample-preview')).toHaveTextContent('(empty)');
  });

  it('swaps payload and filename columns when Swap Columns button is clicked', () => {
    const csvContent = 'URL,Name\nhttps://example.com,item1';
    const onChange = vi.fn();
    renderWithProvider(
      <BulkCsvInput
        data={{ csvContent, payloadColumn: 'URL', filenameColumn: 'Name', exportFormat: 'png' }}
        onChange={onChange}
      />
    );

    const swapBtn = screen.getByRole('button', { name: 'Swap Columns' });
    expect(swapBtn).toHaveAccessibleName('Swap Columns');
    expect(swapBtn).toHaveAttribute('title', 'Swap Content and File Name columns');
    fireEvent.click(swapBtn);

    expect(onChange).toHaveBeenCalledWith({ payloadColumn: 'Name', filenameColumn: 'URL' });
  });

  it('auto-matches unspecific headers using cell fallback sample inspection', () => {
    const csvContent = 'FieldA,FieldB\nID_101,https://example.com/target\nID_102,https://example.com/target2';
    const onChange = vi.fn();
    renderWithProvider(
      <BulkCsvInput
        data={{ csvContent, payloadColumn: '', filenameColumn: '', exportFormat: 'png' }}
        onChange={onChange}
      />
    );

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ payloadColumn: 'FieldB', filenameColumn: 'FieldA' })
    );
  });
});

describe('Excel Spreadsheet Parsing (.xlsx)', () => {
  const initialData: BulkCsvData = {
    csvContent: '',
    payloadColumn: '',
    filenameColumn: '',
    exportFormat: 'png',
  };

  it('shows an error toast when a legacy .xls file is uploaded', async () => {
    const htmlTable = '<table><tr><td>Website</td><td>Label</td></tr><tr><td>https://example.com/xls1</td><td>XLS1</td></tr></table>';
    const excelBuffer = new TextEncoder().encode(htmlTable);

    const onChange = vi.fn();
    renderWithToasts(<BulkCsvInput data={initialData} onChange={onChange} />);

    const file = new File([excelBuffer], 'legacy.xls', { type: 'application/vnd.ms-excel' });
    fireEvent.change(screen.getByLabelText('Upload CSV, TXT, or Excel file'), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Legacy .xls files are not supported. Please save your spreadsheet as .xlsx or .csv.'
      );
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reads an uploaded .xlsx spreadsheet using Rust WebAssembly parser', async () => {
    const sheetXml =
      '<worksheet><sheetData>' +
      '<row><c t="inlineStr"><is><t>URL</t></is></c><c t="inlineStr"><is><t>Name</t></is></c></row>' +
      '<row><c t="inlineStr"><is><t>https://example.com/excel1</t></is></c><c t="inlineStr"><is><t>Excel1</t></is></c></row>' +
      '<row><c t="inlineStr"><is><t>https://example.com/excel2</t></is></c><c t="inlineStr"><is><t>Excel2</t></is></c></row>' +
      '</sheetData></worksheet>';
    const nameBytes = new TextEncoder().encode('xl/worksheets/sheet1.xml');
    const contentBytes = new TextEncoder().encode(sheetXml);

    const localHeader = new Uint8Array(30 + nameBytes.length + contentBytes.length);
    const view = new DataView(localHeader.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0, true);
    view.setUint16(8, 0, true);
    view.setUint32(10, 0, true);
    view.setUint32(14, 0, true);
    view.setUint32(18, contentBytes.length, true);
    view.setUint32(22, contentBytes.length, true);
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);
    localHeader.set(contentBytes, 30 + nameBytes.length);

    const cdEntry = new Uint8Array(46 + nameBytes.length);
    const cdView = new DataView(cdEntry.buffer);
    cdView.setUint32(0, 0x02014b50, true);
    cdView.setUint16(4, 20, true);
    cdView.setUint16(6, 20, true);
    cdView.setUint16(8, 0, true);
    cdView.setUint16(10, 0, true);
    cdView.setUint32(12, 0, true);
    cdView.setUint32(16, 0, true);
    cdView.setUint32(20, contentBytes.length, true);
    cdView.setUint32(24, contentBytes.length, true);
    cdView.setUint16(28, nameBytes.length, true);
    cdView.setUint16(30, 0, true);
    cdView.setUint16(32, 0, true);
    cdView.setUint16(34, 0, true);
    cdView.setUint16(36, 0, true);
    cdView.setUint32(38, 0, true);
    cdView.setUint32(42, 0, true);
    cdEntry.set(nameBytes, 46);

    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, 0x06054b50, true);
    eocdView.setUint16(4, 0, true);
    eocdView.setUint16(6, 0, true);
    eocdView.setUint16(8, 1, true);
    eocdView.setUint16(10, 1, true);
    eocdView.setUint32(12, cdEntry.length, true);
    eocdView.setUint32(16, localHeader.length, true);
    eocdView.setUint16(20, 0, true);

    const excelBuffer = new Uint8Array(localHeader.length + cdEntry.length + eocd.length);
    excelBuffer.set(localHeader, 0);
    excelBuffer.set(cdEntry, localHeader.length);
    excelBuffer.set(eocd, localHeader.length + cdEntry.length);

    const onChange = vi.fn();
    renderWithProvider(<BulkCsvInput data={initialData} onChange={onChange} />);

    const file = new File([excelBuffer], 'data.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('Upload CSV, TXT, or Excel file'), { target: { files: [file] } });

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({
        csvContent: 'URL,Name\nhttps://example.com/excel1,Excel1\nhttps://example.com/excel2,Excel2',
        fileName: 'data.xlsx',
      });
    });
  });

  it('shows an error toast when a corrupt .xlsx binary file is uploaded', async () => {
    const onChange = vi.fn();
    renderWithToasts(<BulkCsvInput data={initialData} onChange={onChange} />);

    const corruptBinary = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00]);
    const file = new File([corruptBinary], 'corrupt.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('Upload CSV, TXT, or Excel file'), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Could not read corrupt.xlsx. Choose the file again.');
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows an error toast when a blank spreadsheet file is uploaded', async () => {
    const onChange = vi.fn();
    renderWithToasts(<BulkCsvInput data={initialData} onChange={onChange} />);

    const emptyBuffer = new TextEncoder().encode('   ');
    const file = new File([emptyBuffer], 'blank.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('Upload CSV, TXT, or Excel file'), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Could not read blank.xlsx. Choose the file again.');
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows a clear too-large toast when an .xlsx exceeds the parser cell or output budget', async () => {
    vi.mocked(bulkCsv.parseExcelToCsv).mockRejectedValueOnce(
      new bulkCsv.CsvParseError('The spreadsheet is too large.'),
    );

    const onChange = vi.fn();
    renderWithToasts(<BulkCsvInput data={initialData} onChange={onChange} />);

    const file = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'oversized.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(screen.getByLabelText('Upload CSV, TXT, or Excel file'), { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'oversized.xlsx is too large to import. Split it into a smaller file and try again.',
      );
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the last file picked when an earlier .xlsx finishes after a later .csv (#1587)', async () => {
    let finishExcel!: (csv: string) => void;
    vi.mocked(bulkCsv.parseExcelToCsv).mockClear();
    vi.mocked(bulkCsv.parseExcelToCsv).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finishExcel = resolve;
      })
    );

    const onChange = vi.fn();
    renderWithToasts(<BulkCsvInput data={initialData} onChange={onChange} />);
    const input = screen.getByLabelText('Upload CSV, TXT, or Excel file');

    const xlsx = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'first.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(input, { target: { files: [xlsx] } });
    await waitFor(() => {
      expect(bulkCsv.parseExcelToCsv).toHaveBeenCalledTimes(1);
    });

    const csvContent = 'URL,Name\nhttps://example.com/csv,Csv';
    fireEvent.change(input, { target: { files: [new File([csvContent], 'second.csv', { type: 'text/csv' })] } });
    expect(await screen.findByText('Loaded second.csv.')).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({ csvContent, fileName: 'second.csv' });

    // The slower .xlsx load finishes last; its result must be dropped.
    await act(async () => {
      finishExcel('URL,Name\nhttps://example.com/xlsx,Xlsx');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onChange).toHaveBeenLastCalledWith({ csvContent, fileName: 'second.csv' });
    expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({ fileName: 'first.xlsx' }));
    expect(document.body).not.toHaveTextContent('first.xlsx');
  });

  it('loads a single picked CSV and shows its success toast', async () => {
    const onChange = vi.fn();
    renderWithToasts(<BulkCsvInput data={initialData} onChange={onChange} />);

    const csvContent = 'URL,Name\nhttps://example.com/solo,Solo';
    fireEvent.change(screen.getByLabelText('Upload CSV, TXT, or Excel file'), {
      target: { files: [new File([csvContent], 'solo.csv', { type: 'text/csv' })] },
    });

    expect(await screen.findByText('Loaded solo.csv.')).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith({ csvContent, fileName: 'solo.csv' });
  });

  describe('Contact Card (vCard) Multi-Column Mode', () => {
    const contactCsv = [
      'First Name,Last Name,Phone,Email,Company,Role,BadgeID',
      'Jane,Doe,+1-555-1234,jane.doe@example.com,Acme Corp,Engineer,ID001',
      ',,+1-555-9999,missing-name@example.com,,,ID002', // missing identity
      'Alice,Smith,555-0100,bad-email,Acme,Designer,ID003', // invalid email
      ',,,,,,ID004', // empty
    ].join('\n');

    beforeEach(() => {
      vi.mocked(downloadManager.triggerFileDownload).mockClear();
    });

    it('shows Contact Card option in the Content Type selector and switches mode', () => {
      const onChange = vi.fn();
      renderWithProvider(<BulkCsvInput data={{ ...initialData, csvContent: contactCsv }} onChange={onChange} />);

      const contentTypeSelect = screen.getByLabelText('Content Type');
      const contactOption = within(contentTypeSelect).getByRole('option', { name: 'Contact Card' });
      expect(contactOption).toBeInTheDocument();
      expect(contactOption).toHaveValue('vcard');

      fireEvent.change(contentTypeSelect, { target: { value: 'vcard' } });
      expect(onChange).toHaveBeenCalledWith({ contentType: 'vcard' });
    });

    it('renders contact mapping controls and automatically matches detected columns', () => {
      const data: BulkCsvData = {
        ...initialData,
        csvContent: contactCsv,
        contentType: 'vcard',
      };
      renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

      expect(screen.getByText('Contact Field Mapping')).toBeInTheDocument();

      const firstNameSelect = screen.getByLabelText('First Name');
      const lastNameSelect = screen.getByLabelText('Last Name');
      const phoneSelect = screen.getByLabelText('Phone');
      const emailSelect = screen.getByLabelText('Email');
      const orgSelect = screen.getByLabelText('Organization');
      const titleSelect = screen.getByLabelText('Job Title');
      const fileSelect = screen.getByLabelText('File Name Column');

      expect(firstNameSelect).toHaveValue('First Name');
      expect(lastNameSelect).toHaveValue('Last Name');
      expect(phoneSelect).toHaveValue('Phone');
      expect(emailSelect).toHaveValue('Email');
      expect(orgSelect).toHaveValue('Company');
      expect(titleSelect).toHaveValue('Role');
      expect(fileSelect).toHaveValue('BadgeID');

      expect(screen.getByTestId('bulk-contact-firstname-auto-matched-badge')).toBeInTheDocument();
      expect(screen.getByTestId('bulk-contact-lastname-auto-matched-badge')).toBeInTheDocument();
      expect(screen.getByTestId('bulk-contact-phone-auto-matched-badge')).toBeInTheDocument();
      expect(screen.getByTestId('bulk-contact-email-auto-matched-badge')).toBeInTheDocument();
      expect(screen.getByTestId('bulk-contact-organization-auto-matched-badge')).toBeInTheDocument();
      expect(screen.getByTestId('filename-auto-matched-badge')).toHaveTextContent('Auto-matched');

      expect(firstNameSelect).toHaveAttribute('data-testid', 'bulk-contact-firstname');
      expect(firstNameSelect).not.toHaveAttribute('aria-describedby');
      expect(within(firstNameSelect).getByRole('option', { name: '(None)' })).toHaveValue('');

      expect(fileSelect).toHaveAttribute('aria-describedby', 'bulk-filename-column-desc');
      expect(fileSelect).not.toHaveAttribute('data-testid');
      expect(document.getElementById('bulk-filename-column-desc')).toHaveTextContent('Auto-matched column choice');
      expect(screen.getByText('File Name')).toHaveClass('text-fg-soft');

      expect(screen.getByTestId('bulk-contact-firstname-sample-preview')).toHaveTextContent('Jane');
      expect(screen.getByTestId('bulk-filename-sample-preview')).toHaveTextContent('ID001');
    });

    it('allows changing contact column mapping and updates mapping', () => {
      const onChange = vi.fn();
      const data: BulkCsvData = {
        ...initialData,
        csvContent: contactCsv,
        contentType: 'vcard',
      };
      renderWithProvider(<BulkCsvInput data={data} onChange={onChange} />);

      fireEvent.change(screen.getByLabelText('Organization'), { target: { value: 'Role' } });
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          contactMapping: expect.objectContaining({ organization: 'Role' }),
        })
      );
    });

    it('renders Mapped badges, Optional labels, blank cell previews, and manual filename status in contact mode', () => {
      const blankFirstRowContactCsv = [
        'First Name,Last Name,CustomDept,AltSlug,BadgeID',
        ',Doe,Engineering,,ID001',
        'Alice,Smith,Design,alice-slug,ID002',
      ].join('\n');
      const data: BulkCsvData = {
        ...initialData,
        csvContent: blankFirstRowContactCsv,
        contentType: 'vcard',
        filenameColumn: 'AltSlug',
        contactMapping: {
          firstName: 'First Name',
          lastName: 'Last Name',
          phone: '',
          email: '',
          organization: 'CustomDept',
          title: '',
        },
      };
      renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

      // Manually mapped contact column displays Mapped badge and sample preview
      expect(screen.getByTestId('bulk-contact-organization-mapped-badge')).toHaveTextContent('Mapped');
      expect(screen.getByTestId('bulk-contact-organization-sample-preview')).toHaveTextContent('Engineering');

      // Unmapped contact columns show Optional and hide sample previews (8 of 11 fields unmapped)
      expect(screen.getAllByText('Optional')).toHaveLength(8);
      expect(screen.queryByTestId('bulk-contact-phone-sample-preview')).not.toBeInTheDocument();
      expect(screen.queryByTestId('bulk-contact-email-sample-preview')).not.toBeInTheDocument();
      expect(screen.queryByTestId('bulk-contact-title-sample-preview')).not.toBeInTheDocument();
      expect(screen.queryByTestId('bulk-contact-website-sample-preview')).not.toBeInTheDocument();

      // Blank first-row cells in mapped contact and filename cards display (empty)
      expect(screen.getByTestId('bulk-contact-firstname-sample-preview')).toHaveTextContent('(empty)');
      expect(screen.getByTestId('bulk-filename-sample-preview')).toHaveTextContent('(empty)');

      // Manually mapped filename column in contact mode shows Mapped badge and sr-only status
      expect(screen.getByTestId('filename-mapped-badge')).toHaveTextContent('Mapped');
      expect(document.getElementById('bulk-filename-column-desc')).toHaveTextContent('Manually mapped column choice');
    });

    it('flags rows without valid contact information in the preflight summary', () => {
      const data: BulkCsvData = {
        ...initialData,
        csvContent: contactCsv,
        contentType: 'vcard',
      };
      renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

      expect(screen.getByTestId('count-total')).toHaveTextContent('4');
      expect(screen.getByTestId('count-valid')).toHaveTextContent('1');
      expect(screen.getByTestId('count-empty')).toHaveTextContent('1');
      expect(screen.getByTestId('count-unsafe')).toHaveTextContent('2');

      // Expand details to see specific reasons
      fireEvent.click(screen.getByTestId('preflight-expand-toggle'));
      const detailsList = screen.getByTestId('preflight-details-list');
      expect(detailsList).toHaveTextContent('Missing required contact identity');
      expect(detailsList).toHaveTextContent('Invalid email address format');
    });

    it('generates a batch ZIP containing synthesized RFC vCards for valid rows', async () => {
      const svgSpy = vi.spyOn(qrExport, 'generateQRSvg');
      const data: BulkCsvData = {
        ...initialData,
        csvContent: contactCsv,
        contentType: 'vcard',
        exportFormat: 'svg',
      };
      renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

      const generateBtn = screen.getByRole('button', { name: /Generate Batch for 1 Valid Row/i });
      fireEvent.click(generateBtn);

      await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());
      expect(zipEntryNames(downloadedZip())).toEqual(['ID001.svg']);

      const encoded = encodedValues(svgSpy);
      expect(encoded).toHaveLength(1);
      expect(encoded[0]).toContain('BEGIN:VCARD');
      expect(encoded[0]).toContain('VERSION:3.0');
      expect(encoded[0]).toContain('FN:Jane Doe');
      expect(encoded[0]).toContain('TEL:+1-555-1234');
      expect(encoded[0]).toContain('EMAIL:jane.doe@example.com');
      expect(encoded[0]).toContain('ORG:Acme Corp');
      expect(encoded[0]).toContain('TITLE:Engineer');
      expect(encoded[0]).toContain('END:VCARD');

      svgSpy.mockRestore();
    });

    it('exports error log with specific validation failures for skipped contact rows', async () => {
      const data: BulkCsvData = {
        ...initialData,
        fileName: 'badge-attendees.csv',
        csvContent: contactCsv,
        contentType: 'vcard',
      };
      renderWithProvider(<BulkCsvInput data={data} onChange={vi.fn()} />);

      const exportLogBtn = screen.getByTestId('export-error-log-button');
      fireEvent.click(exportLogBtn);

      expect(downloadManager.triggerFileDownload).toHaveBeenCalledTimes(1);
      const [bytes, filename] = vi.mocked(downloadManager.triggerFileDownload).mock.calls[0];
      expect(filename).toBe('badge-attendees-error-log.csv');
      const text = new TextDecoder().decode(bytes);
      expect(text).toContain('Row Number,Category,Reason,Payload');
      expect(text).toContain('Missing required contact identity');
      expect(text).toContain('Invalid email address format');
    });

    it('lets users pick Links, Plain text, or Contact Card before upload and downloads the matching starter CSV template', () => {
      const StatefulBulkCsv = () => {
        const [state, setState] = React.useState<BulkCsvData>(initialData);
        return (
          <BulkCsvInput
            data={state}
            onChange={(updates) => setState((prev) => ({ ...prev, ...updates }))}
          />
        );
      };
      renderWithProvider(<StatefulBulkCsv />);

      const contentTypeSelect = screen.getByLabelText('Content Type');
      expect(contentTypeSelect).toHaveValue('link');

      fireEvent.click(screen.getByRole('button', { name: /Download Sample Template/i }));
      expect(downloadManager.triggerFileDownload).toHaveBeenLastCalledWith(
        new TextEncoder().encode(SAMPLE_CSV_TEMPLATE),
        'qrcraftly-sample-template.csv',
        'text/csv'
      );

      fireEvent.change(contentTypeSelect, { target: { value: 'text' } });
      expect(contentTypeSelect).toHaveValue('text');
      fireEvent.click(screen.getByRole('button', { name: /Download Sample Template/i }));
      expect(downloadManager.triggerFileDownload).toHaveBeenLastCalledWith(
        new TextEncoder().encode(SAMPLE_TEXT_CSV_TEMPLATE),
        'qrcraftly-text-template.csv',
        'text/csv'
      );

      fireEvent.change(contentTypeSelect, { target: { value: 'vcard' } });
      expect(contentTypeSelect).toHaveValue('vcard');
      fireEvent.click(screen.getByRole('button', { name: /Download Sample Template/i }));
      expect(downloadManager.triggerFileDownload).toHaveBeenLastCalledWith(
        new TextEncoder().encode(SAMPLE_VCARD_CSV_TEMPLATE),
        'qrcraftly-vcard-template.csv',
        'text/csv'
      );
    });

    it('downloads the active content type starter template from the post-upload mapping header', () => {
      const StatefulBulkCsv = () => {
        const [state, setState] = React.useState<BulkCsvData>({
          ...initialData,
          csvContent: 'col_a,col_b\nhello,item-1',
          contentType: 'text',
        });
        return (
          <BulkCsvInput
            data={state}
            onChange={(updates) => setState((prev) => ({ ...prev, ...updates }))}
          />
        );
      };
      renderWithProvider(<StatefulBulkCsv />);

      fireEvent.click(screen.getByRole('button', { name: /Download Sample Template/i }));
      expect(downloadManager.triggerFileDownload).toHaveBeenLastCalledWith(
        new TextEncoder().encode(SAMPLE_TEXT_CSV_TEMPLATE),
        'qrcraftly-text-template.csv',
        'text/csv'
      );

      fireEvent.change(screen.getByLabelText('Content Type'), { target: { value: 'vcard' } });
      fireEvent.click(screen.getByRole('button', { name: /Download Sample Template/i }));
      expect(downloadManager.triggerFileDownload).toHaveBeenLastCalledWith(
        new TextEncoder().encode(SAMPLE_VCARD_CSV_TEMPLATE),
        'qrcraftly-vcard-template.csv',
        'text/csv'
      );
    });

    it('keeps Postal Address collapsed for basic rosters and auto-expands when any postal column matches', async () => {
      const svgSpy = vi.spyOn(qrExport, 'generateQRSvg');

      const basicRender = renderWithProvider(
        <BulkCsvInput
          data={{ ...initialData, csvContent: contactCsv, contentType: 'vcard' }}
          onChange={vi.fn()}
        />
      );
      const collapsedPostalButton = screen.getByRole('button', { name: 'Postal Address' });
      expect(collapsedPostalButton).toHaveAttribute('aria-expanded', 'false');
      basicRender.unmount();

      const { container } = renderWithProvider(
        <BulkCsvInput
          data={{
            ...initialData,
            csvContent: SAMPLE_VCARD_CSV_TEMPLATE,
            contentType: 'vcard',
            exportFormat: 'svg',
          }}
          onChange={vi.fn()}
        />
      );

      const expandedPostalButton = screen.getByRole('button', { name: 'Postal Address' });
      expect(expandedPostalButton).toHaveAttribute('aria-expanded', 'true');

      expect(screen.getByLabelText('Website')).toHaveValue('website');
      expect(screen.getByLabelText('Street')).toHaveValue('street');
      expect(screen.getByLabelText('City')).toHaveValue('city');
      expect(screen.getByLabelText('Postal Code')).toHaveValue('postal_code');
      expect(screen.getByLabelText('Country')).toHaveValue('country');
      expect(screen.getByLabelText('File Name Column')).toHaveValue('filename');

      expect(await axe(container)).toHaveNoViolations();

      fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
      await waitFor(() => expect(downloadManager.triggerFileDownload).toHaveBeenCalled());

      const encoded = encodedValues(svgSpy);
      expect(encoded[0]).toContain('URL:https://example.com/jane');
      expect(encoded[0]).toContain('ADR:;;100 Market St\\, Suite 400;San Francisco;;94105;United States');

      svgSpy.mockRestore();
    });
  });

  describe('Keyboard focus restoration and scrollable row lists', () => {
    it('moves focus to Change File after uploading a CSV and back to Choose File when cleared', async () => {
      function StatefulBulkCsv() {
        const [data, setData] = React.useState<BulkCsvData>(initialData);
        return (
          <>
            <BulkCsvInput data={data} onChange={(updates) => setData((prev) => ({ ...prev, ...updates }))} />
            <button type="button" onClick={() => setData((prev) => ({ ...prev, csvContent: '', fileName: '' }))}>
              Clear CSV
            </button>
          </>
        );
      }

      renderWithProvider(<StatefulBulkCsv />);
      const chooseButton = screen.getByRole('button', { name: 'Choose File' });
      chooseButton.focus();

      const fileInput = screen.getByLabelText('Upload CSV, TXT, or Excel file');
      const file = new File(['url,name\nhttps://example.com,home\n'], 'links.csv', { type: 'text/csv' });
      fireEvent.change(fileInput, { target: { files: [file] } });

      const changeButton = await screen.findByRole('button', { name: 'Change File' });
      expect(changeButton).toHaveFocus();

      // When cleared while focus was on Change File (dropped to body on unmount), focus returns to Choose File.
      changeButton.blur();
      fireEvent.click(screen.getByRole('button', { name: 'Clear CSV' }));
      expect(screen.getByRole('button', { name: 'Choose File' })).toHaveFocus();
    });

    it('renders skipped and unusual row lists inside keyboard-focusable ScrollableRegions with no axe violations', async () => {
      const csv = 'url,name\nhttps://example.com/ok,ok\njavascript:alert(1),bad\nhttp://user:pass@example.com,unusual\n';
      const { container } = renderWithProvider(
        <BulkCsvInput
          data={{ ...initialData, csvContent: csv, fileName: 'mixed.csv', exportFormat: 'svg' }}
          onChange={vi.fn()}
        />
      );

      // Unusual addresses region is rendered immediately during preflight.
      const unusualRegion = screen.getByRole('region', { name: 'Unusual addresses' });
      expect(unusualRegion).toHaveAttribute('tabindex', '0');
      expect(within(unusualRegion).getByTestId('bulk-unusual-rows')).toBeInTheDocument();
      unusualRegion.focus();
      expect(unusualRegion).toHaveFocus();

      // Generating batch populates the skipped rows list.
      fireEvent.click(screen.getByRole('button', { name: /Generate Batch/i }));
      const skippedRegion = await screen.findByRole('region', { name: 'Skipped rows' });
      expect(skippedRegion).toHaveAttribute('tabindex', '0');
      expect(within(skippedRegion).getByTestId('bulk-skipped-rows')).toBeInTheDocument();
      skippedRegion.focus();
      expect(skippedRegion).toHaveFocus();

      expect(await axe(container)).toHaveNoViolations();
    });
  });
});
