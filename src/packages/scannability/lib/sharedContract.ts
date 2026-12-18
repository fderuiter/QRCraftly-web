// Helper type to extract guarded type from a guard function
type GuardedType<T> = T extends (x: unknown) => x is infer U ? U : never;

/**
 * Reports whether an unknown value is a non-null, non-array object record.
 * @param value - Value to check.
 * @returns True when value is an object record.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Type-guard function for validating the Worker Request structure.
 */
export function isWorkerRequest(data: unknown): data is {
  imageData?: {
    data: Uint8ClampedArray;
    width?: number;
    height?: number;
  };
  imageBitmap?: ImageBitmap;
  buffer?: ArrayBuffer;
  sequenceId?: number;
  width: number;
  height: number;
  configId?: string | null;
  moduleCount?: number;
  quietZoneModules?: number;
  mode?: 'full' | 'digital';
} {
  if (!isRecord(data)) return false;
  if (data.imageData !== undefined) {
    if (!isRecord(data.imageData)) return false;
    if (!data.imageData.data || !(data.imageData.data instanceof Uint8ClampedArray)) return false;
  } else if (data.imageBitmap !== undefined) {
    if (typeof data.imageBitmap !== 'object' || data.imageBitmap === null) return false;
  } else {
    return false;
  }
  if (data.buffer !== undefined && data.buffer !== null && !(data.buffer instanceof ArrayBuffer)) return false;
  if (data.sequenceId !== undefined && typeof data.sequenceId !== 'number') return false;
  if (typeof data.width !== 'number' || isNaN(data.width) || data.width <= 0) return false;
  if (typeof data.height !== 'number' || isNaN(data.height) || data.height <= 0) return false;
  if (data.configId !== undefined && data.configId !== null && typeof data.configId !== 'string') return false;
  if (data.moduleCount !== undefined && data.moduleCount !== null && (typeof data.moduleCount !== 'number' || isNaN(data.moduleCount) || data.moduleCount <= 0)) return false;
  if (data.quietZoneModules !== undefined && data.quietZoneModules !== null && (typeof data.quietZoneModules !== 'number' || isNaN(data.quietZoneModules) || data.quietZoneModules < 0)) return false;
  if (data.mode !== undefined && data.mode !== 'full' && data.mode !== 'digital') return false;
  return true;
}

export type WorkerRequest = GuardedType<typeof isWorkerRequest>;

/**
 * Assertion function for Worker Request.
 */
export function assertWorkerRequest(data: unknown): asserts data is WorkerRequest {
  if (!isRecord(data)) {
    throw new Error('Worker request must be a non-null object');
  }
  if (data.imageData === undefined && data.imageBitmap === undefined) {
    throw new Error('Worker request must contain an imageData object');
  }
  if (data.imageData !== undefined) {
    if (!isRecord(data.imageData)) {
      throw new Error('Worker request must contain an imageData object');
    }
    if (!data.imageData.data || !(data.imageData.data instanceof Uint8ClampedArray)) {
      throw new Error('Worker request imageData.data must be a Uint8ClampedArray');
    }
  } else if (data.imageBitmap !== undefined) {
    if (typeof data.imageBitmap !== 'object' || data.imageBitmap === null) {
      throw new Error('Worker request must contain a valid imageBitmap');
    }
  }
  if (data.buffer !== undefined && data.buffer !== null && !(data.buffer instanceof ArrayBuffer)) {
    throw new Error('Worker request buffer must be an ArrayBuffer');
  }
  if (data.sequenceId !== undefined && typeof data.sequenceId !== 'number') {
    throw new Error('Worker request sequenceId must be a number');
  }
  if (typeof data.width !== 'number' || isNaN(data.width) || data.width <= 0) {
    throw new Error('Worker request width must be a positive number');
  }
  if (typeof data.height !== 'number' || isNaN(data.height) || data.height <= 0) {
    throw new Error('Worker request height must be a positive number');
  }
  if (data.configId !== undefined && data.configId !== null && typeof data.configId !== 'string') {
    throw new Error('Worker request configId must be a string');
  }
  if (data.moduleCount !== undefined && data.moduleCount !== null && (typeof data.moduleCount !== 'number' || isNaN(data.moduleCount) || data.moduleCount <= 0)) {
    throw new Error('Worker request moduleCount must be a positive number');
  }
  if (data.quietZoneModules !== undefined && data.quietZoneModules !== null && (typeof data.quietZoneModules !== 'number' || isNaN(data.quietZoneModules) || data.quietZoneModules < 0)) {
    throw new Error('Worker request quietZoneModules must be a non-negative number');
  }
  if (data.mode !== undefined && data.mode !== 'full' && data.mode !== 'digital') {
    throw new Error("Worker request mode must be 'full' or 'digital'");
  }
}

