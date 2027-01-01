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

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { WasmInstance, WasmModuleError } from '@/packages/wasm-runtime';
import { CsvParseError, MAX_BULK_CSV_CHARS, parseExcelToCsv } from '../index';
import { CONTACT_SPREADSHEET_FIELDS, contactCsvTemplate, loadContactSpreadsheet, reviewContactRows, analyzeContactColumns } from '../contactFiles';

function createZip(files: { name: string; content: string; deflate?: boolean }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const cdHeaders: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = new TextEncoder().encode(file.name);
    const rawBytes = new TextEncoder().encode(file.content);
    const contentBytes = file.deflate ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;
    const method = file.deflate ? 8 : 0;

    const localHeader = new Uint8Array(30 + nameBytes.length + contentBytes.length);
    const view = new DataView(localHeader.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0, true);
    view.setUint16(8, method, true);
    view.setUint32(10, 0, true);
    view.setUint32(14, 0, true);
    view.setUint32(18, contentBytes.length, true);
    view.setUint32(22, rawBytes.length, true);
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);
    localHeader.set(contentBytes, 30 + nameBytes.length);

    parts.push(localHeader);

    const cdEntry = new Uint8Array(46 + nameBytes.length);
    const cdView = new DataView(cdEntry.buffer);
    cdView.setUint32(0, 0x02014b50, true);
    cdView.setUint16(4, 20, true);
    cdView.setUint16(6, 20, true);
    cdView.setUint16(8, 0, true);
    cdView.setUint16(10, method, true);
    cdView.setUint32(12, 0, true);
    cdView.setUint32(16, 0, true);
    cdView.setUint32(20, contentBytes.length, true);
    cdView.setUint32(24, rawBytes.length, true);
    cdView.setUint16(28, nameBytes.length, true);
    cdView.setUint16(30, 0, true);
    cdView.setUint16(32, 0, true);
    cdView.setUint16(34, 0, true);
    cdView.setUint16(36, 0, true);
    cdView.setUint32(38, 0, true);
    cdView.setUint32(42, offset, true);
    cdEntry.set(nameBytes, 46);

    cdHeaders.push(cdEntry);
    offset += localHeader.length;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const cd of cdHeaders) {
    parts.push(cd);
    cdSize += cd.length;
  }

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, files.length, true);
  eocdView.setUint16(10, files.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, cdStart, true);
  eocdView.setUint16(20, 0, true);

  parts.push(eocd);

  const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of parts) {
    result.set(part, pos);
    pos += part.length;
  }
  return result;
}

function createStoredZip(files: { name: string; content: string }[]): Uint8Array {
  return createZip(files);
}

