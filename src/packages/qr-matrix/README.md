# `qr-matrix` (`@/packages/qr-matrix`)

QR code matrix encoding, visual rendering, styles, locator eyes, logo cutouts, mosaic tiling, playable maze generation, and dedicated Matrix and Maze Web Workers. Owns the single place where a QR configuration becomes a module matrix (`buildMatrix`) using the `crates/qr-encode` WebAssembly module (`src/wasm/qr-encode.wasm`).

## Entry points

- `index.ts`: `buildMatrix`, `resolveEncodedValue`, `QrEncoder`, the Matrix Worker factory (`createMatrixWorker`), on-demand style engine loaders (`ensureRenderEngines`, `hasRequiredRenderEngines`, `renderRegisteredMaze`), and renderers (`drawQR`, `drawQRInternal`, `renderEyes`, `renderModules`, `renderLogo`, `isFinderPattern`).
- `encoder.ts`: standalone QR encoder (`loadQrEncoder`, `createQrEncoder`, `QrEncodeError`, and symbol, segment, and option types) for workers and scripts.
- `mosaic.ts`: Mosaic QR tiling engine (`planMosaic`, `renderMosaic`, `rasterizeMosaic`, `sampleMosaicGrid`, `resolveMosaicThresholds`, `isMosaicFunctionModule`, `loadMosaicSource`, `getMosaicSource`).
- `maze.ts`: playable maze generator (`generateMaze`, cache helpers, `renderMaze`, bridge validation helpers, Maze Worker request/response guards, and `createMazeWorker`).
- `maze-sizing.ts`: lightweight `getStyleAdaptiveMazePathWidth` helper for UI controls and renderers that size maze strokes without importing `maze.ts`.
- `canvas.ts`: drawing primitives (`clampCornerRadius`, `drawRoundRect`, `drawPoly`, `drawStar`, `drawRoughRect`, `drawScribble`) and the shared `RenderSurface` interface for canvas and SVG renderers.
- `worker-matrix.ts`: background Web Worker serializing `buildMatrix` output (spawn through `createMatrixWorker()`).
- `worker-maze.ts`: background Web Worker running maze generation and A* pathfinding (spawn through `createMazeWorker()`).

## Boundary rules

- Import only the root entry points listed above (`@/packages/qr-matrix` and its root subpath files).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
