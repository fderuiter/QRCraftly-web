/**
 * Source files that still use TypeScript type assertions (`value as Type`, `<Type>value`),
 * mapped to their maximum allowed assertion count.
 * AGENTS.md forbids loose assertions; `qrcraftly/no-type-assertions` (the typescript-eslint rule
 * `consistent-type-assertions` with a message that names the fix) enforces
 * that everywhere in `src/` except these files, which held 183 assertions when the rule arrived
 * (2026-10-19). Budgets and the list may only shrink: lower a budget as assertions are removed,
 * remove a file once its assertions are gone (a test fails if a file exceeds its budget, introduces
 * a nested double cast, or has 0 assertions left), and never add a file. `as const` is always allowed.
 */
export const LEGACY_TYPE_ASSERTION_BUDGETS = Object.freeze({
  "src/components/inputs/WifiInput.tsx": 3,
  "src/components/style-controls/BorderControls.tsx": 3,
  "src/components/style-controls/FrameControls.tsx": 3,
  "src/components/style-controls/StyleGallery.tsx": 3,
  "src/context/QRContext.tsx": 3,
  "src/hooks/useDynamicFocus.ts": 3,
  "src/packages/qr-matrix/lib/mazeContract.ts": 3,
  "src/packages/qr-payload/lib/generators/wifi.ts": 2,
  "src/packages/scannability/lib/sharedContract.ts": 6,
  "src/packages/wallet-pass/lib/pkpass.ts": 3,
  "src/packages/wallet-pass/lib/signer.ts": 5,
  "src/utils/schemaGenerator.ts": 3,
  "src/utils/styleFields.ts": 6,
  "src/utils/styleFile.ts": 4,
});

export const LEGACY_TYPE_ASSERTION_FILES = Object.freeze(
  Object.keys(LEGACY_TYPE_ASSERTION_BUDGETS)
);