describe('Excel WebAssembly Parser', () => {
  it('returns empty string for plain text/CSV input passed to excel parser', async () => {
    const text = 'URL,Name\nhttps://example.com,Test';
    const result = await parseExcelToCsv(new TextEncoder().encode(text));
    expect(result).toBe('');
  });

  it('parses valid .xlsx workbook zip', async () => {
    const zip = createStoredZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content:
          '<worksheet><sheetData><row><c t="inlineStr"><is><t>URL</t></is></c><c t="inlineStr"><is><t>Name</t></is></c></row><row><c t="inlineStr"><is><t>https://example.com/excel1</t></is></c><c t="inlineStr"><is><t>Excel1</t></is></c></row></sheetData></worksheet>',
      },
    ]);
    const result = await parseExcelToCsv(zip);
    expect(result).toBe('URL,Name\nhttps://example.com/excel1,Excel1');
  });

  it('parses multi-sheet workbooks by extracting the first sheet', async () => {
    const zip = createStoredZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content:
          '<worksheet><sheetData><row><c t="inlineStr"><is><t>Sheet1_Col</t></is></c></row></sheetData></worksheet>',
      },
      {
        name: 'xl/worksheets/sheet2.xml',
        content:
          '<worksheet><sheetData><row><c t="inlineStr"><is><t>Sheet2_Col</t></is></c></row></sheetData></worksheet>',
      },
    ]);
    const result = await parseExcelToCsv(zip);
    expect(result).toBe('Sheet1_Col');
  });

  it('handles empty workbooks / empty sheet XML', async () => {
    const zip = createStoredZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content: '<worksheet><sheetData/></worksheet>',
      },
    ]);
    const result = await parseExcelToCsv(zip);
    expect(result).toBe('');
  });

  it('parses HTML table .xls format', async () => {
    const html = '<table><tr><td>Website</td><td>Label</td></tr><tr><td>https://example.com</td><td>Sample</td></tr></table>';
    const result = await parseExcelToCsv(new TextEncoder().encode(html));
    expect(result).toBe('Website,Label\nhttps://example.com,Sample');
  });

  it('returns empty string for legacy binary .xls OLE2 header bytes', async () => {
    const ole2Bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const result = await parseExcelToCsv(ole2Bytes);
    expect(result).toBe('');
  });

  it('returns empty string for corrupt zip file without sheet XML', async () => {
    const corruptZip = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a, 0x00,
      0x00, 0x00, 0x72, 0x65, 0x61, 0x64, 0x6d, 0x65, 0x2e, 0x74, 0x78, 0x74,
    ]);
    const result = await parseExcelToCsv(corruptZip);
    expect(result).toBe('');
  });

  it('returns empty string for empty input', async () => {
    const result = await parseExcelToCsv(new Uint8Array(0));
    expect(result).toBe('');
  });

  it('parses a DEFLATE-compressed .xlsx written by a reference encoder (same CSV as the Rust test)', async () => {
    // Fixture written by Python's zipfile with ZIP_DEFLATED, not by a spreadsheet app.
    // crates/excel-parse/tests/deflated_workbook.rs checks the same expected CSV.
    const fixture = new Uint8Array(
      readFileSync(new URL('../../../../crates/excel-parse/tests/fixtures/deflated-workbook.xlsx', import.meta.url)),
    );
    const result = await parseExcelToCsv(fixture);
    expect(result).toBe(
      [
        'Name,URL,,Score',
        '"Smith, Jane",https://example.com/?a=1&b=2,,42',
        '"Say ""hi""",https://example.com/inline,,7.5',
        'Tom & Jerry,,,0',
      ].join('\n'),
    );
  });

  it('rejects a small deflated sparse XLSX with 1500 rows at column XFD with CsvParseError', async () => {
    const rowXmlParts: string[] = [];
    for (let r = 1; r <= 1500; r++) {
      rowXmlParts.push(`<row r="${r}"><c r="XFD${r}"><v>1</v></c></row>`);
    }
    const sheetXml = `<worksheet><sheetData>${rowXmlParts.join('')}</sheetData></worksheet>`;
    const zip = createZip([{ name: 'xl/worksheets/sheet1.xml', content: sheetXml, deflate: true }]);
    await expect(parseExcelToCsv(zip)).rejects.toThrow(CsvParseError);
  });

  it('rejects a high single-row number (r=1048576) with CsvParseError without expanding empty rows', async () => {
    const zip = createStoredZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content: '<worksheet><sheetData><row r="1048576"><c r="A1048576"><v>1</v></c></row></sheetData></worksheet>',
      },
    ]);
    await expect(parseExcelToCsv(zip)).rejects.toThrow(CsvParseError);
  });

  it('parses a sheet at MAX_TOTAL_CELLS (500,000) and rejects one just over (500,001)', async () => {
    // Column NTP is 0-based index 9,999 (width 10,000): 50 rows = 500,000 cells, ~500 KB CSV (< 2 MiB).
    const rowXmlParts: string[] = [];
    for (let r = 1; r <= 50; r++) {
      rowXmlParts.push(`<row r="${r}"><c r="NTP${r}"><v>1</v></c></row>`);
    }
    const atLimitZip = createZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content: `<worksheet><sheetData>${rowXmlParts.join('')}</sheetData></worksheet>`,
        deflate: true,
      },
    ]);
    const csv = await parseExcelToCsv(atLimitZip);
    expect(csv.split(/\r?\n/)).toHaveLength(50);

    const justOverZip = createZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content: `<worksheet><sheetData>${rowXmlParts.join('')}<row r="51"><c r="A51"><v>1</v></c></row></sheetData></worksheet>`,
        deflate: true,
      },
    ]);
    await expect(parseExcelToCsv(justOverZip)).rejects.toThrow(CsvParseError);
  });

  it('rejects a sheet just over MAX_CSV_OUTPUT_BYTES (2 MiB + 1 byte) with CsvParseError', async () => {
    const bigCell = 'a'.repeat(MAX_BULK_CSV_CHARS + 1);
    const zip = createZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content: `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${bigCell}</t></is></c></row></sheetData></worksheet>`,
        deflate: true,
      },
    ]);
    await expect(parseExcelToCsv(zip)).rejects.toThrow(CsvParseError);
  });

  it('handles malformed cell tags in XLSX, HTML, and SpreadsheetML safely without trapping', async () => {
    const malformedXlsx = createStoredZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content:
          '<worksheet><sheetData><row r="1"><c</c></row><row r="2"><c r="A2"><v>42</v></c></row></sheetData></worksheet>',
      },
    ]);
    await expect(parseExcelToCsv(malformedXlsx)).resolves.toBe('\n42');

    const malformedHtml = '<table><tr><td</td></tr><tr><td>Recovered</td></tr></table>';
    await expect(parseExcelToCsv(new TextEncoder().encode(malformedHtml))).resolves.toBe('Recovered');

    const malformedSpreadsheetMl =
      '<Workbook><Worksheet><Row><Cell</Cell></Row><Row><Cell><Data>Recovered</Data></Cell></Row></Worksheet></Workbook>';
    await expect(parseExcelToCsv(new TextEncoder().encode(malformedSpreadsheetMl))).resolves.toBe('Recovered');
  });

  it('parses HTML and SpreadsheetML containing non-ASCII case-folding characters safely', async () => {
    const html = '<table><tr><TD>İSTANBUL</TD><TD>300K</TD></tr></table>';
    await expect(parseExcelToCsv(new TextEncoder().encode(html))).resolves.toBe('İSTANBUL,300K');

    const spreadsheetMl =
      '<Workbook><Worksheet><Row><Cell><Data>İzmir</Data></Cell><Cell><Data>Kelvin</Data></Cell></Row></Worksheet></Workbook>';
    await expect(parseExcelToCsv(new TextEncoder().encode(spreadsheetMl))).resolves.toBe('İzmir,Kelvin');
  });

  it('resets the cached WASM instance after a trap so a subsequent valid import succeeds', async () => {
    const validHtml = new TextEncoder().encode('<table><tr><td>Healthy</td></tr></table>');
    const seenInstances = new Set<WasmInstance>();
    const originalWithBytes = WasmInstance.prototype.withBytes;
    let shouldTrap = true;

    const withBytesSpy = vi
      .spyOn(WasmInstance.prototype, 'withBytes')
      .mockImplementation(function (this: WasmInstance, bytes, fn) {
        seenInstances.add(this);
        if (shouldTrap) {
          shouldTrap = false;
          throw new WasmModuleError('trap', 'excel_parse_to_csv trapped.');
        }
        return originalWithBytes.call(this, bytes, fn);
      });

    try {
      await expect(parseExcelToCsv(validHtml)).rejects.toThrow(WasmModuleError);
      await expect(parseExcelToCsv(validHtml)).resolves.toBe('Healthy');
      expect(seenInstances.size).toBe(2);
    } finally {
      withBytesSpy.mockRestore();
    }
  });

  it('keeps the cached WASM instance after an expected CsvParseError budget rejection', async () => {
    const oversized = createStoredZip([
      {
        name: 'xl/worksheets/sheet1.xml',
        content: '<worksheet><sheetData><row r="1048576"><c r="A1048576"><v>1</v></c></row></sheetData></worksheet>',
      },
    ]);
    const validHtml = new TextEncoder().encode('<table><tr><td>StillHealthy</td></tr></table>');
    const seenInstances = new Set<WasmInstance>();
    const originalWithBytes = WasmInstance.prototype.withBytes;

    const withBytesSpy = vi
      .spyOn(WasmInstance.prototype, 'withBytes')
      .mockImplementation(function (this: WasmInstance, bytes, fn) {
        seenInstances.add(this);
        return originalWithBytes.call(this, bytes, fn);
      });

    try {
      await expect(parseExcelToCsv(oversized)).rejects.toThrow(CsvParseError);
      await expect(parseExcelToCsv(validHtml)).resolves.toBe('StillHealthy');
      expect(seenInstances.size).toBe(1);
    } finally {
      withBytesSpy.mockRestore();
    }
  });
});


