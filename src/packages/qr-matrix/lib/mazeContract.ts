import type { QRConfig } from '@/packages/core/types';
import type { MazeData } from './maze';

export interface MazeWorkerRequest {
  size: number;
  matrix: Uint8Array;
  config: QRConfig;
  sequenceId: number;
}

export interface MazeWorkerResponse {
  status: 'success' | 'error';
  sequenceId: number;
  mazeData?: MazeData;
  error?: string;
}

/**
 * Reports whether an unknown value is a non-null, non-array object record.
 * @param value - Value to check.
 * @returns True when value is an object record.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Type-guard function for validating the Maze Worker Request structure.
 */
export function isMazeWorkerRequest(data: unknown): data is MazeWorkerRequest {
  if (!isRecord(data)) return false;
  if (typeof data.size !== 'number' || isNaN(data.size) || data.size <= 0) return false;
  if (!(data.matrix instanceof Uint8Array)) return false;
  if (typeof data.config !== 'object' || data.config === null) return false;
  if (typeof data.sequenceId !== 'number') return false;
  return true;
}

/**
 * Assertion function for Maze Worker Request.
 */
export function assertMazeWorkerRequest(data: unknown): asserts data is MazeWorkerRequest {
  if (!isMazeWorkerRequest(data)) {
    throw new Error('Invalid MazeWorkerRequest structure received by worker');
  }
}

/**
 * Type-guard function for validating the Maze Worker Response structure.
 */
export function isMazeWorkerResponse(data: unknown): data is MazeWorkerResponse {
  if (!isRecord(data)) return false;
  if (data.status !== 'success' && data.status !== 'error') return false;
  if (typeof data.sequenceId !== 'number') return false;
  if (data.mazeData !== undefined) {
    if (!isRecord(data.mazeData)) return false;
    if (!Array.isArray(data.mazeData.nodes)) return false;
    if (!Array.isArray(data.mazeData.edges)) return false;
    if (!Array.isArray(data.mazeData.solution)) return false;
  }
  if (data.error !== undefined && typeof data.error !== 'string') return false;
  return true;
}

/**
 * Assertion function for Maze Worker Response.
 */
export function assertMazeWorkerResponse(data: unknown): asserts data is MazeWorkerResponse {
  if (!isMazeWorkerResponse(data)) {
    throw new Error('Invalid MazeWorkerResponse structure received by host');
  }
}
