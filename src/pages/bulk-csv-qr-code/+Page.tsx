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

import { BulkCsvWorkspace } from '@/components/BulkCsvWorkspace';
import { LazyBulkCsvInput } from '@/components/inputs/LazyBulkCsvInput';
import { bulkCsvInputRuntime } from '@/components/inputs/bulkCsvRuntime';
import { registerInputRuntime } from '@/components/inputs/inputRuntimes';
import { PageCopyContext } from '@/data/copy/PageCopyContext';
import { editorialLinkClasses } from '@/components/ui/styles';
import { copy } from '@/data/copy/bulk-csv-qr-code';

/**
 * Bulk CSV Batch QR Code Page Component
 * @returns The Bulk CSV workspace page.
 */
export default function Page() {
  // Register the Bulk CSV payload contract synchronously before first render so SSR
  // and QRCanvas never wait on a dynamic import.
  registerInputRuntime(bulkCsvInputRuntime);

  return (
    <PageCopyContext.Provider value={copy}>
      <p className="mx-auto max-w-4xl px-4 pt-4 text-sm text-fg-muted">
        Need contact files?{' '}
        <a href="/spreadsheet-to-vcf" className={editorialLinkClasses('inline')}>Convert a spreadsheet to contact files</a>.
      </p>
      <BulkCsvWorkspace
        title="Bulk QR Code Generator from CSV"
        toolId="bulk-csv-qr-code"
        inputComponent={LazyBulkCsvInput}
      />
    </PageCopyContext.Provider>
  );
}
