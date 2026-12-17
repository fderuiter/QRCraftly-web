# `bulk-csv` (`@/packages/bulk-csv`)

In-memory batch processing for the Bulk CSV QR code generator (`/bulk-csv-qr-code`). Parses CSV and Excel spreadsheets (through the `crates/excel-parse` WebAssembly kernel), maps contact columns, generates ZIP archives, and formats error logs with no network access.

## Entry points

- `index.ts`: re-exports the RFC 4180 CSV parser (`parseCsv`, `decodeCsvBytes`, `CsvParseError`, `MAX_BULK_CSV_ROWS`, `MAX_BULK_CSV_CHARS`), preview and contact-mapping helpers from `@/packages/qr-payload/bulkCsv`, and `createZip` from `@/packages/core/zip`; adds `parseExcelToCsv`, `getBulkCsvTemplate`, file name helpers, and `formatErrorLogCsv`.

## Boundary rules

- Import only through `@/packages/bulk-csv` (`index.ts`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- This package is code-split into the Bulk CSV route and depends only on `core`, `qr-payload`, `link-safety`, and `wasm-runtime`. Verified by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
