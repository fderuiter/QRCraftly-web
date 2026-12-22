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

import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { triggerFileDownload } from '@/utils/downloadManager';
import * as contacts from '@/packages/bulk-csv/contactFiles';
import Page from './+Page';

vi.mock('@/utils/downloadManager', () => ({ triggerFileDownload: vi.fn() }));

const download = vi.mocked(triggerFileDownload);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const select = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}

function pick(csv: string, read = async () => new TextEncoder().encode(csv).buffer, name = 'contacts.csv') {
  const file = Object.assign(new File([csv], name), { arrayBuffer: read });
  fireEvent.change(screen.getByLabelText('Contact spreadsheet'), { target: { files: [file] } });
}

describe('Spreadsheet contact review', () => {
  beforeEach(() => {
    download.mockReset();
    render(<main><Page /></main>);
  });

  it('previews pages of valid rows and downloads the full list in the selected version', async () => {
    pick('first_name,phone\nAda,001\n,002\nBea,003\nCal,004\nDee,005\nEve,006\nFinn,007');
    expect(await screen.findByText('6 valid · 1 excluded')).toBeVisible();
    fireEvent.click(screen.getByText('See excluded rows and how to fix them'));
    expect(screen.getByText('Data row 2.')).toBeVisible();
    fireEvent.click(button('Next contacts'));
    expect(screen.getByRole('heading', { name: 'Finn' })).toBeVisible();
    expect(button('Next contacts')).toBeDisabled();
    fireEvent.click(button('Previous contacts'));
    expect(button('Previous contacts')).toBeDisabled();
    select('Contact file format', '4.0');
    fireEvent.click(button(/Download 6 valid contacts/));
    const [bytes, name, mime] = download.mock.calls[0];
    expect(name).toBe('contacts.vcf');
    expect(mime).toBe('text/vcard;charset=utf-8');
    const content = new TextDecoder().decode(bytes);
    expect(content.match(/VERSION:4.0/g)).toHaveLength(6);
    expect(content).toContain('FN:Finn');
    expect(content).not.toContain('002');
    expect(screen.getByText('Contact file download started.')).toBeVisible();
    select('First Name', '');
    expect(button(/Download 0 valid contacts/)).toBeDisabled();
    expect(screen.queryByText('Contact file download started.')).toBeNull();
  });

  it('requires ambiguous mappings to be resolved and keeps MECard ZIP-only', async () => {
    pick('first_name,phone,phone,\nAda,111,222,unused');
    expect(await screen.findByText(/1 field has multiple matching columns/)).toBeVisible();
    const jumpLink = screen.getByRole('link', { name: 'Phone' });
    expect(jumpLink).toHaveAttribute('href', '#contact-column-phone');

    const phoneSelect = screen.getByLabelText('Phone');
    expect(phoneSelect).toHaveAttribute('aria-invalid', 'true');
    const describedBy = phoneSelect.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveAttribute('role', 'alert');
    expect(screen.getByText(/Multiple columns match this field/)).toBeVisible();

    // Review counts remain visible while conflicts are pending, but downloads stay disabled.
    expect(screen.getByText('1 valid · 0 excluded')).toBeVisible();
    expect(button(/Download 1 valid contact/)).toBeDisabled();
    expect(button(/Download individual contact files/)).toBeDisabled();
    expect(screen.getByText('Resolve 1 column conflict above before downloading.')).toBeVisible();

    select('Phone', 'phone_2');
    expect(phoneSelect).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByText('Sample: 222')).toBeVisible();
    expect(button(/Download 1 valid contact/)).toBeEnabled();

    select('Contact file format', 'mecard');
    expect(screen.queryByRole('button', { name: /valid contact .*vcf/ })).toBeNull();
    fireEvent.click(button(/Download MECard text files/));
    expect(await screen.findByText('Contact file download started.')).toBeVisible();
    const [bytes, name, mime] = download.mock.calls[0];
    expect([name, mime]).toEqual(['contacts.zip', 'application/zip']);
    expect(new TextDecoder().decode(bytes)).toContain('Ada.txtMECARD:N:,Ada;TEL:222;;');
  });

  it('resolves ambiguous fields via Skip this field sentinel and passes axe checks', async () => {
    pick('First Name,first_name,phone,mobile_phone\nAda,Adele,111,222\n,,555,');
    expect(await screen.findByText(/2 fields have multiple matching columns/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'First Name' })).toHaveAttribute('href', '#contact-column-firstName');
    expect(screen.getByRole('link', { name: 'Phone' })).toHaveAttribute('href', '#contact-column-phone');
    expect(screen.getByText('0 valid · 2 excluded')).toBeVisible();
    expect(screen.getByText('Resolve 2 column conflicts above before downloading.')).toBeVisible();

    const phoneSelect = screen.getByLabelText('Phone');
    const skipOption = Array.from(phoneSelect.querySelectorAll('option')).find(o => o.textContent === 'Skip this field');
    expect(skipOption?.value).toBe('__skip__');

    expect(await axe(document.body)).toHaveNoViolations();

    select('First Name', 'First Name');
    select('Phone', '__skip__');
    expect(screen.queryByText(/multiple matching columns/)).toBeNull();
    expect(screen.getByLabelText('Phone')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByText('1 valid · 1 excluded')).toBeVisible();
    expect(button(/Download 1 valid contact/)).toBeEnabled();
  });

  it('exports excluded rows to an RFC 4180 CSV error log', async () => {
    pick('first_name,email\nAda,ada@example.com\n,not-an-email\n', undefined, 'team-contacts.csv');
    expect(await screen.findByText('1 valid · 1 excluded')).toBeVisible();
    fireEvent.click(button('Export Error Log (CSV)'));
    expect(download).toHaveBeenCalledTimes(1);
    const [bytes, name, mime] = download.mock.calls[0];
    expect(name).toBe('team-contacts-error-log.csv');
    expect(mime).toBe('text/csv;charset=utf-8');
    const csvText = new TextDecoder().decode(bytes);
    expect(csvText).toContain('Row Number,Category,Reason,Payload\r\n');
    expect(csvText).toContain('2,excluded,');
  });

  it('accepts tab-delimited .txt contact files and links to /bulk-csv-qr-code', async () => {
    const bulkLink = screen.getByRole('link', { name: 'Open Bulk QR Code Generator' });
    expect(bulkLink).toHaveAttribute('href', '/bulk-csv-qr-code');

    const input = screen.getByLabelText('Contact spreadsheet');
    expect(input.getAttribute('accept')).toContain('.txt');

    pick('first_name\tphone\nAda\t+15550001\n', undefined, 'team-contacts.txt');
    expect(await screen.findByText('Loaded team-contacts.txt.')).toBeVisible();
    expect(screen.getByText('1 valid · 0 excluded')).toBeVisible();
  });

  it('retires pending ZIP work when the format changes', async () => {
    const pending = deferred<Uint8Array<ArrayBuffer>>();
    const archive = vi.spyOn(contacts, 'createContactFilesZip').mockReturnValueOnce(pending.promise);
    try {
      pick('first_name\nAda');
      await screen.findByText('1 valid · 0 excluded');
      fireEvent.click(button(/Download individual/));
      expect(screen.getByText('Preparing download…')).toBeVisible();
      select('Contact file format', '2.1');
      await act(async () => { pending.resolve(new Uint8Array()); });
      expect(download).not.toHaveBeenCalled();
      expect(button(/Download 1 valid contact/)).toBeEnabled();
    } finally {
      archive.mockRestore();
    }
  });

  it('discards stale reads, reports bad input and restores focus on clear', async () => {
    const pending = deferred<ArrayBuffer>();
    pick('first_name\nAda', () => pending.promise);
    expect(screen.getByText('Reading contacts.csv…')).toBeVisible();
    pick('first_name\nAda,extra');
    expect(await screen.findByText(/Data row 1 has more columns/)).toBeVisible();
    await act(async () => { pending.resolve(new TextEncoder().encode('first_name\nAda').buffer); });
    expect(screen.queryByLabelText('Contact file format')).toBeNull();
    pick('', async () => { throw new Error('Read error'); });
    expect(await screen.findByText(/Could not read the file/)).toBeVisible();
    fireEvent.click(button('Clear spreadsheet'));
    expect(button('Choose spreadsheet')).toHaveFocus();
    expect(screen.queryByText(/Could not read the file/)).toBeNull();
  });

  it('downloads the template and lets users retry a failed contact download', async () => {
    fireEvent.click(button('Download CSV template'));
    expect(download.mock.calls[0][1]).toBe('contact-import.csv');
    pick('organization\nLibrary');
    await screen.findByText('1 valid · 0 excluded');
    download.mockImplementationOnce(() => { throw new Error('Download failed'); });
    fireEvent.click(button(/Download 1 valid contact/));
    expect(screen.getByText(/The download could not start/)).toBeVisible();
    fireEvent.click(button(/Download 1 valid contact/));
    expect(screen.getByText('Contact file download started.')).toBeVisible();
  });

  it('formats only the visible preview cards until export downloads all valid contacts', async () => {
    const formatSpy = vi.spyOn(contacts, 'formatReviewedContact');
    try {
      const rows = Array.from({ length: 12 }, (_, i) => `Contact${i + 1},+1555000${String(i + 1).padStart(4, '0')}`);
      pick(['first_name,phone', ...rows].join('\n'));
      expect(await screen.findByText('12 valid · 0 excluded')).toBeVisible();
      expect(formatSpy).toHaveBeenCalledTimes(5);

      formatSpy.mockClear();
      fireEvent.click(button('Next contacts'));
      expect(screen.getByRole('heading', { name: 'Contact6' })).toBeVisible();
      expect(formatSpy).toHaveBeenCalledTimes(5);

      formatSpy.mockClear();
      fireEvent.click(button(/Download 12 valid contacts/));
      expect(formatSpy).toHaveBeenCalledTimes(12);
      const [bytes, name] = download.mock.calls[0];
      expect(name).toBe('contacts.vcf');
      const content = new TextDecoder().decode(bytes);
      expect(content.match(/BEGIN:VCARD/g)).toHaveLength(12);
      expect(content).toContain('FN:Contact12');
    } finally {
      formatSpy.mockRestore();
    }
  });
});
