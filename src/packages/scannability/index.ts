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

export type { ScannabilityStatus, ExportRisk, ExportRiskPolicyInput, ExportOptions } from './lib/exportRiskPolicy';
export type { HealthScore } from './lib/scoring';
export type { ScannabilityResult } from './lib/checker';
export type { ModuleContrastAuditResult, LowContrastCell } from './lib/contrastAudit';

/** @publicApi */
export { calculateScannabilityHealth } from './lib/scoring';
/** @publicApi */
export { LOW_RELIABILITY_PATTERNS } from './lib/constants';
export { SYSTEM_LIMITS } from './lib/constants';
/** @publicApi */
export { getExportRiskPolicy } from './lib/exportRiskPolicy';
/** @publicApi */
export { getScanVerdict } from './lib/verdictCore';
/** @publicApi */
export { getScanAdvice, getScanChecks } from './lib/verdict';
export type { ScanVerdict, ScanFix, ScanAdvice } from './lib/verdictCore';
/** @publicApi */
export { auditModuleContrast } from './lib/contrastAudit';
export type { GreyFrame, PrintPlacement } from './lib/opticalSimulation';
export { isWorkerResponse, type WorkerRequest, type WorkerResponse } from './lib/sharedContract';
/** @publicApi */
export { assertWorkerRequest, assertWorkerResponse } from './lib/sharedContract';
export {
  createScannabilityWorker,
  type ScannabilityWorkerFactory,
  type ScannabilityWorkerHandle,
  type ScannabilityWorkerHandlers,
} from './lib/workerFactory';
export {
  createScannabilityClient,
  runScannabilityOneShot,
  type ScannabilityClient,
  type ScannabilityClientOptions,
  type ScannabilityOneShotOptions,
  type ScannabilityVerdictResponse,
} from './lib/workerClient';
export type { PixelFrame } from './lib/checker';
export {
  createScannabilityEvaluator,
  type ScannabilityEvaluator,
  type ScannabilityEvaluatorConfig,
  type ScannabilityAssessment,
  type ScannabilityCheckRequest,
  type ScannabilityCanvas,
  type ScannabilityClock,
  type ScannabilityFrameReader,
} from './lib/evaluator';
