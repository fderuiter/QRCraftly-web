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

/**
 * Lightweight startup entry point for `@/packages/scannability`.
 * Contains pure verdict, risk policy, limits, and baseline defaults with zero
 * imports of `lib/evaluator.ts`, `lib/workerFactory.ts`, or `lib/scoring.ts`.
 */
import type { ScannabilityAssessment } from './lib/evaluator';
import type { HealthScore } from './lib/scoring';

export { LOW_RELIABILITY_PATTERNS, SYSTEM_LIMITS } from './lib/constants';
export {
  getExportRiskPolicy,
  type ScannabilityStatus,
  type ExportRisk,
  type ExportRiskPolicyInput,
  type ExportOptions,
} from './lib/exportRiskPolicy';
export {
  getScanVerdict,
  getScanAdvice,
  getScanChecks,
  type ScanVerdict,
  type ScanFix,
  type ScanAdvice,
} from './lib/verdict';
export type { HealthScore, ScannabilityAssessment };

/** Heuristic health score for the untouched deterministic `DEFAULT_CONFIG` baseline. */
export const BASELINE_DEFAULT_HEALTH: HealthScore = {
  score: 100,
  warnings: [],
  criticalWarnings: [],
};

/** Initial idle assessment used before the scannability evaluator module loads. */
export const INITIAL_IDLE_ASSESSMENT: ScannabilityAssessment = {
  status: 'idle',
  health: BASELINE_DEFAULT_HEALTH,
  exportRisk: 'caution',
  workerRecoveryActive: false,
};
