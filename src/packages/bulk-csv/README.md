# `bulk-csv` (`@/packages/bulk-csv`)

In-memory batch processing for the Bulk CSV QR code generator (`/bulk-csv-qr-code`). Parses CSV and Excel spreadsheets (through the `crates/excel-parse` WebAssembly kernel), maps contact columns, generates ZIP archives, and formats error logs with no network access.

## Spreadsheet contact files

The spreadsheet-to-VCF tool uses the `contactFiles.ts` entry point (`@/packages/bulk-csv/contactFiles`). Import a UTF-8 CSV or a single-sheet Excel workbook of up to 500 non-empty data rows, 256 columns, and 2 MiB. The parser also enforces its cell and output budgets. Contact import refuses multi-sheet workbooks and truncated tables before review.

Column suggestions use unambiguous header aliases. Template headers and suggested mappings come from `CONTACT_SPREADSHEET_FIELDS`. The downloadable workbook lives at [contact-import.xlsx](../../../public/templates/contact-import.xlsx) and uses Text formatting on phone, fax, and postal-code columns. Each row needs a first name, last name, or organization.

```csv
first_name,last_name,phone,postal_code
Zoë,Rivera,+1 202-555-0104,02108
```

The review builds each validated card once for the preview and both downloads. Valid cards stay in spreadsheet order. They become one combined vCard file (3.0 by default, 4.0 or legacy 2.1) or distinct sanitized `.vcf` entries in a ZIP. MECard is ZIP-only with one `.txt` per contact. Ambiguous matches need a selection or explicit skip. File data stays in browser memory until download and the Excel WebAssembly module loads on demand.

## Entry points

- `index.ts`: re-exports the RFC 4180 CSV parser (`parseCsv`, `decodeCsvBytes`, `CsvParseError`, `MAX_BULK_CSV_ROWS`, `MAX_BULK_CSV_CHARS`), preview and contact-mapping helpers from `@/packages/qr-payload/bulkCsv`, and `createZip` from `@/packages/core/zip`; adds `parseExcelToCsv`, `getBulkCsvTemplate`, file name helpers, and `formatErrorLogCsv`.

## Boundary rules

- Import only through `@/packages/bulk-csv` (`index.ts`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- This package is code-split into the Bulk CSV route and depends only on `core`, `qr-payload`, `link-safety`, and `wasm-runtime`. Verified by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
