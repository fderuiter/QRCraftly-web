# `scannability` (`@/packages/scannability`)

Off-thread Web Worker scannability audits, module contrast checks, export risk policy, and optical print simulation backed by the `crates/optical-sim` WebAssembly module (`src/wasm/optical-sim.wasm`).

## Entry points

- `index.ts`: headless Scannability Health Evaluator (`createScannabilityEvaluator`, `ScannabilityAssessment`), `createScannabilityWorker`, worker contracts, print simulation (`simulatePrint`), and contrast auditing (`auditModuleContrast`).
- `client.ts`: thin React adapter hook (`useScannability`) over the evaluator with injected app capabilities.
- `policy.ts`: lightweight startup entry point with verdict, risk policy, limits, and baseline defaults (`LOW_RELIABILITY_PATTERNS`, `SYSTEM_LIMITS`, `getExportRiskPolicy`, `getScanVerdict`, `getScanAdvice`, `getScanChecks`, `BASELINE_DEFAULT_HEALTH`, `INITIAL_IDLE_ASSESSMENT`).
- `checker.ts`: pure `performScannabilityCheck` and `evaluateScannability` runners taking an injected QR reader from `@/packages/qr-decode`.
- `scan.ts`: one-shot scan check helpers (`warmScanCheck`, `isFrameScannable`, `isCanvasScannable`) for exports, wallet cards, and transfer handshakes.
- `worker.ts`: dedicated background Web Worker running real-time contrast audits and optical decode verification.

## Boundary rules

- Import only the root entry points listed above (`@/packages/scannability`, `@/packages/scannability/client`, `@/packages/scannability/policy`, `@/packages/scannability/checker`, `@/packages/scannability/scan`, `@/packages/scannability/worker`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