/**
 * Type-guard function for validating the Worker Response structure.
 */
export function isWorkerResponse(data: unknown): data is {
  dropped: true;
  configId: string;
} | {
  retryWithImageData: true;
  configId: string;
  imageBitmap?: ImageBitmap;
} | {
  success: boolean;
  physicalReady: boolean;
  dropped?: false;
  error?: string | null;
  configId?: string | null;
  localContrastViolations?: number;
  minLocalContrast?: number;
  sequenceId?: number;
  buffer?: ArrayBuffer;
} {
  if (!isRecord(data)) return false;
  if (data.dropped === true) {
    return typeof data.configId === 'string';
  }
  if (data.retryWithImageData === true) {
    return typeof data.configId === 'string' && (data.imageBitmap === undefined || (typeof data.imageBitmap === 'object' && data.imageBitmap !== null));
  }
  if (typeof data.success !== 'boolean') return false;
  if (typeof data.physicalReady !== 'boolean') return false;
  if (data.error !== undefined && data.error !== null && typeof data.error !== 'string') return false;
  if (data.configId !== undefined && data.configId !== null && typeof data.configId !== 'string') return false;
  if (data.localContrastViolations !== undefined && data.localContrastViolations !== null && (typeof data.localContrastViolations !== 'number' || isNaN(data.localContrastViolations))) return false;
  if (data.minLocalContrast !== undefined && data.minLocalContrast !== null && (typeof data.minLocalContrast !== 'number' || isNaN(data.minLocalContrast))) return false;
  if (data.sequenceId !== undefined && typeof data.sequenceId !== 'number') return false;
  if (data.buffer !== undefined && data.buffer !== null && !(data.buffer instanceof ArrayBuffer)) return false;
  return true;
}

export type WorkerResponse = GuardedType<typeof isWorkerResponse>;

/**
 * Assertion function for Worker Response.
 */
export function assertWorkerResponse(data: unknown): asserts data is WorkerResponse {
  if (!isRecord(data)) {
    throw new Error('Worker response must be a non-null object');
  }
  if (data.dropped === true) {
    if (typeof data.configId !== 'string') {
      throw new Error('Dropped worker response configId must be a string');
    }
    return;
  }
  if (data.retryWithImageData === true) {
    if (typeof data.configId !== 'string') {
      throw new Error('Image-data retry response configId must be a string');
    }
    return;
  }
  if (typeof data.success !== 'boolean') {
    throw new Error('Worker response success must be a boolean');
  }
  if (typeof data.physicalReady !== 'boolean') {
    throw new Error('Worker response physicalReady must be a boolean');
  }
  if (data.error !== undefined && data.error !== null && typeof data.error !== 'string') {
    throw new Error('Worker response error must be a string');
  }
  if (data.configId !== undefined && data.configId !== null && typeof data.configId !== 'string') {
    throw new Error('Worker response configId must be a string');
  }
  if (data.localContrastViolations !== undefined && data.localContrastViolations !== null && (typeof data.localContrastViolations !== 'number' || isNaN(data.localContrastViolations))) {
    throw new Error('Worker response localContrastViolations must be a number');
  }
  if (data.minLocalContrast !== undefined && data.minLocalContrast !== null && (typeof data.minLocalContrast !== 'number' || isNaN(data.minLocalContrast))) {
    throw new Error('Worker response minLocalContrast must be a number');
  }
  if (data.sequenceId !== undefined && typeof data.sequenceId !== 'number') {
    throw new Error('Worker response sequenceId must be a number');
  }
  if (data.buffer !== undefined && data.buffer !== null && !(data.buffer instanceof ArrayBuffer)) {
    throw new Error('Worker response buffer must be an ArrayBuffer');
  }
}

