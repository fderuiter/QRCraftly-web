# `optical-transfer` (`@/packages/optical-transfer`)

Air-gapped, one-way optical data transmission over animated QR code streams. Combines rateless Luby Transform fountain coding over GF(2) (`crates/fountain-bcur`), optional Prism outer forward error correction (`crates/prism-fec`), wallet-compatible BC-UR (BCR-2024-001) framing, `deflate-raw` pre-compression, preallocated frame pools, and dedicated Web Workers.

## Entry points

- `index.ts`: app-facing sender and receiver API (`drawTransferFrame`, `createPrismSession`, density profiles, frame estimates, phase types, `formatDuration`, `describeCameraError`, `steerMessage`).
- `protocol.ts`: Prism wire format, manifests, sessions, `PrismReceiver`, outer code (`FecEncoder`, `FecDecoder`, `loadFecModule`), fountain codec primitives (`FountainEncoder`, `FountainDecoder`, `solveGF2`), CBOR, Bytewords, compression helpers, `PreallocatedFramePool`, and `verifyHandshakeFrame`.
- `client.ts`: headless React hooks (`useOpticalSender`, `useOpticalReceiver`) and UI state types.
- `bcur.ts`: standalone BC-UR codec (`BcUrEncoder`, `BcUrDecoder`, `isBcUr`).
- `multicode.ts`: experimental multi-code tile layouts, staggered refresh, vsync pacing, `TileTracker`, decoder pool, and multi-rate stream profiles (`MULTI_RATE_PROFILES`, `isBeaconFrame`, `frameLayer`, `layerHint`).
- `feedback.ts`: experimental webcam back-channel feedback framing (`encodeFeedbackFrame`, `createSpeedController`, `createFeedbackLink`, `createFeedbackMeter`).
- `colour.ts`: experimental three-channel colour layer (`composeColourTile`, `composeBeacon`, `fitCrossTalk`, `ColourCalibrator`, `splitChannels`, `ColourReceiver`).
- `worker-slice.ts`: background Web Worker for hashing, compression, symbol sizing, and QR matrix generation.
- `worker-reassembly.ts`: background Web Worker for fountain reassembly, manifest validation, decompression, and SHA-256 verification.
- `worker-tiles.ts`: background Web Worker for multi-code camera searches and tracked tile reads (`readTracked`).

## Boundary rules

- Import only the root entry points listed above (`@/packages/optical-transfer` and its root subpath files).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
