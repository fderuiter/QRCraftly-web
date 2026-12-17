# `qr-decode` (`@/packages/qr-decode`)

TypeScript wrapper around QRCraftly's in-house ISO/IEC 18004 QR decoder WebAssembly module (`crates/qr-decode`, compiled to `src/wasm/qr-decode.wasm`). Reads RGBA or greyscale frames, up to eight codes at a time including light-on-dark and mirrored symbols, and provides the `readTracked` fast path for known tile corners.

## Entry points

- `index.ts`: `loadQrReader` (fetches and instantiates the WebAssembly module once; reads from disk under Node), `createQrReader` (synchronous reader exposing `read` and `readTracked`), and the `QrReader`, `QrRead`, `QrReadOptions`, `QrTile`, `QrReadSegment`, `QrReadMode`, `QrReadLevel`, and `QrPoint` types.

## Boundary rules

- Import only through `@/packages/qr-decode` (`index.ts`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
