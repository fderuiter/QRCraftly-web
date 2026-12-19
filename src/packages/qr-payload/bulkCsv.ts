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

export { BulkCsvContract } from './lib/generators/bulkCsv';
export { parseCsv, decodeCsvBytes, CsvParseError, MAX_BULK_CSV_ROWS, MAX_BULK_CSV_CHARS, type CsvRow, type CsvTable, type ParseCsvOptions } from './lib/bulkCsv/csv';
export {
  previewRow,
  pickColumn,
  hasPayload,
  PAYLOAD_COLUMN_WORDS,
  FILENAME_COLUMN_WORDS,
  type BulkCsvPreview,
} from './lib/bulkCsv/preview';
export {
  encodeBulkCell,
  bulkValidationType,
  type BulkContentType,
} from './lib/bulkCsv/cell';
export {
  BULK_CONTACT_FIELDS,
  CONTACT_SPREADSHEET_FIELDS,
  readMappedContactFields,
  type ContactSpreadsheetField,
  type ContactSpreadsheetMapping,
  autoDetectContactMapping,
  isContactContentType,
  synthesizeVCardPayload,
  type BulkContactFieldDescriptor,
  type BulkContactFieldGroup,
} from './lib/bulkCsv/contactMapping';
export type { BulkContactMapping } from './lib/types';
