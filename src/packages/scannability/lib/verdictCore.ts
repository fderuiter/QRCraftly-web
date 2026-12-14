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

import type { ExportRiskPolicyInput } from './exportRiskPolicy';

/** One verdict for the scannability badge, combining the scan result and the health score (#1053). */
export type ScanVerdict = 'checking' | 'reliable' | 'fragile' | 'unreliable';

/** A one-tap change that addresses the top scannability issue. */
export type ScanFix = 'raise-error-correction' | 'increase-contrast' | 'standard-pattern' | 'smaller-logo';

/** Plain-language explanation of the top issue, with a fix when one is known. */
export interface ScanAdvice {
  message: string;
  fix?: ScanFix;
}

/** Score at or above which a passing design reads as reliable. */
export const RELIABLE_SCORE = 90;

/**
 * Derives the single verdict shown to people. "Reliable" needs a print-simulation pass, a
 * score of 90 or more and no warnings; any other pass is "fragile", and a failed scan or a
 * critical warning is "unreliable". Returns null while there is nothing to judge.
 * @param input - Scan status and optional health score.
 * @returns The verdict, or null when idle.
 */
export function getScanVerdict({ status, health }: ExportRiskPolicyInput): ScanVerdict | null {
  if (status === 'idle') return null;
  if (status === 'checking') return 'checking';
  if (status === 'fail' || health?.criticalWarnings?.length) return 'unreliable';
  if (status === 'digital-pass') return 'fragile';
  if (health && (health.score < RELIABLE_SCORE || (health.warnings?.length ?? 0) > 0)) return 'fragile';
  return 'reliable';
}
