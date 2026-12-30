# Deep modules

This directory contains standalone deep modules adhering to strict structural encapsulation boundaries. For public API contracts and integration recipes across these packages, see [INTEGRATION.md](../../docs/public/INTEGRATION.md).

```text
src/packages/<name>/
  index.ts       # Primary root entry point (public interface)
  client.ts      # Optional secondary entry points (e.g. client.ts, maze.ts)
  lib/           # Private implementation (forbidden to external importers)
  tests/         # Co-located tests and fixtures (may import own lib/, other packages only via entry points)
```

## The Four Boundary Rules

1. **Entry-point boundary from app**: App code outside a package may import only that package's root entry points (`src/packages/<pkg>/<entrypoint>.ts`), never anything inside its `lib/` or any other subfolder.
2. **Intra-package freedom**: Files within the same package import each other freely, but may reach other packages only through their root entry points, never their subfolder internals.
3. **Tests through entry points**: Unit tests under `tests/` may import their own package's `lib/` internals and `tests/` fixtures directly (keeping internal helpers off public root barrels), while black-box integration tests import root entry points (`../index` or `@/packages/<pkg>`). Cross-package imports from `tests/` must still go strictly through the other package's root entry points, never its subfolders.
4. **No circular dependencies**: Dependency cycles across modules and packages are forbidden.

## Barrels Discouraged

Packages may expose several small, purpose-built entry points (such as `index.ts`, `client.ts`, `worker.ts`) rather than funnelling everything through one giant barrel `index.ts`. Barrel files that blindly re-export an entire internal subtree are discouraged; keep entry points focused and hide implementation in subfolders.

## Automated Verification

Run boundary verification at any time:

```bash
pnpm run lint:boundaries
```

