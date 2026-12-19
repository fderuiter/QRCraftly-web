import { escapeCsvCell } from '@/packages/core/security';
import type { ScanDescription } from './describeScan';

/** Results kept for this tab (#1101). */
export const HISTORY_LIMIT = 500;

/**
 * Recent results, newest first, in module memory for this tab only: never stored, so a reload
 * clears them. They survive closing and reopening the scanner.
 */
let sessionHistory: ScanDescription[] = [];

/** Forgets this tab's scan history (tests). */
export function clearScanHistory(): void {
  sessionHistory = [];
}

/**
 * Escapes a single string field for RFC 4180 CSV text.
 * Delegates to the shared formula-safe CSV cell escaper in `@/packages/core/security`.
 * @param field - Raw string value to escape.
 * @returns Escaped CSV field.
 */
export function escapeCsvField(field: string): string {
  return escapeCsvCell(field);
}

/**
 * Formats active scan history records into RFC 4180 standard CSV text.
 * @param history - List of ScanDescription items.
 * @returns CSV string.
 */
export function formatScanHistoryCsv(history: ScanDescription[]): string {
  const headers = ['type', 'typeLabel', 'text'];
  const rows = history.map((item) =>
    [
      escapeCsvField(item.type),
      escapeCsvField(item.typeLabel),
      escapeCsvField(item.text),
    ].join(',')
  );
  return [headers.join(','), ...rows].join('\r\n');
}

export function rememberScan(scan: ScanDescription): ScanDescription[] {
  sessionHistory = [scan, ...sessionHistory.filter((item) => item.text !== scan.text)].slice(0, HISTORY_LIMIT);
  return sessionHistory;
}

/** This tab's results so far, newest first. */
export const currentScanHistory = (): ScanDescription[] => sessionHistory;
