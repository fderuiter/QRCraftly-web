// Types only: `scripts/bench_scanner.ts` loads this file from other git refs, so it imports nothing
// at runtime. Callers pass in the reader (#1178).
import type { QrRead, QrReader } from '@/packages/qr-decode';
import type { DecodedCode, ScanCorners } from './contracts';

/** Converts a read into a {@link DecodedCode}. */
function toDecodedCode(code: QrRead): DecodedCode {
  const [topLeft, topRight, bottomRight, bottomLeft] = code.corners;
  const corners: ScanCorners = [
    { x: topLeft.x, y: topLeft.y },
    { x: topRight.x, y: topRight.y },
    { x: bottomRight.x, y: bottomRight.y },
    { x: bottomLeft.x, y: bottomLeft.y },
  ];
  return { text: code.text, bytes: code.bytes, corners };
}

/**
 * Decodes one image with every pass of our reader: local thresholds, then one threshold for the
 * whole image, then half size, each in both polarities. For one-shot images, not camera frames.
 * @param reader The QR reader, from `loadQrReader`.
 * @param data RGBA pixels.
 * @param width Frame width.
 * @param height Frame height.
 * @returns The decoded code (text, bytes and corners in the frame's pixels), or null.
 */
export function decodeRgbaCode(reader: QrReader, data: Uint8ClampedArray, width: number, height: number): DecodedCode | null {
  try {
    const [code] = reader.read(data, width, height, { inverted: true, global: true, half: true });
    return code ? toDecodedCode(code) : null;
  } catch {
    return null;
  }
}

/**
 * One camera-frame decode strategy. The camera loop sees a new frame every few tens of
 * milliseconds, so each frame gets exactly one reader pass and consecutive frames rotate
 * through the strategies (#1096):
 * - `centre`: the centre square of the frame (where the viewfinder reticle is) at native
 *   resolution, for small or distant codes;
 * - `frame`: the whole frame, downscaled to at most {@link FRAME_PASS_MAX_DIMENSION};
 * - `inverted`: the centre square again, looking for light-on-dark codes only.
 */
export type CameraDecodeStrategy = 'centre' | 'frame' | 'inverted';

/** The rotation: the centre crop every other frame, the whole frame and an inverted pass in between. */
const CAMERA_STRATEGIES: readonly CameraDecodeStrategy[] = ['centre', 'frame', 'centre', 'inverted'];
/** How many camera frames one rotation of the strategies takes. */
export const CAMERA_STRATEGY_COUNT = CAMERA_STRATEGIES.length;
/** Longest edge of the whole-frame passes. */
export const FRAME_PASS_MAX_DIMENSION = 800;
/**
 * Picks the strategy for a camera frame.
 * @param sequenceId The frame's sequence number within its scan session (1, 2, ...).
 * @returns The pass to run on that frame.
 */
export function cameraStrategyFor(sequenceId: number): CameraDecodeStrategy {
  const index = (((Math.floor(sequenceId) - 1) % CAMERA_STRATEGIES.length) + CAMERA_STRATEGIES.length) % CAMERA_STRATEGIES.length;
  return CAMERA_STRATEGIES[index];
}

/** Computes the centred square ROI for a non-square frame, or undefined if already square. */
function centreCropOf(width: number, height: number): { left: number; top: number; width: number; height: number } | undefined {
  const side = Math.min(width, height);
  if (side === width && side === height) return undefined;
  return {
    left: Math.floor((width - side) / 2),
    top: Math.floor((height - side) / 2),
    width: side,
    height: side,
  };
}

/**
 * Decodes one camera frame with a single reader pass (see {@link CameraDecodeStrategy}). Grainy
 * frames go in at full resolution: the reader's local thresholding copes with sensor noise, and
 * box-downscaling them (which jsQR needed) halves its read rate on noisy frames.
 * @param reader The QR reader, from `loadQrReader`.
 * @param data RGBA pixels.
 * @param width Frame width.
 * @param height Frame height.
 * @param strategy The strategy for this frame, from {@link cameraStrategyFor}.
 * @returns The decoded code (corners in the frame's pixels), or null.
 */
export function decodeCameraCode(
  reader: QrReader,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  strategy: CameraDecodeStrategy
): DecodedCode | null {
  try {
    const crop = strategy === 'frame' ? undefined : centreCropOf(width, height);
    const options =
      strategy === 'inverted'
        ? crop
          ? { invertedOnly: true, crop }
          : { invertedOnly: true }
        : strategy === 'frame'
          ? Math.max(width, height) > FRAME_PASS_MAX_DIMENSION
            ? { maxDimension: FRAME_PASS_MAX_DIMENSION }
            : undefined
          : crop
            ? { crop }
            : undefined;
    const [code] = reader.read(data, width, height, options);
    return code ? toDecodedCode(code) : null;
  } catch {
    return null;
  }
}

/**
 * Text-only form of {@link decodeCameraCode}.
 * @returns The decoded text, or null.
 * @internal
 */
export function decodeCameraFrame(
  reader: QrReader,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  strategy: CameraDecodeStrategy
): string | null {
  return decodeCameraCode(reader, data, width, height, strategy)?.text ?? null;
}

/**
 * Decodes raw RGBA pixel data on the calling thread (see {@link decodeRgbaCode}).
 */
export function decodeImageDataSync(
  reader: QrReader,
  imageData: ImageData | { data: Uint8ClampedArray },
  width: number,
  height: number
): DecodedCode | null {
  return decodeRgbaCode(reader, imageData.data, width, height);
}
