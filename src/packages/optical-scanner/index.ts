/**
 * Optical Detection Engine — Root Entry Point
 * Encapsulates off-thread Web Worker barcode decoding, polymorphic source extraction and the
 * headless Camera Scanner Engine behind a clean, high-level entry-point seam.
 */

export { scanSource as scan, loadImage, type LoadedImage } from './lib/sourceExtractor';

/** Size limits for uploaded images: bytes and declared pixels (#1160). */

export type { CameraScannerEngine, CameraScannerEngineConfig, CameraScannerEngineOptions, CameraScannerEngineEvents, CameraScannerEngineMetrics, CameraFrameSource, CameraFrameGrabber, CameraFramePixels, CameraScanResult, CameraCodeDetector } from './lib/cameraEngine';

export { classifyCameraError, type CameraErrorState, type CameraInfo, type CameraDevice, type CameraMediaDevices, type CameraSession, type CameraSessionConfig, type CameraSessionState, type CameraSessionStartOptions, type CameraVideoElement, type CameraVisibilitySource, type CameraFrameLoop } from './lib/cameraSession';

/** The camera-frame decoder: one bounded pass of our reader per frame, rotating strategies (#1096). */
export type { CameraDecodeStrategy } from './lib/decodeSync';

/** The platform's `BarcodeDetector`, first in the decoder chain (#1099). */
export type { NativeQrDetector } from './lib/nativeDetector';

/** Multi-frame confirmation and repeat hold for camera results (#1099). */
export type { ResultGate, ResultGateOptions } from './lib/resultGate';

/** Per-session frame staleness, as the shared scanner worker judges it (#1095). */
export type { StaleFrameGuard } from './lib/frameGuard';

export { type ScannerClock } from './lib/clock';

export {
  type ScannerWorkerFactory,
  type ScannerWorkerHandle,
  type ScannerWorkerHandlers,
} from './lib/workerRunner';

export type { ScanSource, ScanResult, ScanCorners, ScanPoint, ScanDecoder, ScanRegion, DecodedCode, ScanOptions, ScannerStatus, ScannerRequest, ScannerResponse } from './lib/contracts';
