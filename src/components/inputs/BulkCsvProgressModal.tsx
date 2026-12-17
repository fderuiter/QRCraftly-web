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
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Progress } from '../ui/Progress';
import { Loader2 } from 'lucide-react';

export interface BulkCsvProgressModalProps {
  isOpen: boolean;
  completedCount: number;
  totalCount: number;
  skippedCount: number;
  onCancel: () => void;
}

/**
 * Progress dialog displayed while Bulk CSV QR codes are generated,
 * with live polite status updates, skipped-row count, and Cancel support.
 */
export const BulkCsvProgressModal: FC<BulkCsvProgressModalProps> = ({
  isOpen,
  completedCount,
  totalCount,
  skippedCount,
  onCancel,
}) => (
  <Modal isOpen={isOpen} onClose={onCancel} closeLabel="Cancel batch" title="Generating Batch QR Codes">
    <div className="space-y-4 py-2 text-center">
      <div className="flex justify-center">
        <Loader2 className="size-10 animate-spin text-accent" />
      </div>
      <p
        className="text-base font-semibold text-fg"
        id="batch-progress-status"
        aria-live="polite"
      >
        {completedCount} of {totalCount} QR codes generated
      </p>
      {skippedCount > 0 && (
        <p className="text-xs text-warning">
          {skippedCount} {skippedCount === 1 ? 'row' : 'rows'} left out. The list stays on screen when this finishes.
        </p>
      )}
      <Progress labelledBy="batch-progress-status" value={completedCount} max={totalCount} />
      <Button type="button" variant="outline" size="md" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  </Modal>
);
