/*
    QRCraftly
    Copyright (C) 2026 fderuiter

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

import { describe, expect, it } from 'vitest';
import { loadContactSpreadsheet, reviewContactRows, analyzeContactColumns } from '../contactFiles';

const loadCsv = (text: string) => loadContactSpreadsheet(new TextEncoder().encode(text), 'contacts.csv');

describe('spreadsheet contact files', () => {
  it('matches columns, keeps row numbers across blank records, and preserves text', async () => {
    const table = await loadCsv('Given Name;Phone;Postal Code;State;Note\r\nZoë;+0123;00123;IL;"Line 1\nLine 2"\r\n\r\n;555;;;');
    const review = reviewContactRows(table, analyzeContactColumns(table).mapping);
    expect(review.valid.map(({ number }) => number)).toEqual([1]);
    expect(review.invalid.map(({ number }) => number)).toEqual([3]);
    expect(review.valid[0]?.file.content).toContain('TEL;TYPE=CELL:+0123\r\nADR:;;;;IL;00123;\r\nNOTE:Line 1\\nLine 2');
  });

  it('leaves duplicate labels unmapped while allowing selection by position', async () => {
    const table = await loadCsv('First Name,first_name,Email\nAda,Adele,ada@example.com');
    const mapping = analyzeContactColumns(table).mapping;
    expect(mapping.firstName).toBeUndefined();
    expect(reviewContactRows(table, { ...mapping, firstName: table.headers[1] }).valid[0]?.file.name).toBe('Adele');
  });

  it('declines oversized, unsupported, or truncated imports before export', async () => {
    await expect(loadCsv("first_name\nAda,123")).rejects.toThrow("Data row 1");
    await expect(loadCsv(['first_name', ...Array.from({ length: 501 }, () => 'Ada')].join('\n'))).rejects.toThrow('500');
    await expect(loadContactSpreadsheet(new Uint8Array(2 * 1024 * 1024 + 1), 'contacts.csv')).rejects.toThrow('2 MiB');
    await expect(loadContactSpreadsheet(new Uint8Array(), 'contacts.xls')).rejects.toThrow('Save');
    await expect(loadCsv('first_name' + ',duplicate'.repeat(256) + '\nAda')).rejects.toThrow('256 columns');
    await expect(loadCsv(['first_name', ...Array.from({ length: 500 }, () => 'Ada')].join('\n'))).resolves.toHaveProperty('totalRows', 500);
  });
});