describe('Excel contact-file import', () => {
  it('keeps the downloadable deflated template in sync with the contact schema', async () => {
    const workbook = new Uint8Array(readFileSync(new URL('../../../../public/templates/contact-import.xlsx', import.meta.url)));
    const headers = CONTACT_SPREADSHEET_FIELDS.map(({ header }) => header).join(',');
    expect(await parseExcelToCsv(workbook, true)).toBe(headers);
    expect(contactCsvTemplate()).toBe(headers + '\r\n');
  });

  it('reads stored text values from a compressed Excel worksheet', async () => {
    const workbook = createZip([
      { name: 'xl/workbook.xml', content: '<workbook/>', deflate: true },
      { name: 'xl/worksheets/sheet7.xml', content: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>first_name</t></is></c><c r="B1" t="inlineStr"><is><t>phone</t></is></c><c r="C1" t="inlineStr"><is><t>postal_code</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Zoë</t></is></c><c r="B2" t="inlineStr"><is><t>+0123</t></is></c><c r="C2" t="inlineStr"><is><t>00123</t></is></c></row></sheetData></worksheet>', deflate: true },
    ]);
    const table = await loadContactSpreadsheet(workbook, 'sample.xlsx');
    const review = reviewContactRows(table, analyzeContactColumns(table).mapping);
    expect(review.valid[0]?.file.content).toContain('FN:Zoë\r\nTEL;TYPE=CELL:+0123\r\nADR:;;;;;00123;');
  });

  it('rejects a workbook with multiple sheets or a bogus file without altering bulk QR import', async () => {
    const sheet = '<worksheet><sheetData><row><c><v>1</v></c></row></sheetData></worksheet>';
    const workbook = createZip([
      { name: 'xl/workbook.xml', content: '<workbook/>', deflate: true },
      { name: 'xl/worksheets/sheet1.xml', content: sheet, deflate: true },
      { name: 'xl/worksheets/sheet2.xml', content: sheet, deflate: true },
    ]);
    await expect(parseExcelToCsv(workbook, true)).rejects.toThrow('Use one worksheet');
    await expect(parseExcelToCsv(workbook)).resolves.toBe('1');
    await expect(loadContactSpreadsheet(new Uint8Array([1, 2, 3]), 'bogus.xlsx')).rejects.toThrow('Could not read this workbook');
  });

  it('rejects aliased local offsets and overlapping compressed spans in both permissive and strict modes', async () => {
    const buildCdEntry = (name: string, method: number, compLen: number, uncompLen: number, localOffset: number): Uint8Array => {
      const nameBytes = new TextEncoder().encode(name);
      const cdEntry = new Uint8Array(46 + nameBytes.length);
      const cdView = new DataView(cdEntry.buffer);
      cdView.setUint32(0, 0x02014b50, true);
      cdView.setUint16(4, 20, true);
      cdView.setUint16(6, 20, true);
      cdView.setUint16(10, method, true);
      cdView.setUint32(20, compLen, true);
      cdView.setUint32(24, uncompLen, true);
      cdView.setUint16(28, nameBytes.length, true);
      cdView.setUint32(42, localOffset, true);
      cdEntry.set(nameBytes, 46);
      return cdEntry;
    };

    const buildLocalEntry = (name: string, method: number, payload: Uint8Array): Uint8Array => {
      const nameBytes = new TextEncoder().encode(name);
      const local = new Uint8Array(30 + nameBytes.length + payload.length);
      const view = new DataView(local.buffer);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(8, method, true);
      view.setUint32(18, payload.length, true);
      view.setUint32(22, payload.length, true);
      view.setUint16(26, nameBytes.length, true);
      local.set(nameBytes, 30);
      local.set(payload, 30 + nameBytes.length);
      return local;
    };

    const concat = (parts: Uint8Array[]): Uint8Array => {
      const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
      let pos = 0;
      for (const p of parts) {
        out.set(p, pos);
        pos += p.length;
      }
      return out;
    };

    const buildEocd = (count: number, cdSize: number, cdStart: number): Uint8Array => {
      const eocd = new Uint8Array(22);
      const view = new DataView(eocd.buffer);
      view.setUint32(0, 0x06054b50, true);
      view.setUint16(8, count, true);
      view.setUint16(10, count, true);
      view.setUint32(12, cdSize, true);
      view.setUint32(16, cdStart, true);
      return eocd;
    };

    const wbPayload = new TextEncoder().encode('<workbook/>');
    const sheetPayload = new TextEncoder().encode('<worksheet><sheetData><row><c><v>1</v></c></row></sheetData></worksheet>');

    // 1. Duplicate local_offset pointing two CD entries at the same local header
    const wbLocal = buildLocalEntry('xl/workbook.xml', 0, wbPayload);
    const sheet1Local = buildLocalEntry('xl/worksheets/sheet1.xml', 0, sheetPayload);
    const aliasedCdStart = wbLocal.length + sheet1Local.length;
    const aliasedCds = [
      buildCdEntry('xl/workbook.xml', 0, wbPayload.length, wbPayload.length, 0),
      buildCdEntry('xl/worksheets/sheet1.xml', 0, sheetPayload.length, sheetPayload.length, wbLocal.length),
      buildCdEntry('xl/worksheets/sheet2.xml', 0, sheetPayload.length, sheetPayload.length, wbLocal.length),
    ];
    const aliasedCdSize = aliasedCds.reduce((sum, c) => sum + c.length, 0);
    const aliasedZip = concat([wbLocal, sheet1Local, ...aliasedCds, buildEocd(aliasedCds.length, aliasedCdSize, aliasedCdStart)]);

    await expect(parseExcelToCsv(aliasedZip, true)).rejects.toThrow(CsvParseError);
    await expect(parseExcelToCsv(aliasedZip, false)).rejects.toThrow(WasmModuleError);

    // 2. Overlapping compressed byte spans across distinct local_offsets
    const sheet2Local = buildLocalEntry('xl/worksheets/sheet2.xml', 0, sheetPayload);
    const overlapCdStart = wbLocal.length + sheet1Local.length + sheet2Local.length;
    const sheet1DataStart = wbLocal.length + 30 + 'xl/worksheets/sheet1.xml'.length;
    const overlappingLen = overlapCdStart - sheet1DataStart;
    const overlapCds = [
      buildCdEntry('xl/workbook.xml', 0, wbPayload.length, wbPayload.length, 0),
      buildCdEntry('xl/worksheets/sheet1.xml', 0, overlappingLen, overlappingLen, wbLocal.length),
      buildCdEntry('xl/worksheets/sheet2.xml', 0, sheetPayload.length, sheetPayload.length, wbLocal.length + sheet1Local.length),
    ];
    const overlapCdSize = overlapCds.reduce((sum, c) => sum + c.length, 0);
    const overlapZip = concat([wbLocal, sheet1Local, sheet2Local, ...overlapCds, buildEocd(overlapCds.length, overlapCdSize, overlapCdStart)]);

    await expect(parseExcelToCsv(overlapZip, true)).rejects.toThrow(CsvParseError);
    await expect(parseExcelToCsv(overlapZip, false)).rejects.toThrow(WasmModuleError);
  });

  it('aborts fail-closed on oversized and repeated failing DEFLATE streams while preserving corrupt-entry fallback', async () => {
    const buildRawZip = (entries: { name: string; method: number; payload: Uint8Array }[]): Uint8Array => {
      const parts: Uint8Array[] = [];
      const cdHeaders: Uint8Array[] = [];
      let offset = 0;

      for (const entry of entries) {
        const nameBytes = new TextEncoder().encode(entry.name);
        const local = new Uint8Array(30 + nameBytes.length + entry.payload.length);
        const view = new DataView(local.buffer);
        view.setUint32(0, 0x04034b50, true);
        view.setUint16(4, 20, true);
        view.setUint16(8, entry.method, true);
        view.setUint32(18, entry.payload.length, true);
        view.setUint32(22, entry.payload.length, true);
        view.setUint16(26, nameBytes.length, true);
        local.set(nameBytes, 30);
        local.set(entry.payload, 30 + nameBytes.length);
        parts.push(local);

        const cd = new Uint8Array(46 + nameBytes.length);
        const cdView = new DataView(cd.buffer);
        cdView.setUint32(0, 0x02014b50, true);
        cdView.setUint16(4, 20, true);
        cdView.setUint16(6, 20, true);
        cdView.setUint16(10, entry.method, true);
        cdView.setUint32(20, entry.payload.length, true);
        cdView.setUint32(24, entry.payload.length, true);
        cdView.setUint16(28, nameBytes.length, true);
        cdView.setUint32(42, offset, true);
        cd.set(nameBytes, 46);
        cdHeaders.push(cd);
        offset += local.length;
      }

      const cdStart = offset;
      let cdSize = 0;
      for (const cd of cdHeaders) {
        parts.push(cd);
        cdSize += cd.length;
      }
      const eocd = new Uint8Array(22);
      const eocdView = new DataView(eocd.buffer);
      eocdView.setUint32(0, 0x06054b50, true);
      eocdView.setUint16(8, entries.length, true);
      eocdView.setUint16(10, entries.length, true);
      eocdView.setUint32(12, cdSize, true);
      eocdView.setUint32(16, cdStart, true);
      parts.push(eocd);

      const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
      let pos = 0;
      for (const p of parts) {
        out.set(p, pos);
        pos += p.length;
      }
      return out;
    };

    const wbBytes = new TextEncoder().encode('<workbook/>');
    const validSheet = new TextEncoder().encode('<worksheet><sheetData><row><c><v>7</v></c></row></sheetData></worksheet>');

    // 1. Single >64 MiB DEFLATE bomb aborts in both permissive and strict modes
    const bombDeflate = new Uint8Array(deflateRawSync(new Uint8Array(65 * 1024 * 1024).fill(0x61)));
    const bombZip = buildRawZip([
      { name: 'xl/workbook.xml', method: 0, payload: wbBytes },
      { name: 'xl/worksheets/sheet1.xml', method: 8, payload: bombDeflate },
      { name: 'xl/worksheets/sheet2.xml', method: 0, payload: validSheet },
    ]);
    await expect(parseExcelToCsv(bombZip, false)).rejects.toThrow(CsvParseError);
    await expect(parseExcelToCsv(bombZip, true)).rejects.toThrow(CsvParseError);

    // 2. Repeated failing DEFLATE streams (~16 MiB each x 5 = ~80 MiB > 64 MiB) deduct budget and abort
    const raw16MibDeflate = new Uint8Array(deflateRawSync(new Uint8Array(16 * 1024 * 1024).fill(0x61)));
    const truncated16Mib = raw16MibDeflate.slice(0, raw16MibDeflate.length - 2);
    const repeatedFailZip = buildRawZip([
      { name: 'xl/workbook.xml', method: 0, payload: wbBytes },
      { name: 'xl/worksheets/sheet1.xml', method: 8, payload: truncated16Mib },
      { name: 'xl/worksheets/sheet2.xml', method: 8, payload: truncated16Mib },
      { name: 'xl/worksheets/sheet3.xml', method: 8, payload: truncated16Mib },
      { name: 'xl/worksheets/sheet4.xml', method: 8, payload: truncated16Mib },
      { name: 'xl/worksheets/sheet5.xml', method: 8, payload: truncated16Mib },
      { name: 'xl/worksheets/sheet6.xml', method: 0, payload: validSheet },
    ]);
    await expect(parseExcelToCsv(repeatedFailZip, false)).rejects.toThrow(CsvParseError);
    await expect(parseExcelToCsv(repeatedFailZip, true)).rejects.toThrow(CsvParseError);

    // 3. Corrupt DEFLATE entry with remaining budget skips cleanly to the valid fallback sheet
    const fallbackZip = buildRawZip([
      { name: 'xl/worksheets/sheet1.xml', method: 8, payload: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
      { name: 'xl/worksheets/sheet2.xml', method: 0, payload: validSheet },
    ]);
    await expect(parseExcelToCsv(fallbackZip)).resolves.toBe('7');
  });
});
