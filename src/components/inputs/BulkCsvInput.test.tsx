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
import { QRProvider, useQRStore, type QRStore } from '@/context/QRContext';
import { ToastProvider } from '../ui/Toast';
import * as downloadManager from '@/utils/downloadManager';
import * as qrExport from '@/packages/qr-export';
import * as bulkCsv from '@/packages/bulk-csv';
import { MAX_BULK_CSV_ROWS, getBulkCsvTemplate } from '@/packages/bulk-csv';

vi.mock('@/packages/bulk-csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/bulk-csv')>();
  return {
    ...actual,
    categorizeCsvRows: vi.fn(actual.categorizeCsvRows),
  };
});

vi.spyOn(downloadManager, 'triggerFileDownload').mockImplementation(() => {});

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

const initialData: BulkCsvData = {
  csvContent: '',
  payloadColumn: '',
  filenameColumn: '',
  exportFormat: 'png',
};

describe('BulkCsvInput Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(downloadManager, 'triggerFileDownload').mockImplementation(() => {});
  });

  it('renders empty-state drop zone, switches pre-upload content type, and downloads matching starter templates', () => {
    const onChange = vi.fn();
    const { rerender } = renderWithProvider(<BulkCsvInput data={initialData} onChange={onChange} />);

    expect(screen.getByText('Upload CSV, TXT, or Excel File')).toBeInTheDocument();
    expect(screen.getByText('Choose File')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download Sample Template' }));
    expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
      expect.anything(),
      'qrcraftly-sample-template.csv',
      'text/csv'
    );
    expect(new TextDecoder().decode(vi.mocked(downloadManager.triggerFileDownload).mock.calls[0][0])).toBe(
      getBulkCsvTemplate('link').csv
    );

    fireEvent.change(screen.getByLabelText('Content Type'), { target: { value: 'vcard' } });
    expect(onChange).toHaveBeenCalledWith({ contentType: 'vcard' });

    rerender(
      <QRProvider>
        <BulkCsvInput data={{ ...initialData, contentType: 'vcard' }} onChange={onChange} />
      </QRProvider>
    );
    vi.mocked(downloadManager.triggerFileDownload).mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Download Sample Template' }));
    expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
      expect.anything(),
      'qrcraftly-vcard-template.csv',
      'text/csv'
    );
  });

  it('loads the batch generator lazily through LazyBulkCsvInput', async () => {
    renderWithProvider(<LazyBulkCsvInput data={initialData} onChange={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Choose File' })).toBeInTheDocument();
  });

  it('parses uploaded CSV, auto-matches columns, shows badges/previews, and swaps columns', () => {
    const csvContent = 'promo_link,member_id\nhttps://example.com/1,MEM001\nhttps://example.com/2,MEM002';
    const onChange = vi.fn();
    renderWithProvider(
      <BulkCsvInput
        data={{ ...initialData, csvContent, fileName: 'promo.csv', payloadColumn: 'promo_link', filenameColumn: 'member_id' }}
        onChange={onChange}
      />
    );

    expect(screen.getByText('promo.csv')).toBeInTheDocument();
    expect(screen.getByText('2 rows found • 2 columns detected')).toBeInTheDocument();

    const payloadSelect = screen.getByLabelText('Content Column');
    const filenameSelect = screen.getByLabelText('File Name Column');
    expect(payloadSelect).toHaveValue('promo_link');
    expect(filenameSelect).toHaveValue('member_id');
    expect(payloadSelect).toHaveAttribute('aria-describedby', 'bulk-payload-column-desc');
    expect(filenameSelect).toHaveAttribute('aria-describedby', 'bulk-filename-column-desc');
    expect(document.getElementById('bulk-payload-column-desc')).toHaveTextContent('Auto-matched column choice');
    expect(screen.getByTestId('payload-auto-matched-badge')).toHaveTextContent('Auto-matched');
    expect(screen.getByTestId('filename-auto-matched-badge')).toHaveTextContent('Auto-matched');
    expect(screen.getByTestId('bulk-payload-sample-preview')).toHaveTextContent('https://example.com/1');
    expect(screen.getByTestId('bulk-filename-sample-preview')).toHaveTextContent('MEM001');

    const swapBtn = screen.getByRole('button', { name: 'Swap Columns' });
    expect(swapBtn).toHaveAttribute('title', 'Swap Content and File Name columns');
    fireEvent.click(swapBtn);
    expect(onChange).toHaveBeenCalledWith({ payloadColumn: 'member_id', filenameColumn: 'promo_link' });
  });

  it('shows Mapped badges, (empty) blank previews, semicolon delimiter, and cell-fallback auto-detection', () => {
    const csvContent = 'FieldA;FieldB;FieldC\n;https://example.com/target;\nID_101;https://example.com/target2;';
    const onChange = vi.fn();
    const { rerender } = renderWithProvider(
      <BulkCsvInput data={{ ...initialData, csvContent }} onChange={onChange} />
    );

    expect(screen.getByText(/semicolon-separated/)).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ payloadColumn: 'FieldB', filenameColumn: 'FieldA' }));
    expect(screen.getByTestId('bulk-filename-sample-preview')).toHaveTextContent('(empty)');

    rerender(
      <QRProvider>
        <BulkCsvInput
          data={{ ...initialData, csvContent, payloadColumn: 'FieldA', filenameColumn: 'FieldC' }}
          onChange={onChange}
        />
      </QRProvider>
    );
    expect(screen.getByTestId('payload-mapped-badge')).toHaveTextContent('Mapped');
    expect(screen.getByTestId('filename-mapped-badge')).toHaveTextContent('Mapped');
    expect(within(screen.getByLabelText('Content Column')).queryByRole('option', { name: '(None)' })).not.toBeInTheDocument();
  });

  it('shows PNG width selector only for PNG format and updates format/resolution on change', () => {
    const onChange = vi.fn();
    const csvContent = 'URL,Name\nhttps://example.com/1,A';
    const { rerender } = renderWithProvider(
      <BulkCsvInput data={{ ...initialData, csvContent, exportFormat: 'png' }} onChange={onChange} />
    );

    const resSelect = screen.getByLabelText('PNG Width');
    expect(resSelect).toHaveValue('1000');
    fireEvent.change(resSelect, { target: { value: '2000' } });
    expect(onChange).toHaveBeenCalledWith({ exportResolution: 2000 });

    fireEvent.change(screen.getByLabelText('Image Format'), { target: { value: 'pdf' } });
    expect(onChange).toHaveBeenCalledWith({ exportFormat: 'pdf' });

    rerender(
      <QRProvider>
        <BulkCsvInput data={{ ...initialData, csvContent, exportFormat: 'pdf' }} onChange={onChange} />
      </QRProvider>
    );
    expect(screen.queryByLabelText('PNG Width')).not.toBeInTheDocument();
  });

  it('renders status alerts for unusual addresses, large batches, truncation, and parse errors', () => {
    const unusualCsv = 'URL,Name\nhttps://example.com/1,A\nhttps://paypa1.com/login,B\nhttps://192.168.0.1/,C';
    const { rerender } = renderWithProvider(
      <BulkCsvInput data={{ ...initialData, csvContent: unusualCsv }} onChange={vi.fn()} />
    );
    expect(screen.getByText(/2 addresses look unusual/)).toBeInTheDocument();
    expect(screen.getByTestId('bulk-unusual-rows')).toHaveTextContent(/Row 2: .*imitates paypal/);

    const largeCsv = `URL,Name\n${Array.from({ length: MAX_BULK_CSV_ROWS + 5 }, (_, i) => `https://example.com/${i},N${i}`).join('\n')}`;
    rerender(
      <QRProvider>
        <BulkCsvInput data={{ ...initialData, csvContent: largeCsv }} onChange={vi.fn()} />
      </QRProvider>
    );
    expect(screen.getByText(/Row limit reached/)).toBeInTheDocument();
    expect(screen.getByText(/Large batch processing time/)).toBeInTheDocument();

    rerender(
      <QRProvider>
        <BulkCsvInput data={{ ...initialData, csvContent: 'URL\n"unclosed' }} onChange={vi.fn()} />
      </QRProvider>
    );
    expect(screen.getByText(/Could not read this CSV/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'No Valid Rows to Generate' })).toBeDisabled();
  });

  it('renders Contact Card mapping with collapsible Postal Address accordion and downloads post-upload template', () => {
    const basicRoster = 'First Name,Last Name,Email,Badge\nAlice,Smith,alice@example.com,A1';
    const onChange = vi.fn();
    const { rerender } = renderWithProvider(
      <BulkCsvInput
        data={{ ...initialData, csvContent: basicRoster, contentType: 'vcard' }}
        onChange={onChange}
      />
    );

    expect(screen.getByText('Contact Field Mapping')).toBeInTheDocument();
    expect(screen.getByLabelText('First Name')).toHaveValue('First Name');
    expect(screen.getByRole('button', { name: 'Postal Address' })).toHaveAttribute('aria-expanded', 'false');

    fireEvent.change(screen.getByLabelText('First Name'), { target: { value: 'Last Name' } });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contactMapping: expect.objectContaining({ firstName: 'Last Name' }) })
    );

    const postalRoster = 'First Name,Street,City\nAlice,123 Main St,Metropolis';
    rerender(
      <QRProvider>
        <BulkCsvInput
          data={{ ...initialData, csvContent: postalRoster, contentType: 'vcard' }}
          onChange={onChange}
        />
      </QRProvider>
    );
    expect(screen.getByRole('button', { name: 'Postal Address' })).toHaveAttribute('aria-expanded', 'true');

    vi.mocked(downloadManager.triggerFileDownload).mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Download Sample Template' }));
    expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
      expect.anything(),
      'qrcraftly-vcard-template.csv',
      'text/csv'
    );
  });

  it('wires file upload, batch generation, progress modal cancellation, and skipped-row error log export', async () => {
    vi.spyOn(qrExport, 'generateQRSvg').mockResolvedValue('<svg />');
    const csvContent = 'URL,Name\nhttps://example.com/1,Ok\njavascript:alert(1),Bad';
    renderWithToasts(
      <BulkCsvInput
        data={{ ...initialData, csvContent, fileName: 'links.csv', payloadColumn: 'URL', filenameColumn: 'Name', exportFormat: 'svg' }}
        onChange={vi.fn()}
      />
    );

    expect(screen.getByTestId('preflight-summary-card')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch for 1 Valid Rows' }));

    await waitFor(() => {
      expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        'links-qrcodes.zip',
        'application/zip'
      );
    });

    expect(screen.getByTestId('bulk-skipped-rows')).toHaveTextContent('Row 2:');
    vi.mocked(downloadManager.triggerFileDownload).mockClear();
    fireEvent.click(screen.getAllByTestId('export-error-log-button')[0]);
    expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
      expect.anything(),
      'links-error-log.csv',
      'text/csv'
    );
  });

  it('re-checks rows only when design text changes, not on colour or size changes (#1481)', () => {
    const store: { current: QRStore | null } = { current: null };
    const Capture = () => {
      store.current = useQRStore();
      return null;
    };
    renderWithProvider(
      <>
        <Capture />
        <BulkCsvInput
          data={{ csvContent: 'url,name\nhttps://example.com,one\n', payloadColumn: 'url', filenameColumn: 'name', exportFormat: 'png' }}
          onChange={vi.fn()}
        />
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

  it('restores keyboard focus between Choose File and Change File and passes axe accessibility checks', async () => {
    vi.spyOn(qrExport, 'generateQRSvg').mockResolvedValue('<svg />');
    const Harness = () => {
      const [data, setData] = React.useState<BulkCsvData>(initialData);
      return (
        <>
          <BulkCsvInput data={data} onChange={(updates) => setData((prev) => ({ ...prev, ...updates }))} />
          <button type="button" onClick={() => setData(initialData)}>
            Clear CSV
          </button>
        </>
      );
    };

    const { container } = renderWithToasts(<Harness />);
    expect(await axe(container)).toHaveNoViolations();

    const fileInput = screen.getByLabelText('Upload CSV, TXT, or Excel file');
    fileInput.focus();
    const csv = 'URL,Name\nhttps://example.com/1,Ok\nhttps://paypa1.com/login,Lookalike\njavascript:alert(1),Bad';
    fireEvent.change(fileInput, { target: { files: [new File([csv], 'a11y.csv', { type: 'text/csv' })] } });

    const changeBtn = await screen.findByRole('button', { name: 'Change File' });
    await waitFor(() => expect(changeBtn).toHaveFocus());

    expect(screen.getByRole('region', { name: 'Unusual addresses' })).toHaveAttribute('tabindex', '0');
    expect(await axe(container)).toHaveNoViolations();

    fileInput.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Clear CSV' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose File' })).toHaveFocus());
  });

  it('accepts dropped CSV files on the empty dropzone, toggles data-dragover, and stops propagation', async () => {
    const onChange = vi.fn();
    renderWithToasts(<BulkCsvInput data={initialData} onChange={onChange} />);

    const dropzone = screen.getByText('Upload CSV, TXT, or Excel File').parentElement;
    expect(dropzone).not.toBeNull();
    const csv = 'URL,Name\nhttps://example.com/1,Dropped';
    const file = new File([csv], 'dropped.csv', { type: 'text/csv' });

    const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(dragOverEvent, 'dataTransfer', { value: { dropEffect: '', types: ['Files'], files: [file] } });
    const windowDragOverSpy = vi.fn();
    window.addEventListener('dragover', windowDragOverSpy);
    try {
      fireEvent(dropzone!, dragOverEvent);
      expect(dragOverEvent.defaultPrevented).toBe(true);
      expect(windowDragOverSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('dragover', windowDragOverSpy);
    }
    expect(dropzone).toHaveAttribute('data-dragover', 'true');

    fireEvent.dragLeave(dropzone!, { relatedTarget: document.body });
    expect(dropzone).not.toHaveAttribute('data-dragover');

    const dragOverAgain = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(dragOverAgain, 'dataTransfer', { value: { dropEffect: '', types: ['Files'], files: [file] } });
    fireEvent(dropzone!, dragOverAgain);
    expect(dropzone).toHaveAttribute('data-dragover', 'true');

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { types: ['Files'], files: [file] } });
    const windowDropSpy = vi.fn();
    window.addEventListener('drop', windowDropSpy);
    try {
      fireEvent(dropzone!, dropEvent);
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(windowDropSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('drop', windowDropSpy);
    }

    expect(dropzone).not.toHaveAttribute('data-dragover');
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ csvContent: csv, fileName: 'dropped.csv' });
    });
    expect(await screen.findByText('Loaded dropped.csv.')).toBeInTheDocument();
  });

  it('accepts replacement drops on the loaded card and stops propagation', async () => {
    const onChange = vi.fn();
    const initialCsv = 'URL,Name\nhttps://example.com/1,Initial';
    renderWithToasts(
      <BulkCsvInput
        data={{ ...initialData, csvContent: initialCsv, fileName: 'initial.csv', payloadColumn: 'URL', filenameColumn: 'Name' }}
        onChange={onChange}
      />
    );

    const loadedCard = screen.getByRole('button', { name: 'Change File' }).parentElement?.parentElement;
    expect(loadedCard).not.toBeNull();
    const replacementCsv = 'URL,Name\nhttps://example.com/2,Replaced';
    const replacementFile = new File([replacementCsv], 'replacement.csv', { type: 'text/csv' });

    const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(dragOverEvent, 'dataTransfer', {
      value: { dropEffect: '', types: ['Files'], files: [replacementFile] },
    });
    fireEvent(loadedCard!, dragOverEvent);
    expect(dragOverEvent.defaultPrevented).toBe(true);
    expect(loadedCard).toHaveAttribute('data-dragover', 'true');

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { types: ['Files'], files: [replacementFile] } });
    const windowDropSpy = vi.fn();
    window.addEventListener('drop', windowDropSpy);
    try {
      fireEvent(loadedCard!, dropEvent);
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(windowDropSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('drop', windowDropSpy);
    }

    expect(loadedCard).not.toHaveAttribute('data-dragover');
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ csvContent: replacementCsv, fileName: 'replacement.csv' });
    });
  });

  it('ignores drops while batch generation is active while still stopping propagation', async () => {
    let resolveSvg!: (svg: string) => void;
    vi.spyOn(qrExport, 'generateQRSvg').mockImplementation(
      () => new Promise<string>((resolve) => { resolveSvg = resolve; })
    );
    const onChange = vi.fn();
    const initialCsv = 'URL,Name\nhttps://example.com/1,Active';
    renderWithToasts(
      <BulkCsvInput
        data={{
          ...initialData,
          csvContent: initialCsv,
          fileName: 'active.csv',
          payloadColumn: 'URL',
          filenameColumn: 'Name',
          exportFormat: 'svg',
        }}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Generate Batch' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    onChange.mockClear();

    const loadedCard = screen.getByRole('button', { name: 'Change File', hidden: true }).parentElement?.parentElement;
    expect(loadedCard).not.toBeNull();
    const ignoredFile = new File(['URL,Name\nhttps://example.com/2,Ignored'], 'ignored.csv', { type: 'text/csv' });

    const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(dragOverEvent, 'dataTransfer', {
      value: { dropEffect: '', types: ['Files'], files: [ignoredFile] },
    });
    const windowDragOverSpy = vi.fn();
    window.addEventListener('dragover', windowDragOverSpy);
    try {
      fireEvent(loadedCard!, dragOverEvent);
      expect(dragOverEvent.defaultPrevented).toBe(true);
      expect(windowDragOverSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('dragover', windowDragOverSpy);
    }
    expect(loadedCard).not.toHaveAttribute('data-dragover');

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { types: ['Files'], files: [ignoredFile] } });
    const windowDropSpy = vi.fn();
    window.addEventListener('drop', windowDropSpy);
    try {
      fireEvent(loadedCard!, dropEvent);
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(windowDropSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('drop', windowDropSpy);
    }

    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      resolveSvg('<svg />');
    });
    await waitFor(() => {
      expect(downloadManager.triggerFileDownload).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        'active-qrcodes.zip',
        'application/zip'
      );
    });
  });
});