Boundary checks run automatically during `pnpm run lint` and CI. The check is our own `scripts/check_boundaries.js` (#1196): it builds the import graph of `src/` with the TypeScript compiler (resolving the `@/` alias through `tsconfig.json`) and checks it against the rules in `scripts/boundaries.config.js`. Besides the four rules above, those rules keep a package's `tests/` folder private, keep packages out of the app's React layers, make one package reach another only through the `@/packages/<name>` alias, keep page content on the server, keep packages off the app root (`packages-must-not-import-app-root`) and keep `core` a leaf (`core-is-a-leaf`). Each violation prints `file:line`, the rule, why it exists and a `Fix:` hint; `--json` prints the same as JSON. Adding a rule is adding one object to the config. Type-only imports count, except where a rule allows them (`page-content-stays-on-server`, and cycles that run through `import type`).

## App Root and the Core Package

Packages may not import the app root: `src/types.ts`, `src/constants.ts`, `src/types/`, `src/constants/` or `src/utils/` (`packages-must-not-import-app-root`, [ADR 0052](../../docs/adr/0052-shared-core-package.md)). The rule checks resolved paths, so a relative escape such as `../../../utils/x` counts too. Code that two or more packages share belongs in [`core`](./core/README.md), which imports nothing else in `src` (`core-is-a-leaf`). Code that one package uses belongs in that package.

The rule has no exceptions. The move into `core` and the packages finished in #1529, and the allowlist that tracked it is gone. The app root keeps only app code: `src/types.ts` holds the brand template types, and `src/constants.ts` and `src/utils/` hold what only the app uses.

## Registered Packages

### `core` (`@/packages/core`)

- **Purpose**: Shared bottom leaf layer for code used by two or more packages ([ADR 0052](../../docs/adr/0052-shared-core-package.md)). Imports nothing else in `src` (`core-is-a-leaf`), and has no `index.ts` barrel — import each concern directly. See [`src/packages/core/README.md`](./core/README.md).
- **Entry Points**:
  - `checksum.ts`: `crc32`, `crc32c`, and `crc32Hex`.
  - `config.ts`: `DEFAULT_CONFIG`.
  - `ecc.ts`: `EccLevel` and `ECC_LEVELS`.
  - `encoding.ts`: byte, hex, colour/contrast, and SHA-256 helpers.
  - `files.ts`: file-name cleaning, invisible-character checks, and received-file analysis.
  - `math.ts`: `createMulberry32` and `fnv1a`.
  - `security.ts`: URL, text, CSV, and SVG sanitizers, image upload limits (`IMAGE_UPLOAD_LIMITS`), and Trusted Types helpers (`sameOriginWorker`, `trustedScriptUrl`, `parseInertMarkup`).
  - `site.ts`: `getPublicDomain`.
  - `types.ts`: shared QR configuration types (`QRConfig`, `QRType`, `QRStyle`, and related visual/Wi-Fi types).
  - `url.ts`: URL normalization.
  - `worker.ts`: Web Worker lifecycle supervision (`attachWorkerListeners`, `createSupervisedWorker`, `runOneShotWorker`).
  - `zip.ts`: minimal ZIP writer (`createZip`).

### `scannability` (`@/packages/scannability`)

- **Purpose**: Zero-copy off-thread Web Worker scannability audits, contrast checks, and optical simulation.
- **Entry Points**:
  - `index.ts`: Public API: the headless Scannability Health Evaluator (`createScannabilityEvaluator`, one `ScannabilityAssessment` answer with status, health, export risk and recovery state), `createScannabilityWorker()`, worker contracts, the print simulation (`simulatePrint`, [ADR 0042](../../docs/adr/0042-print-simulation-in-module-units.md)) and contrast math.
  - `client.ts`: Thin React adapter hook (`useScannability`) over the evaluator. App capabilities (failure reporting, module count) are injected; the package never imports app layers.
  - `checker.ts`: The pure `performScannabilityCheck`/`evaluateScannability` runners. Callers pass in the QR reader from `qr-decode`. Pages load this entry and the reader with `import()` when they need them (exports, the evaluator's main-thread fallback), so the root entry stays free of both (#1041).
  - `worker.ts`: Dedicated background Web Worker performing real-time contrast auditing and optical decoding.

### `qr-matrix` (`@/packages/qr-matrix`)

- **Purpose**: Full QR code matrix visual orchestration, styles, locator eyes, logo cutouts, alignment pattern zones, and playable maze generation. Owns the one place a configuration becomes a module matrix (`buildMatrix`) and the Matrix and Maze Workers.
- **Entry Points**:
  - `index.ts`: `buildMatrix` (normalizes URL payloads, then encodes), `resolveEncodedValue`, `QrEncoder`, the encoder exports below, the Matrix Worker factory `createMatrixWorker`, `drawQR`, `drawQRInternal`, `renderBorder`, `renderEyes`, `renderModules`, `renderFluidModules`, `renderLogo`, `renderMaze`, layout and logo math.
  - `encoder.ts`: The QR encoder on its own, for workers and scripts (#1177): `loadQrEncoder` (fetches and instantiates `src/wasm/qr-encode.wasm` once; under Node it reads the file), `createQrEncoder` (a synchronous encoder over an instance), `QrEncodeError` and the symbol, segment and option types. The encoder is our Rust module `crates/qr-encode`.
  - `mosaic.ts`: Mosaic QR engine ([ADR 0019](../../docs/adr/0019-mosaic-qr-module-level-image-tiling.md)): `planMosaic`, `renderMosaic`, `rasterizeMosaic`, `sampleMosaicGrid`, `resolveMosaicThresholds`, `isMosaicFunctionModule`, and the in-memory image cache (`loadMosaicSource`, `getMosaicSource`).
  - `maze.ts`: `generateMaze`, `getMazeCacheKey`, `getCachedMaze`, `storeMaze`, `clearMazeCache`, `getStyleAdaptiveMazePathWidth`, `renderMaze`, `MazeData`, bridge validation helpers (`isBridgeCell`, `isFinderPatternWithMargin`), the Maze Worker contract (`isMazeWorkerRequest`, `assertMazeWorkerRequest`, `isMazeWorkerResponse`, `assertMazeWorkerResponse`), and `createMazeWorker`. The halo mask (`applyMazeHaloMask`) is private to `lib/maze.ts`.
  - `canvas.ts`: Canvas drawing primitives (`clampCornerRadius`, `drawRoundRect`, `drawPoly`, `drawStar`, `drawRoughRect`, `drawScribble`, and the module shape painters) and `RenderSurface`, the canvas-or-SVG drawing type every renderer takes (#1604).
  - `worker-matrix.ts`: Background Web Worker that serializes `buildMatrix` output for a pre-validated configuration (callers must run `validateConfig` from `@/packages/qr-payload` first). Spawn it only through `createMatrixWorker()`.
  - `worker-maze.ts`: Background Web Worker running maze generation and A* pathfinding. Spawn it only through `createMazeWorker()`.

### `qr-export` (`@/packages/qr-export`)

- **Purpose**: Social template composition and self-contained SVG export: an SVG recorder that satisfies the `RenderSurface` drawing type from `qr-matrix/canvas`, template frames and text, logo inlining, SVG sanitization and the offscreen scannability check before download.
- **Entry Points**:
  - `index.ts`: `generateQRSvg`, `rasterizeSvgToCanvas`, `validateSvgScannability`, `SvgContext`, `drawWithTemplate`, `SOCIAL_DIMENSIONS`, and the Wallet card (`renderWalletCard`, `planWalletCard`, `paintWalletCard`, `walletRefusalReason`; [ADR 0048](../../docs/adr/0048-wallet-passes-built-in-the-browser.md)).

### `arcade` (`@/packages/arcade`)

- **Purpose**: Headless game logic behind the QR Arcade (`/arcade`): target matrices, the Damage Simulator (blasts, barrages and Reed-Solomon damage analytics), the Arcade Blaster (micro-cell damage grid, projectile and particle physics), and the empirical scan pipeline that checks whether the damaged code still decodes.
- **Entry Points**:
  - `index.ts`: `buildTargetMatrix`, `analyzeDamage`, `applyBlast`, `planBarrage`, `MicroGrid`, the physics helpers, mode definitions (`ARCADE_MODES`, `parseArcadeMode`, `arcadeModeHref`) and `EmpiricalScanPipeline`.
  - `client.ts`: React hooks (`useEmpiricalScan`, `useMediaQuery`, `useReducedMotion`, `useLatestRef`).
  - `handoff.ts`: In-memory hand-off of a design from the generator to the arcade (`stageArcadeTarget`, `getStagedArcadeTarget`, `clearStagedArcadeTarget`).

### `optical-scanner` (`@/packages/optical-scanner`)

- **Purpose**: Consolidated off-thread barcode decoding for live camera streams and image files (photos and screenshots) with adaptive backpressure throttling and watchdog fault recovery.
- **Entry Points**:
  - `index.ts`: Public API, polymorphic `scan(source, options)` for files/images, the headless Camera Scanner Engine (`createCameraScannerEngine`), scanner contracts, and downscaling math.
  - `client.ts`: Thin React adapter hook (`useQrScanner`) over the Camera Session (`state`, `start`, `stop`, `videoRef`: the one owner of the camera stream) and the Camera Scanner Engine, plus file drag-and-drop scanning.
  - `scheduler.ts`: Secondary entry point exposing `AdaptiveFrameScheduler`, `DoubleBufferPool`, and `terminateScannerWorker` (shared file-scan worker teardown). Worker spawning is private to the package.
  - `worker.ts`: Dedicated background Web Worker that decodes camera frames (one bounded pass of the `qr-decode` reader each, ADR 0036) and image files (`createImageBitmap` with EXIF orientation, then decoded at 2048 px and 1024 px).

### `qr-payload` (`@/packages/qr-payload`)

- **Purpose**: Consolidated QR payload generation, hydration parsing, RFC 5545/6350 escaping, protocol identification, and security containment validation behind a stateless format/parse/validate seam.
- **Entry Points**:
  - `index.ts`: Polymorphic `formatPayload` and `validatePayload` (hydrate through `QR_GENERATORS[type].hydrate`), config validators `validateConfig` and `sanitizeConfig`, protocol parser `identifyProtocol`, `canHydrate`, RFC escaping helpers, and typed generator contracts (`WifiContract`, `EmailContract`, `VCardContract`, etc.).
  - `core.ts`: Lightweight runtime entry point (`sanitizeConfig`, `getQrTypeLabel`, `getSamplePayload`, `SAMPLE_PAYLOADS`, `parseWifiSummary`, `MAX_BULK_CSV_ROWS`, `describeViolation`, `CONTAINMENT_PROFILES`, and shared payload enums/types) that never imports the full generator registry so startup chunks stay small.
  - `contracts.ts`: On-demand contract registry (`UrlContract`, `TextContract`, `loadGeneratorContract`, `validateConfigWithRegistry`, `validateConfigAsync`, `getQrTypeDescriptionAsync`) keeping only URL and Text eager and loading every other generator contract via per-type dynamic `import()`.
  - `protocol.ts`: Scanner protocol parser (`identifyProtocol`, `parseProtocol`, `ParsedProtocol`), kept separate from `core.ts` so generator startup chunks never bundle multi-protocol URI parsing.
  - `bulkCsv.ts`: Bulk CSV payload rules (#1599): `BulkCsvContract`, the RFC 4180 CSV parser (`parseCsv`, `decodeCsvBytes`, `CsvParseError`, `MAX_BULK_CSV_ROWS`, `MAX_BULK_CSV_CHARS`), `encodeBulkCell`, the live preview helpers (`previewRow`, `pickColumn`, `hasPayload`), and contact mapping helpers (`BULK_CONTACT_FIELDS`, `autoDetectContactMapping`, `synthesizeVCardPayload`). The `bulk-csv` package builds the batch on top of them.
  - Per-type generator contract entry points (loaded on demand by `contracts.ts` or imported directly by type-specific forms): `email.ts`, `event.ts`, `location.ts`, `meeting.ts`, `payment.ts`, `phone.ts`, `sms.ts`, `social.ts`, `vcard.ts`, and `wifi.ts`.
  - `youtube.ts`: YouTube profile URL and handle normalization (`parseYouTubeProfile`, `parseYouTubeInput`, `YT_LABEL`, `YT_PLACEHOLDER`).
  - `vcardFile.ts`: the contact file reader (#1558): `readVCardFile` turns a `.vcf` file's first card (vCard 2.1, 3.0 or 4.0) into the vCard form's fields, with `MAX_VCARD_FILE_BYTES` and `VCARD_FILE_ERROR_MESSAGES`. The form loads this entry with `import()` when a file is dropped or chosen, so it stays out of every page's first load.

### `optical-transfer` (`@/packages/optical-transfer`)

- **Purpose**: Air-gapped, one-way optical data transmission via animated QR code streams. Uses a pure TypeScript rateless fountain codec (Luby Transform over $\text{GF}(2)$ with peeling plus Gaussian-elimination fallback) framed as Prism frames (Base45 text, a CBOR manifest with the SHA-256 and a CRC-32C per frame), real BC-UR (BCR-2024-001) sending and receiving for wallets ([ADR 0041](../../docs/adr/0041-wallet-compatible-bc-ur-sending.md)), `deflate-raw` pre-compression, recycled preallocated frame pools, and dedicated Web Workers. See [ADR 0014](../../docs/adr/0014-rateless-fountain-codes-for-airgapped-optical-transfer.md) and [ADR 0024](../../docs/adr/0024-prism-frame-format.md).
- **Entry Points**:
  - `index.ts`: What the app imports (#1602): `drawTransferFrame`, `createPrismSession`, the density profiles, frame estimates, the sender and receiver phase types, `formatDuration`, `describeCameraError` and `steerMessage`.
  - `protocol.ts`: The Prism wire format and codecs: frames, manifests, sessions, bundles and keys, `PrismReceiver`, the outer code (`FecEncoder`, `FecDecoder`), fountain codec primitives (`FountainEncoder`, `FountainDecoder`, `solveGF2`, Robust Soliton helpers), CBOR (`cborEncode`/`cborDecode`), Bytewords, `crc32` (re-exported from `@/packages/core/checksum`), session helpers (`compressForTransfer`, `decompressTransferPayload`, density profiles), `FountainReassembler`, `FountainRateTracker`, and contracts.
  - `protocol.ts` also carries the transfer machinery for tests and tools: the handshake scannability gate (`verifyHandshakeFrame` with injectable worker/checker factories), `PreallocatedFramePool`, the sender and receiver state machines, progress and camera helpers.
  - Multi-code transfer (#1142), **experimental**, its own entry `multicode.ts`, off until a caller passes `enabled: true` to `planMultiCode`: layouts picked from the sender screen (`selectLayout`, `TILE_LAYOUTS`), staggered tile refresh (`tilesChangingAt`, `tileSlot`), vsync pacing (`createVsyncPacer`, `holdForTargetFps`), tile tracking and dedup (`TileTracker`, `createSymbolDedup`) and the decoder pool (`decoderPoolSize`, `createDecoderPool`). The file-transfer pages use them behind two preview switches under Advanced ([ADR 0039](../../docs/adr/0039-multi-code-frames-behind-preview-switches.md)): the sender paints the tiles and paces them to the display, and the receiver reads the camera with `createTileReader` (a full search, then each tile from its corners through `TileReadSession`) instead of the scanner's one-code loop. What the bench shows and what needs a phone is in the [benchmark report](../../docs/TRANSFER_BENCHMARK.md).
  - Multi-rate stream (#1143, [ADR 0031](../../docs/adr/0031-multi-rate-stream-and-speed-profiles.md)), in `multicode.ts`: the Steady, Balanced and Fast profiles (`MULTI_RATE_PROFILES`), `isBeaconFrame`, `frameLayer` (tells a beacon by `FLAG_BEACON`) and the receiver's layer hint (`layerHint`). With the multi-code preview on, the sender picks the profile for the chosen density and `worker-slice.ts` slots a beacon in after every few dense frames; the receiver shows the layer hint. `createMultiRateSender` is the same stream for the bench and simulator.
  - Webcam back channel (#1146, [ADR 0032](../../docs/adr/0032-webcam-back-channel.md)), **experimental**, its own entry `feedback.ts`: the feedback frame (`encodeFeedbackFrame`), the speed controller (`createSpeedController`, `switchableProfile`), the opt-in state machine (`createFeedbackLink`) and the receiver's measure (`createFeedbackMeter`). Behind two more preview switches, the sender reads the receivers' corner codes through its webcam and switches profile with the slice worker's `SWITCH` (new streams of the same session from `PrismSession.restream`), and the receiver shows its feedback code.
  - Colour layer (#1147), **experimental**, its own entry `colour.ts`, off and called by nothing in the app: three Prism frames per tile, one per colour channel (`composeColourTile`), black and white beacons with a calibration patch (`composeBeacon`, `samplePatch`), the cross-talk fit (`fitCrossTalk`, `ColourCalibrator`: closed-form least squares from the eight corners of the colour cube, only `+ - * /`), the channel split (`splitChannels`), both computed by the optical modem's Rust module (#1198; `await loadCrossTalkKernels()` first) and the receiver that decodes each plane on the tracked tile crops and falls back to the beacons when colour does not read (`ColourReceiver`). The Colour profile (`COLOUR_PROFILE`) is Fast with three channels and is not offered; `createColourSender` returns null unless `enabled: true`. The package carries no QR reader: the receiver is handed `decodePlane` and `decodeImage`. The benchmark section is in the [benchmark report](../../docs/TRANSFER_BENCHMARK.md).
  - `client.ts`: Headless React hooks. `useOpticalSender` broadcasts fountain droplets by default, with no handshake frame and every QR at or below the chosen density's version cap (version 9 for the default Balanced density, 7 for Reliable, 11 for Fast; `TRANSFER_DENSITY_PROFILES`); the caller injects `renderFrame` and the scannability fallback flag. `useOpticalReceiver` provides stateless entry and exposes `fountainStats` telemetry (droplets vs K, rank, FPS, ETA); the caller injects `saveFile`; the camera comes from `useQrScanner`'s Camera Session and its error is exposed as `cameraError`. Also exports UI state types.
  - `bcur.ts`: The real BC-UR codec on its own (`BcUrEncoder`, `BcUrDecoder`, `isBcUr`), kept apart from the package index.
  - `worker-slice.ts`: Background Web Worker: hashing, `deflate-raw` compression (skipped when it saves less than 5%), density-bounded symbol sizing, and QR matrix generation for Prism frames.
  - `lib/fec/codec.ts`: Prism's outer code ([#1176](https://github.com/fderuiter/QRCraftly-web/issues/1176), [ADR 0037](../../docs/adr/0037-prism-outer-code-lt-over-ldpc-precode.md)), the Rust module `crates/prism-fec` in `src/wasm/prism-fec.wasm`: `FecEncoder` and `FecDecoder` (the shape of the fountain classes, over blocks of up to 8192 symbols from `planBlocks`), `FecBlockEncoder` and `FecBlockDecoder` (one block, one module instance), `isValidFecLayout` and `loadFecModule`. Needs K + 1 symbols per block in the median. Prism sends with it when the sender opts in under Advanced: manifest version 2, `FLAG_OUTER_CODE` and at most `MAX_FEC_BLOCKS` blocks (#1141, [ADR 0038](../../docs/adr/0038-prism-manifest-v2-outer-code-opt-in.md)); `PrismReceiver.provideFecModule` hands the receiver its module.
  - `worker-tiles.ts`: Background Web Worker, one per slot of the multi-code receiver's decoder pool: reads a camera frame as a full multi-code search, or each tracked tile from its corners (`readTracked`).
  - `worker-reassembly.ts`: Background Web Worker: fountain reassembly (peeling + GF(2) elimination), manifest checks, decompression and SHA-256 verification.

### `bulk-csv` (`@/packages/bulk-csv`)

- **Purpose**: Building blocks for the Bulk CSV Batch generator (`/bulk-csv-qr-code`). Everything runs in memory with no network access; the app loads this package only in the code-split Bulk CSV chunk. It depends on `core` (the ZIP writer), `qr-payload` (the CSV parser, cell encoding and preview row), `link-safety` and `wasm-runtime` (#1599).
- **Entry Points**:
  - `index.ts`: re-exports the RFC 4180 CSV parser (`parseCsv`, `CsvParseError`, `MAX_BULK_CSV_ROWS`, `MAX_BULK_CSV_CHARS`) and preview helpers from `qr-payload`, and `createZip` from `core/zip`, and adds file name helpers (`sanitizeFileStem`, `allocateFileName`) and the error log (`formatErrorLogCsv`).

### `link-safety` (`@/packages/link-safety`)

- **Purpose**: Offline, synchronous reading of a web address for the signs people use to disguise where a link goes (#1156). It makes no request and never says a site is safe: it reports findings, each `info` or `caution`, and an ordinary address has none.
- **Entry Points**:
  - `index.ts`: `analyseLink(url)` returning `LinkFinding[]` (cautions first) with `LinkFindingCode`, `LinkFindingSeverity`. Findings: credentials before an `@`, an IP host in any notation, a non-default port, a shortener or redirector, mixed alphabets, a lookalike of about a hundred brands (UTS #39 confusables for Latin, Cyrillic, Greek and Armenian plus digit swaps), a brand named in a subdomain or sign-in path of another registrable domain, four or more subdomain levels, and `http`. Used by the scanner and checker result sheet and the generator's link hints. See the package [README](./link-safety/README.md).

### `optical-modem` (`@/packages/optical-modem`)

- **Purpose**: QRCraftly Optical (#1161), the colour modem that follows animated QR codes. Experimental and off by default: nothing in the shipped app calls it unless the build sets `VITE_OPTICAL_MODEM=true`. It holds the modem frame (corner fiducials, a calibration strip, a Reed-Solomon protected header, a colour grid), a deterministic phone-camera channel simulator, and the capacity probe analysis ([ADR 0027](../../docs/adr/0027-optical-channel-probe.md)). Arithmetic that decides what a receiver reads uses only `+ - * /` on integers or 32-bit floats, so every JavaScript engine gives the same bits.
- **Kernels in Rust**: everything the modem computes per frame (the Reed-Solomon code, the frame codec, the fiducial search, the cell sampling, the constellations, the probe analysis) is the Rust module `crates/modem` in `src/wasm/modem.wasm` ([#1198](https://github.com/fderuiter/QRCraftly-web/issues/1198)), driven by `lib/kernels.ts`. TypeScript keeps the shell: drawing frames, the simulator, the GPU kernel, the camera and the ladder. Call `await loadOpticalModem()` once before encoding, decoding or analysing; under Node it reads the file.
- **Determinism rules**: only `+ - * /` on integers or 32-bit floats in anything a receiver decides with, in the order the module uses; never `Math.sin`, `Math.pow`, `Math.cbrt` or similar. Rounding steps (sums, means, distances, confidences) are integers. The GPU kernel is a port of the reference kernel and has to agree with it byte for byte; the receiver proves that on the device before trusting it, and `pnpm run bench:optical-gpu` proves it in a browser ([ADR 0029](../../docs/adr/0029-optical-gpu-decode-kernel.md)).
- **Entry Points**:
  - `index.ts`: constellations (`getConstellation`, `constellationId`), the probe sequence and its frames (`probeSequence`, `probeGeometries`, `drawProbeFrame`), the probe receiver analysis (`ProbeRun`, `formatProbeReport`) and the simulator (`simulateCapture`, `capturedPoints`, with the lens, shutter, display and ISP effects of `CameraImpairments` in `lib/impairments/`) and the reference codec (`encodeModemFrame`, `decodeModemFrame`, `frameCapacity`, `MODEM_PROFILES`; [ADR 0028](../../docs/adr/0028-optical-modem-frame-format.md), with the identity-bound block tag of [ADR 0043](../../docs/adr/0043-optical-modem-block-tag.md); the tracked fiducial search, `TrackHint`, and the 1080p and 4K camera profiles, `HIGH_RATE_PROFILES`, and the bucket-indexed and strict fiducial search behind `acquireFrame`, of [ADR 0047](../../docs/adr/0047-optical-modem-tracked-search-and-high-rate-profiles.md); the recovery of torn captures, `TearCarry`, `TearReport` and `TornBlocks`, of [ADR 0049](../../docs/adr/0049-optical-modem-torn-capture-recovery.md)), the reference decode kernel and its shader source (`runReferenceKernel`, `compareGrids`, `FRAGMENT_SHADER`) and the camera frame source (`watchFrames`, `FrameRateMeter`, `grantedSettings`), and the profile ladder (`LADDER`, `ladderSchedule`, `lockedSchedule`, `LinkTracker`, `linkLabel`; [ADR 0030](../../docs/adr/0030-optical-profile-ladder.md)).
  - `crosstalk.ts`: the colour cross-talk kernels of the QR colour layer (`loadCrossTalkKernels`, `fitCrossTalkKernel`, `rescaleCrossTalkKernel`, `splitCrossTalkKernel`), which `@/packages/optical-transfer` wraps. Separate so the transfer does not pull in the modem's shell.
  - `gpu.ts`: the WebGL 2 decode kernel (`createGpuKernel`, `createVerifiedGpuKernel`, `selfTestGpuKernel`, `GPU_FALLBACK_MESSAGES`). Separate so that importing the root never pulls the GL code in.
  - `flag.ts`: `isOpticalModemEnabled()`, the build flag. Kept tiny on purpose: pages import it statically and it must not pull the modem into a first load.

### `qr-decode` (`@/packages/qr-decode`)

- **Purpose**: Our QR decoder ([#1178](https://github.com/fderuiter/QRCraftly-web/issues/1178)), the Rust module `crates/qr-decode` compiled to `src/wasm/qr-decode.wasm`. It reads RGBA or grey frames, up to eight codes at a time, light-on-dark and mirrored codes included, and turns each code's segments into text by mode and ECI. It replaced jsQR everywhere: the scanner's fallback, the scannability check and the transfer handshake. `readTracked` is the Prism fast path: it reads up to eight tiles whose corners, version and level are already known, sampling their grids without a search, from one copy of the frame.
- **Entry Points**:
  - `index.ts`: `loadQrReader` (fetches and instantiates the module once; under Node it reads the file), `createQrReader` (a synchronous reader over an instance, with `read` and `readTracked`) and the `QrReader`, `QrRead`, `QrReadOptions`, `QrTile`, `QrReadSegment`, `QrReadMode`, `QrReadLevel` and `QrPoint` types.

### `wasm-runtime` (`@/packages/wasm-runtime`)

- **Purpose**: Loads QRCraftly's own Rust WebAssembly modules ([ADR 0033](../../docs/adr/0033-rust-webassembly-modules.md), [RUST.md](../../docs/RUST.md)): same-origin compile with a per-URL cache, import-free instantiation, and typed helpers for copying bytes in and out, freeing on every path and turning traps and status codes into a `WasmModuleError`.
- **Entry Points**:
  - `index.ts`: `compileWasmUrl`, `compileWasmBytes`, `instantiateWasm`, `WasmInstance`, `WasmModuleError`, `isFatalWasmError`, `createWasmSingletonLoader`, `checkStatus`, `resolveSameOrigin`, `ABI_VERSION`, `WASM_STATUS`.

### `wallet-pass` (`@/packages/wallet-pass`)

- **Purpose**: Wallet passes made and signed in the browser ([#1408](https://github.com/fderuiter/QRCraftly-web/issues/1408), [ADR 0048](../../docs/adr/0048-wallet-passes-built-in-the-browser.md)), written in-house with WebCrypto and no third-party code. It turns the current content into pass fields, reads PEM certificates and keys, and builds Apple `.pkpass` files: a generic `pass.json` with one QR barcode and no web service, `manifest.json` with the SHA-1 of every file, and a detached CMS SignedData (RFC 5652) over the manifest with content type, signing time and message digest attributes, the signer's certificate and Apple's WWDR intermediate. The person's private key is imported as a non-extractable key, checked against the certificate, and kept only in memory.
- **Entry Points**:
  - `index.ts`: `describePassContent`, `passColorsFrom`, `passRefusalReason`, `createPassSigner` (loads and checks the certificate, key and intermediate), `buildApplePass`, `buildPassJson`, `messageEncodingFor`, `readServiceAccount`, `isIssuerId`, `googleSaveClaims`, `buildGoogleSaveLink`, `readCertificate`, `parsePem`, `WalletPassError`, and the minimal DER reader and writer behind the certificate and CMS code, which the tests also use to build a throwaway certificate authority so no private key is ever committed.
