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

import {
  CONTACT_SPREADSHEET_FIELDS, CsvParseError, decodeCsvBytes, MAX_BULK_CSV_CHARS,
  MAX_BULK_CSV_ROWS, parseCsv, readMappedContactFields,
  type ContactSpreadsheetMapping, type CsvTable,
} from '@/packages/qr-payload/bulkCsv';
import { contactFileStem, prepareContactFile, type ContactFileFormat, type PreparedContactFile } from '@/packages/qr-payload/vcard';
import { parseExcelToCsv } from './lib/excel';

export { CONTACT_SPREADSHEET_FIELDS, type ContactSpreadsheetMapping, type CsvTable };
export const CONTACT_SPREADSHEET_MAX_ROWS = MAX_BULK_CSV_ROWS;
const CONTACT_SPREADSHEET_MAX_COLUMNS = 256;

type ReviewedContact = {
  number: number;
  values: ReturnType<typeof readMappedContactFields>;
  file: PreparedContactFile;
};

type ContactReview = {
  valid: ReviewedContact[];
  invalid: { number: number; problems: string[] }[];
};

/** Creates the CSV template from the same field list used for matching. */
export function contactCsvTemplate(): string {
  return CONTACT_SPREADSHEET_FIELDS.map(({ header }) => header).join(',') + '\r\n';
}

/** Determines whether a supported spreadsheet can be read within the import limits. */
export function checkContactSpreadsheet(name: string, size: number): void {
  if (!/\.(xlsx|csv)$/i.test(name)) {
    throw new CsvParseError('Save your spreadsheet as an Excel Workbook (.xlsx) or CSV UTF-8 (.csv), then choose it again.');
  }
  if (size > MAX_BULK_CSV_CHARS) {
    throw new CsvParseError('This file exceeds 2 MiB. Split it into smaller files and try again.');
  }
}

/** Reads a CSV or single-sheet Excel workbook into a bounded table of contact data. */
export async function loadContactSpreadsheet(bytes: Uint8Array, name: string): Promise<CsvTable> {
  checkContactSpreadsheet(name, bytes.byteLength);
  const excel = /\.xlsx$/i.test(name);
  const content = excel ? await parseExcelToCsv(bytes, true) : decodeCsvBytes(bytes);
  const table = parseCsv(content, {
    keepSourceHeaders: true, maxColumns: CONTACT_SPREADSHEET_MAX_COLUMNS, ...(excel && { delimiter: ',' }),
  });
  if (table.truncated) {
    throw new CsvParseError('This file has more than 500 data rows. Split it into smaller files and try again.');
  }
  if (!table.headers.length) {
    throw new CsvParseError('Add column headers and at least one contact, then choose the file again.');
  }
  if (!table.rows.length) {
    throw new CsvParseError('The spreadsheet has headers but no contacts. Add a contact below the headers.');
  }
  return table;
}

const headerKey = (header: string) => header.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Suggests only unambiguous header matches, with no guesses based on cell values. */
export function analyzeContactColumns(table: CsvTable) {
  const sourceHeaders = (table.sourceHeaders ?? table.headers).map(headerKey);
  const matches = CONTACT_SPREADSHEET_FIELDS.map(({ key, header, aliases }) => {
    const variants = new Set([header, ...aliases].map(headerKey));
    const candidates = table.headers.filter((_, index) => variants.has(sourceHeaders[index]));
    return { key, candidates };
  });
  const mapping: ContactSpreadsheetMapping = {};
  const ambiguous = new Set<keyof ContactSpreadsheetMapping>();
  for (const { key, candidates } of matches) {
    const [column] = candidates;
    if (candidates.length === 1 && matches.every((other) => other.key === key || !other.candidates.includes(column))) {
      mapping[key] = column;
    } else if (candidates.length) ambiguous.add(key);
  }
  return { mapping, ambiguous };
}

/** Returns the rows used by both the preview and downloads, in original order. */
export function reviewContactRows(table: CsvTable, mapping: ContactSpreadsheetMapping, format: ContactFileFormat = '3.0'): ContactReview {
  const valid: ReviewedContact[] = [];
  const invalid: ContactReview['invalid'] = [];
  for (const [index, row] of table.rows.entries()) {
    const number = table.rowNumbers[index];
    const values = readMappedContactFields(row, mapping);
    const file = prepareContactFile(values, format);
    if (file.ok) valid.push({ number, values, file });
    else invalid.push({
      number,
      problems: file.problems.map(({ field, message }) => {
        const label = CONTACT_SPREADSHEET_FIELDS.find(({ key }) => key === field)?.label;
        return label ? label + ': ' + message : message;
      }),
    });
  }
  return { valid, invalid };
}

/** Creates one safe and distinct archive entry per reviewed contact. */
export async function createContactFilesZip(rows: readonly ReviewedContact[]): Promise<Uint8Array<ArrayBuffer>> {
  const { createZip } = await import('@/packages/core/zip');
  const used = new Set<string>();
  const entries = rows.map(({ file }) => {
    const stem = contactFileStem(file.name);
    let name = stem + file.extension;
    let suffix = 2;
    while (used.has(name.normalize('NFC').toLowerCase())) {
      name = stem + '-' + suffix + file.extension;
      suffix += 1;
    }
    used.add(name.normalize('NFC').toLowerCase());
    return { name, data: file.content };
  });
  return createZip(entries);
}
