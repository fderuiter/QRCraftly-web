# `optical-scanner` (`@/packages/optical-scanner`)

Off-thread QR code decoding for live camera streams and image files (photos and screenshots) with adaptive backpressure throttling and watchdog fault recovery. Delegates QR decoding to `@/packages/qr-decode` inside a dedicated Web Worker.

## Entry points

- `index.ts`: polymorphic `scan(source, options)` and `loadImage(file)` for files and images, headless `createCameraScannerEngine`, scanner contracts, and downscaling math.
- `client.ts`: thin React adapter hook (`useQrScanner`) over the Camera Session (`state`, `start`, `stop`, `videoRef`), the Camera Scanner Engine, and file drag-and-drop scanning.
- `scheduler.ts`: `AdaptiveFrameScheduler`, `DoubleBufferPool`, and `terminateScannerWorker` for shared file-scan worker teardown.
- `worker.ts`: dedicated background Web Worker decoding camera frames and EXIF-oriented image bitmaps.

## Boundary rules

- Import only the root entry points above (`@/packages/optical-scanner`, `@/packages/optical-scanner/client`, `@/packages/optical-scanner/scheduler`, `@/packages/optical-scanner/worker`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
