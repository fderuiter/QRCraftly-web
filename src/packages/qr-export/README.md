# `qr-export` (`@/packages/qr-export`)

Self-contained vector and social-template QR export: SVG recording over the `RenderSurface` interface from `@/packages/qr-matrix/canvas`, EPS and PDF vector export, social frame templates, logo inlining, SVG sanitization, wallet card rendering, and pre-download scannability validation.

## Entry points

- `index.ts`: `generateQRSvg`, `validateSvgScannability`, `preflightLogoCheck`, `PayloadRejectedError`, `generateQREps`, `convertSvgToEps`, `renderSceneToEps`, `generateQRPdf`, `convertSvgToPdf`, `renderSceneToPdf`, `drawWithTemplate`, `SOCIAL_DIMENSIONS`, `renderWalletCard`, `walletRefusalReason`, `setCachedAsset`, and `convertImageToBase64`.

## Boundary rules

- Import only through `@/packages/qr-export` (`index.ts`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
