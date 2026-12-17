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

import type { FC } from 'react';
import { MAX_BULK_CSV_ROWS, type PreflightReport, type SkippedRow } from '@/packages/bulk-csv';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { ScrollableRegion } from '../ui/ScrollableRegion';
import { Download } from 'lucide-react';

/** Row count above which the main-thread processing warning is shown. */
const LARGE_BATCH_WARNING_ROWS = 100;

export interface BulkCsvStatusAlertsProps {
  skippedRows: readonly SkippedRow[];
  invalidDetails: PreflightReport['invalidDetails'] | undefined;
  parseError: string | null;
  truncatedTotalRows: number | null;
  rowCount: number;
  onExportErrorLog: () => void;
}

/**
 * Alert stack for Bulk CSV Batch: skipped rows (with CSV error-log download),
 * unusual addresses, CSV parse errors, row-limit truncation, and large-batch guidance.
 */
export const BulkCsvStatusAlerts: FC<BulkCsvStatusAlertsProps> = ({
  skippedRows,
  invalidDetails,
  parseError,
  truncatedTotalRows,
  rowCount,
  onExportErrorLog,
}) => {
  const unusualRows = (invalidDetails ?? [])
    .filter((d) => d.category === 'caution')
    .map((d) => ({ rowNumber: d.rowNumber, message: d.reason ?? '' }));

  return (
    <>
    {skippedRows.length > 0 && (
      <Alert variant="warning" title={`${skippedRows.length} ${skippedRows.length === 1 ? 'row was' : 'rows were'} skipped`}>
        <p>These rows were left out of the ZIP:</p>
        <ScrollableRegion aria-label="Skipped rows" className="mt-2 max-h-40 overflow-y-auto rounded-md">
          <ul className="list-disc space-y-1 pl-5 text-xs" data-testid="bulk-skipped-rows">
            {skippedRows.map((row) => (
              <li key={row.rowNumber}>
                Row {row.rowNumber}: {row.reason}
              </li>
            ))}
          </ul>
        </ScrollableRegion>
        <div className="mt-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onExportErrorLog}
            data-testid="export-error-log-button"
            className="flex items-center gap-1.5 text-xs"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Export Error Log (CSV)
          </Button>
        </div>
      </Alert>
    )}

    {unusualRows.length > 0 && (
      <Alert variant="info" title={`${unusualRows.length} ${unusualRows.length === 1 ? 'address looks' : 'addresses look'} unusual`}>
        <p>These rows are still included. Check that each one is what you mean:</p>
        <ScrollableRegion aria-label="Unusual addresses" className="mt-2 max-h-40 overflow-y-auto rounded-md">
          <ul className="list-disc space-y-1 pl-5 text-xs" data-testid="bulk-unusual-rows">
            {unusualRows.slice(0, 50).map((row) => (
              <li key={row.rowNumber}>
                Row {row.rowNumber}: {row.message}
              </li>
            ))}
          </ul>
        </ScrollableRegion>
        {unusualRows.length > 50 && <p className="mt-1 text-xs">And {unusualRows.length - 50} more.</p>}
      </Alert>
    )}

    {parseError && (
      <Alert variant="error" title="Could not read this CSV">
        {parseError}
      </Alert>
    )}

    {truncatedTotalRows !== null && (
      <Alert variant="warning" title="Row limit reached">
        This file has {truncatedTotalRows} rows. Only the first {MAX_BULK_CSV_ROWS} are
        used in one batch; split the file to generate the rest.
      </Alert>
    )}

    {rowCount > LARGE_BATCH_WARNING_ROWS && (
      <Alert variant="warning" title="Large batch processing time">
        This CSV file contains {rowCount} rows. Generating large batches in the browser may
        take a few moments.
      </Alert>
    )}
    </>
  );
};
