# `optical-modem` (`@/packages/optical-modem`)

Experimental QRCraftly Optical colour modem, channel simulator, and capacity probe analysis. Off by default and excluded from production bundles unless `VITE_OPTICAL_MODEM=true` is set at build time. Per-frame compute kernels run in the `crates/modem` WebAssembly module (`src/wasm/modem.wasm`), while TypeScript keeps the rendering, camera, simulator, GPU shader, and profile ladder shell.

## Entry points

- `index.ts`: constellations (`getConstellation`, `constellationId`), probe sequence and analysis (`probeSequence`, `probeGeometries`, `drawProbeFrame`, `ProbeRun`, `formatProbeReport`), phone-camera simulator (`simulateCapture`, `capturedPoints`), reference codec (`encodeModemFrame`, `decodeModemFrame`, `frameCapacity`, `MODEM_PROFILES`, `HIGH_RATE_PROFILES`), reference decode kernel (`runReferenceKernel`, `compareGrids`, `FRAGMENT_SHADER`), camera frame source (`watchFrames`, `FrameRateMeter`, `grantedSettings`), and profile ladder (`LADDER`, `ladderSchedule`, `lockedSchedule`, `LinkTracker`, `linkLabel`).
- `crosstalk.ts`: colour cross-talk kernels (`loadCrossTalkKernels`, `fitCrossTalkKernel`, `rescaleCrossTalkKernel`, `splitCrossTalkKernel`) wrapped by `@/packages/optical-transfer` without pulling in the modem shell.
- `gpu.ts`: WebGL 2 decode kernel (`createGpuKernel`, `createVerifiedGpuKernel`, `selfTestGpuKernel`, `GPU_FALLBACK_MESSAGES`), kept separate so root imports do not pull in GL code.
- `flag.ts`: lightweight `isOpticalModemEnabled()` build flag imported statically by pages without pulling the modem into a first load.

## Boundary rules

- Import only the root entry points above (`@/packages/optical-modem`, `@/packages/optical-modem/crosstalk`, `@/packages/optical-modem/gpu`, `@/packages/optical-modem/flag`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
