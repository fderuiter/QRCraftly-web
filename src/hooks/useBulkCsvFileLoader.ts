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

import { useCallback, useRef, type ChangeEvent } from 'react';
import {
  parseCsv,
  decodeCsvBytes,
  CsvParseError,
  MAX_BULK_CSV_CHARS,
  MAX_BULK_CSV_ROWS,
  type CsvTable,
} from '@/packages/bulk-csv';
import type { BulkCsvData } from '@/packages/qr-payload/core';

export type CsvParseOutcome = { table: CsvTable; error: null } | { table: null; error: string };

const EMPTY_OUTCOME: CsvParseOutcome = {
  table: { headers: [], rows: [], totalRows: 0, truncated: false, rowNumbers: [], delimiter: ',' },
  error: null,
};

export const CSV_DELIMITER_NAMES: Readonly<Record<string, string>> = { ';': 'semicolon', '\t': 'tab' };

/** Parses in-memory CSV text up to `MAX_BULK_CSV_ROWS`, returning either the table or a user-facing error. */
export function parseBulkCsvContent(csvContent: string): CsvParseOutcome {
  if (!csvContent) return EMPTY_OUTCOME;
  try {
    return { table: parseCsv(csvContent, { maxRows: MAX_BULK_CSV_ROWS }), error: null };
  } catch (err) {
    if (err instanceof CsvParseError) return { table: null, error: err.message };
    throw err;
  }
}

type ToastFn = (toast: {
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
  duration?: number;
}) => void;

export interface UseBulkCsvFileLoaderOptions {
  hasContactMapping: boolean;
  onChange: (updates: Partial<BulkCsvData>) => void;
  addToast: ToastFn;
}

/**
 * Handles Bulk CSV, TXT, and `.xlsx` file uploads with size validation,
 * legacy `.xls` rejection, lazy `.xlsx` decoding, and stale-load race guarding.
 */
export function useBulkCsvFileLoader({
  hasContactMapping,
  onChange,
  addToast,
}: UseBulkCsvFileLoaderOptions) {
  // Each pick takes the next id; a load that finishes after a newer pick is dropped (#1587).
  const loadIdRef = useRef(0);

  const handleFile = useCallback(
    async (file: File) => {
      const loadId = ++loadIdRef.current;
      const isCurrentLoad = () => loadId === loadIdRef.current;

      if (file.size > MAX_BULK_CSV_CHARS) {
        addToast({
          type: 'error',
          message: `${file.name} is too large. The limit is ${MAX_BULK_CSV_CHARS / (1024 * 1024)} MB.`,
          duration: 5000,
        });
        return;
      }

      if (/\.xls$/i.test(file.name) || file.type === 'application/vnd.ms-excel') {
        addToast({
          type: 'error',
          message: 'Legacy .xls files are not supported. Please save your spreadsheet as .xlsx or .csv.',
          duration: 5000,
        });
        return;
      }

      try {
        const isExcel =
          /\.xlsx$/i.test(file.name) ||
          file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

        let content: string;
        if (isExcel) {
          const arrayBuffer = await file.arrayBuffer();
          if (!isCurrentLoad()) return;
          const { parseExcelToCsv } = await import('@/packages/bulk-csv');
          if (!isCurrentLoad()) return;
          content = await parseExcelToCsv(new Uint8Array(arrayBuffer));
          if (!isCurrentLoad()) return;
          if (!content || content.trim() === '') {
            addToast({ type: 'error', message: `Could not read ${file.name}. Choose the file again.`, duration: 5000 });
            return;
          }
        } else {
          const arrayBuffer = await file.arrayBuffer();
          if (!isCurrentLoad()) return;
          content = decodeCsvBytes(new Uint8Array(arrayBuffer));
        }

        onChange(
          hasContactMapping
            ? { csvContent: content, fileName: file.name, contactMapping: undefined }
            : { csvContent: content, fileName: file.name }
        );
        addToast({ type: 'success', message: `Loaded ${file.name}.`, duration: 3000 });
      } catch (err) {
        if (!isCurrentLoad()) return;
        if (err instanceof CsvParseError) {
          addToast({
            type: 'error',
            message: `${file.name} is too large to import. Split it into a smaller file and try again.`,
            duration: 5000,
          });
          return;
        }
        addToast({ type: 'error', message: `Could not read ${file.name}. Choose the file again.`, duration: 5000 });
      }
    },
    [hasContactMapping, onChange, addToast]
  );

  const handleFileUpload = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const input = e.target;
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      await handleFile(file);
    },
    [handleFile]
  );

  return { handleFile, handleFileUpload };
}
