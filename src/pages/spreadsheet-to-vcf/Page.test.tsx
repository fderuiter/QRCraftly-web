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

function pick(csv: string, read = async () => new TextEncoder().encode(csv).buffer) {
  const file = Object.assign(new File([csv], 'contacts.csv'), { arrayBuffer: read });
  fireEvent.change(screen.getByLabelText('Contact spreadsheet'), { target: { files: [file] } });
}

describe('Spreadsheet contact review', () => {
  beforeEach(() => {
    download.mockReset();
    render(<Page />);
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
    expect(await screen.findByText(/For each field with multiple matches/)).toBeVisible();
    expect(screen.queryByLabelText('Contact file format')).toBeNull();
    select('Phone', 'phone_2');
    expect(screen.getByText('Sample: 222')).toBeVisible();
    select('Contact file format', 'mecard');
    expect(screen.queryByRole('button', { name: /valid contact .*vcf/ })).toBeNull();
    fireEvent.click(button(/Download MECard text files/));
    expect(await screen.findByText('Contact file download started.')).toBeVisible();
    const [bytes, name, mime] = download.mock.calls[0];
    expect([name, mime]).toEqual(['contacts.zip', 'application/zip']);
    expect(new TextDecoder().decode(bytes)).toContain('Ada.txtMECARD:N:,Ada;TEL:222;;');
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
