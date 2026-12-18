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

import { FileSpreadsheet, QrCode } from 'lucide-react';

export interface GeneratorModeSwitcherProps {
  /** The current active generator workspace mode. */
  currentMode: 'single' | 'bulk';
}

/**
 * Route-aware segmented mode switcher control allowing instant toggling
 * between "Single QR" (/) and "Bulk CSV" (/bulk-csv-qr-code).
 * @param props - Component properties.
 * @param props.currentMode - The active workspace mode.
 * @returns The mode switcher navigation element.
 */
export function GeneratorModeSwitcher({ currentMode }: GeneratorModeSwitcherProps) {
  const isSingle = currentMode === 'single';
  const isBulk = currentMode === 'bulk';

  return (
    <nav
      aria-label="Generator mode"
      className="inline-flex items-center rounded-xl border border-line bg-surface-hover p-1"
    >
      <a
        href="/"
        aria-current={isSingle ? 'page' : undefined}
        className={`inline-flex min-h-11 min-w-28 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm ${
          isSingle
            ? 'bg-surface-raised text-accent-strong shadow-raised'
            : 'text-fg-muted hover:text-fg'
        }`}
      >
        <QrCode className="size-4 shrink-0" aria-hidden="true" />
        <span>Single QR</span>
      </a>
      <a
        href="/bulk-csv-qr-code"
        aria-current={isBulk ? 'page' : undefined}
        className={`inline-flex min-h-11 min-w-28 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm ${
          isBulk
            ? 'bg-surface-raised text-accent-strong shadow-raised'
            : 'text-fg-muted hover:text-fg'
        }`}
      >
        <FileSpreadsheet className="size-4 shrink-0" aria-hidden="true" />
        <span>Bulk CSV</span>
      </a>
    </nav>
  );
}
