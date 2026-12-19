// Types only: `scripts/bench_scanner.ts` loads this file from other git refs, so it imports nothing
// at runtime. Callers pass in the reader (#1178).
import type { QrRead, QrReader } from '@/packages/qr-decode';
import type { DecodedCode, ScanCorners } from './contracts';

/** Maps a point of a transformed image back to the frame it was cut from. */
interface Transform {
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
}

const IDENTITY: Transform = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 };

/** Converts a read into a {@link DecodedCode}, its corners mapped through `transform`. */
function toDecodedCode(code: QrRead, transform: Transform = IDENTITY): DecodedCode {
  const map = ({ x, y }: { x: number; y: number }) => ({
    x: transform.offsetX + x * transform.scaleX,
    y: transform.offsetY + y * transform.scaleY,
  });
  const [topLeft, topRight, bottomRight, bottomLeft] = code.corners;
  const corners: ScanCorners = [map(topLeft), map(topRight), map(bottomRight), map(bottomLeft)];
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

/** Copies the centred square of an RGBA frame and says where it was cut from. */
function cropCentre(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { data: Uint8ClampedArray; width: number; height: number; left: number; top: number } {
  const side = Math.min(width, height);
  if (side === width && side === height) return { data, width, height, left: 0, top: 0 };
  const left = Math.floor((width - side) / 2);
  const top = Math.floor((height - side) / 2);
  const out = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) {
    const from = ((top + y) * width + left) * 4;
    out.set(data.subarray(from, from + side * 4), y * side * 4);
  }
  return { data: out, width: side, height: side, left, top };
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
    const cut = strategy === 'frame' ? { data, width, height, left: 0, top: 0 } : cropCentre(data, width, height);
    const options =
      strategy === 'inverted'
        ? { invertedOnly: true }
        : strategy === 'frame' && Math.max(cut.width, cut.height) > FRAME_PASS_MAX_DIMENSION
          ? { maxDimension: FRAME_PASS_MAX_DIMENSION }
          : undefined;
    const [code] = reader.read(cut.data, cut.width, cut.height, options);
    if (!code) return null;
    return toDecodedCode(code, { offsetX: cut.left, offsetY: cut.top, scaleX: 1, scaleY: 1 });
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
