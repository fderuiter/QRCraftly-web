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
  WASM_STATUS,
  WasmModuleError,
  checkStatus,
  compileWasmUrl,
  instantiateWasm,
  type WasmInstance,
  wasmModuleUrl,
} from '@/packages/wasm-runtime';
import { CsvParseError, MAX_BULK_CSV_CHARS } from '@/packages/qr-payload/bulkCsv';

const MULTIPLE_SHEETS = 5;

const EXCEL_PARSE_WASM_URL = new URL('../../../wasm/excel-parse.wasm', import.meta.url);

let loadedInstance: Promise<WasmInstance> | null = null;

function shouldResetInstance(error: unknown): boolean {
  if (error instanceof WebAssembly.RuntimeError) {
    return true;
  }
  return error instanceof WasmModuleError && (error.kind === 'trap' || error.kind === 'memory');
}

/** Loads the parser once. A failed load is forgotten, so the next file can retry. */
function getExcelParserPromise(): Promise<WasmInstance> {
  if (loadedInstance === null) {
    const pending = compileWasmUrl(wasmModuleUrl(EXCEL_PARSE_WASM_URL, 'excel-parse.wasm'))
      .then((mod) => instantiateWasm(mod))
      .catch((error: unknown) => {
        if (loadedInstance === pending) {
          loadedInstance = null;
        }
        throw error;
      });
    loadedInstance = pending;
  }
  return loadedInstance;
}

/**
 * Parses Excel files (.xlsx) using our Rust WebAssembly kernel
 * and returns normalized CSV text.
 * @throws {CsvParseError} when the spreadsheet exceeds the parser's cell or output-size budget.
 */
export async function parseExcelToCsv(fileBytes: Uint8Array, singleSheet = false): Promise<string> {
  const instancePromise = getExcelParserPromise();
  const instance = await instancePromise;

  try {
    return instance.withBytes(fileBytes, (inPtr, inLen) => {
      const lenPtr = instance.alloc(4);
      try {
        const entryPoint = singleSheet ? 'excel_parse_single_sheet' : 'excel_parse_to_csv';
        const parse = instance.fn(entryPoint);
        let status = parse(inPtr, inLen, 0, 0, lenPtr);
        if (singleSheet && status === MULTIPLE_SHEETS) {
          throw new CsvParseError('Use one worksheet. Copy the contact sheet to a new workbook and try again.');
        }
        if (singleSheet && status === WASM_STATUS.BAD_INPUT) {
          throw new CsvParseError('Could not read this workbook. Save it as an Excel Workbook (.xlsx) and try again.');
        }
        if (status === WASM_STATUS.DATA_TOO_LONG) {
          throw new CsvParseError(
            `The spreadsheet is too large (limit ${MAX_BULK_CSV_CHARS} characters or 500,000 cells).`,
          );
        }
        if (status !== WASM_STATUS.OK && status !== WASM_STATUS.BUFFER_TOO_SMALL) {
          checkStatus(status, entryPoint);
        }
        const neededLen = new Uint32Array(instance.memory.buffer, lenPtr, 1)[0] ?? 0;

        if (neededLen === 0) {
          return '';
        }

        const outPtr = instance.alloc(neededLen);
        try {
          status = parse(inPtr, inLen, outPtr, neededLen, lenPtr);
          checkStatus(status, entryPoint);
          const csvBytes = instance.read(outPtr, neededLen);
          return new TextDecoder('utf-8').decode(csvBytes);
        } finally {
          instance.free(outPtr, neededLen);
        }
      } finally {
        instance.free(lenPtr, 4);
      }
    });
  } catch (error: unknown) {
    if (shouldResetInstance(error) && loadedInstance === instancePromise) {
      loadedInstance = null;
    }
    throw error;
  }
}
