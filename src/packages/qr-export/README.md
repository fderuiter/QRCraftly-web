# `qr-export` (`@/packages/qr-export`)

Self-contained vector and social-template QR export: SVG recording over the `RenderSurface` interface from `@/packages/qr-matrix/canvas`, EPS and PDF vector export, social frame templates, logo inlining, SVG sanitization, wallet card rendering, and pre-download scannability validation.

## Entry points

- `index.ts`: `generateQRSvg`, `validateSvgScannability`, `preflightLogoCheck`, `PayloadRejectedError`, `generateQREps`, `convertSvgToEps`, `renderSceneToEps`, `generateQRPdf`, `convertSvgToPdf`, `renderSceneToPdf`, `drawWithTemplate`, `SOCIAL_DIMENSIONS`, `renderWalletCard`, `walletRefusalReason`, `setCachedAsset`, and `convertImageToBase64`.
- `social.ts`: lightweight `SOCIAL_DIMENSIONS` lookup table for canvas dimension calculations without loading the template renderer.
- `template.ts`: on-demand `drawWithTemplate` social frame renderer for dynamic imports.
- `assets.ts`: lightweight image asset caching and base64 conversion helpers (`setCachedAsset`, `convertImageToBase64`).

## Boundary rules

- Import only through `@/packages/qr-export` (`index.ts`) and the root subpath entry points listed above.
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
