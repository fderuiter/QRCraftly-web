/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import type { RenderSurface } from './surface';

interface Point {
  x: number;
  y: number;
}

export type Contour = Point[];

interface UnitContours {
  /** Flat [x0, y0, x1, y1, ...] vertex coordinates in unit module space (0..moduleCount). */
  coords: Float64Array;
  /** Number of vertices in each closed, simplified contour loop. */
  lengths: Uint32Array;
}

interface CachedFluidPaths {
  /**
   * Compact flat curve buffer in unit module coordinates.
   * Each corner stores 7 floats: [ax, ay, cpx, cpy, bx, by, unitSafeR].
   */
  data: Float32Array;
  /** Number of corners in each contour loop. */
  contourLengths: Uint32Array;
}

/** @internal */
export interface FluidCacheStats {
  size: number;
  hits: number;
  misses: number;
}

const BRIDGE_TL_BR = 1;
const BRIDGE_TR_BL = 2;

// Bridge half-waist offset in unit module coordinates (waist width = 2 * w * cellSize ~ 0.28 cellSize)
const BRIDGE_WAIST_OFFSET = 0.14;

// Unit-space corner radii: pill corner (exterior convex) and meniscus corner (interior concave)
const UNIT_OUTER_R = 0.5;
const UNIT_INNER_R = 0.25;

// Floats stored per corner in CachedFluidPaths.data: [ax, ay, cpx, cpy, bx, by, unitSafeR]
const CURVE_STRIDE = 7;

// Micro-cache for unit-space fluid paths keyed by (activeGrid FNV-1a hash, moduleCount)
const fluidPathCache = new Map<number, CachedFluidPaths>();
const MAX_CACHE_ENTRIES = 50;
let cacheHits = 0;
let cacheMisses = 0;

/**
 * Clears the fluid contour cache.
 * @internal
 */
export function clearFluidCache(): void {
  fluidPathCache.clear();
  cacheHits = 0;
  cacheMisses = 0;
}

/**
 * Returns fluid path cache hit/miss statistics for tests and diagnostics.
 * @internal
 */
export function getFluidCacheStats(): FluidCacheStats {
  return {
    size: fluidPathCache.size,
    hits: cacheHits,
    misses: cacheMisses,
  };
}

/**
 * Determines if a module coordinate lies inside any of the three 7x7 Finder Patterns.
 *
 * @param r Row coordinate in QR grid.
 * @param c Column coordinate in QR grid.
 * @param moduleCount Total number of modules along one dimension.
 * @returns True if inside a finder pattern, false otherwise.
 */
export function isFinderPattern(r: number, c: number, moduleCount: number): boolean {
  if (r < 7 && c < 7) return true; // Top-Left
  if (r < 7 && c >= moduleCount - 7) return true; // Top-Right
  if (r >= moduleCount - 7 && c < 7) return true; // Bottom-Left
  return false;
}

/**
 * Checks if a cell is protected from fluid bleeding/bridging (finder eye or separator buffer).
 */
export function isFinderProtected(r: number, c: number, moduleCount: number): boolean {
  if (r < 8 && c < 8) return true;
  if (r < 8 && c >= moduleCount - 8) return true;
  if (r >= moduleCount - 8 && c < 8) return true;
  return false;
}

/**
 * Generates a deterministic dimension-independent cache key for the active module grid.
 * Combines the 32-bit FNV-1a hash of `activeGrid` with `moduleCount` into a safe integer.
 */
function getCacheKey(activeGrid: Uint8Array, moduleCount: number): number {
  let hash = 2166136261 >>> 0;
  const len = activeGrid.length;
  if ((activeGrid.byteOffset & 3) === 0) {
    const wordCount = len >>> 2;
    const u32 = new Uint32Array(activeGrid.buffer, activeGrid.byteOffset, wordCount);
    for (let i = 0; i < wordCount; i++) {
      hash ^= u32[i];
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    for (let i = wordCount << 2; i < len; i++) {
      hash ^= activeGrid[i];
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  } else {
    for (let i = 0; i < len; i++) {
      hash ^= activeGrid[i];
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  }
  return hash * 65536 + moduleCount;
}

/**
 * Computes half-plane turn rank in (0, 2π] without calling Math.atan2:
 *   0: right turn (cross > 0), turnAngle in (0, π)
 *   1: 180-deg reversal (cross === 0, dot < 0), turnAngle === π
 *   2: left turn (cross < 0), turnAngle in (π, 2π)
 *   3: straight ahead (cross === 0, dot > 0), turnAngle === 2π
 */
function getTurnRank(inDx: number, inDy: number, outDx: number, outDy: number): number {
  const cross = inDx * outDy - inDy * outDx;
  if (cross > 0) return 0;
  if (cross < 0) return 2;
  const dot = inDx * outDx + inDy * outDy;
  return dot < 0 ? 1 : 3;
}

/**
 * Extracts closed, collinear-simplified perimeter contour loops in unit module coordinates (0..moduleCount).
 * Uses flat typed arrays throughout to avoid string-keyed maps, heap Point/Segment objects, and Math.atan2.
 */
function extractUnitFluidContours(activeGrid: Uint8Array, moduleCount: number): UnitContours {
  if (moduleCount <= 0) {
    return { coords: new Float64Array(0), lengths: new Uint32Array(0) };
  }

  // 1. Detect diagonal bridges across 2x2 intersections into a flat Uint8Array + compact coordinate list
  const bridgeStride = moduleCount + 1;
  const bridgeGrid = new Uint8Array(bridgeStride * bridgeStride);
  const maxBridges = moduleCount > 1 ? (moduleCount - 1) * (moduleCount - 1) : 0;
  const bridgeCoords = new Int32Array(maxBridges);
  let bridgeCount = 0;

  for (let r = 1; r < moduleCount; r++) {
    const prevRowOffset = (r - 1) * moduleCount;
    const rowOffset = r * moduleCount;
    const bridgeRowOffset = r * bridgeStride;

    for (let c = 1; c < moduleCount; c++) {
      const tl = activeGrid[prevRowOffset + c - 1] === 1;
      const tr = activeGrid[prevRowOffset + c] === 1;
      const bl = activeGrid[rowOffset + c - 1] === 1;
      const br = activeGrid[rowOffset + c] === 1;

      if (tl === br && tr === bl && tl !== tr) {
        // Skip bridging if crossing into finder protected zone
        if (
          isFinderProtected(r - 1, c - 1, moduleCount) ||
          isFinderProtected(r - 1, c, moduleCount) ||
          isFinderProtected(r, c - 1, moduleCount) ||
          isFinderProtected(r, c, moduleCount)
        ) {
          continue;
        }

        bridgeGrid[bridgeRowOffset + c] = tl ? BRIDGE_TL_BR : BRIDGE_TR_BL;
        bridgeCoords[bridgeCount++] = (r << 16) | c;
      }
    }
  }

  // 2. Build dense half-grid + bridge-waist directed adjacency buffers
  // Every half-grid vertex (hx, hy) represents unit coordinate (hx * 0.5, hy * 0.5).
  // Every vertex in the boundary graph has out-degree <= 2.
  const halfStride = moduleCount * 2 + 1;
  const halfVertexCount = halfStride * halfStride;
  const totalVertices = halfVertexCount + bridgeCount * 2;

  const outCount = new Uint8Array(totalVertices);
  const outNext = new Int32Array(totalVertices * 2);
  const waistX = new Float64Array(bridgeCount * 2);
  const waistY = new Float64Array(bridgeCount * 2);
  let edgeCount = 0;

  const addEdge = (u: number, v: number): void => {
    const deg = outCount[u];
    outNext[u * 2 + deg] = v;
    outCount[u] = deg + 1;
    edgeCount++;
  };

  for (let r = 0; r < moduleCount; r++) {
    const rowOffset = r * moduleCount;
    const prevRowOffset = rowOffset - moduleCount;
    const nextRowOffset = rowOffset + moduleCount;
    const bridgeRow = r * bridgeStride;
    const bridgeNextRow = bridgeRow + bridgeStride;

    const hyTop = r * 2;
    const hyMid = hyTop + 1;
    const hyBot = hyTop + 2;
    const halfRowTop = hyTop * halfStride;
    const halfRowMid = hyMid * halfStride;
    const halfRowBot = hyBot * halfStride;

    for (let c = 0; c < moduleCount; c++) {
      if (activeGrid[rowOffset + c] !== 1) continue;

      const hxLeft = c * 2;
      const hxMid = hxLeft + 1;
      const hxRight = hxLeft + 2;

      const bTL = bridgeGrid[bridgeRow + c];
      const bTR = bridgeGrid[bridgeRow + c + 1];
      const bBL = bridgeGrid[bridgeNextRow + c];
      const bBR = bridgeGrid[bridgeNextRow + c + 1];

      // Top Edge: from (c, r) to (c + 1, r)
      if (r === 0 || activeGrid[prevRowOffset + c] !== 1) {
        const hxStart = bTL === BRIDGE_TL_BR ? hxMid : hxLeft;
        const hxEnd = bTR === BRIDGE_TR_BL ? hxMid : hxRight;
        addEdge(halfRowTop + hxStart, halfRowTop + hxEnd);
      }

      // Right Edge: from (c + 1, r) to (c + 1, r + 1)
      if (c === moduleCount - 1 || activeGrid[rowOffset + c + 1] !== 1) {
        const startRow = bTR === BRIDGE_TR_BL ? halfRowMid : halfRowTop;
        const endRow = bBR === BRIDGE_TL_BR ? halfRowMid : halfRowBot;
        addEdge(startRow + hxRight, endRow + hxRight);
      }

      // Bottom Edge: from (c + 1, r + 1) to (c, r + 1)
      if (r === moduleCount - 1 || activeGrid[nextRowOffset + c] !== 1) {
        const hxStart = bBR === BRIDGE_TL_BR ? hxMid : hxRight;
        const hxEnd = bBL === BRIDGE_TR_BL ? hxMid : hxLeft;
        addEdge(halfRowBot + hxStart, halfRowBot + hxEnd);
      }

      // Left Edge: from (c, r + 1) to (c, r)
      if (c === 0 || activeGrid[rowOffset + c - 1] !== 1) {
        const startRow = bBL === BRIDGE_TR_BL ? halfRowMid : halfRowBot;
        const endRow = bTL === BRIDGE_TL_BR ? halfRowMid : halfRowTop;
        addEdge(startRow + hxLeft, endRow + hxLeft);
      }
    }
  }

  // 3. Add diagonal bridge neck crossover segments
  const w = BRIDGE_WAIST_OFFSET;
  for (let i = 0; i < bridgeCount; i++) {
    const packed = bridgeCoords[i];
    const r = packed >>> 16;
    const c = packed & 0xffff;
    const bridgeType = bridgeGrid[r * bridgeStride + c];

    const hx = c * 2;
    const hy = r * 2;
    const vTop = (hy - 1) * halfStride + hx;
    const vRight = hy * halfStride + (hx + 1);
    const vBottom = (hy + 1) * halfStride + hx;
    const vLeft = hy * halfStride + (hx - 1);

    const wIdx0 = i * 2;
    const wIdx1 = wIdx0 + 1;
    const wVert0 = halfVertexCount + wIdx0;
    const wVert1 = halfVertexCount + wIdx1;

    if (bridgeType === BRIDGE_TL_BR) {
      // Crossover 1 (TR side): (c, r - 0.5) -> (c + w, r - w) -> (c + 0.5, r)
      waistX[wIdx0] = c + w;
      waistY[wIdx0] = r - w;
      addEdge(vTop, wVert0);
      addEdge(wVert0, vRight);

      // Crossover 2 (BL side): (c, r + 0.5) -> (c - w, r + w) -> (c - 0.5, r)
      waistX[wIdx1] = c - w;
      waistY[wIdx1] = r + w;
      addEdge(vBottom, wVert1);
      addEdge(wVert1, vLeft);
    } else {
      // Crossover 1 (BR side): (c + 0.5, r) -> (c + w, r + w) -> (c, r + 0.5)
      waistX[wIdx0] = c + w;
      waistY[wIdx0] = r + w;
      addEdge(vRight, wVert0);
      addEdge(wVert0, vBottom);

      // Crossover 2 (TL side): (c - 0.5, r) -> (c - w, r - w) -> (c, r - 0.5)
      waistX[wIdx1] = c - w;
      waistY[wIdx1] = r - w;
      addEdge(vLeft, wVert1);
      addEdge(wVert1, vTop);
    }
  }

  if (edgeCount === 0) {
    return { coords: new Float64Array(0), lengths: new Uint32Array(0) };
  }

  // 4. Assemble directed edges into closed loops without Math.atan2
  const outUsed = new Uint8Array(totalVertices * 2);
  const loopVerts = new Int32Array(edgeCount);
  const loopX = new Float64Array(edgeCount);
  const loopY = new Float64Array(edgeCount);

  const coords = new Float64Array(edgeCount * 2);
  let coordCount = 0;
  const lengths = new Uint32Array(Math.floor(edgeCount / 3) + 1);
  let contourCount = 0;

  const getVertexX = (v: number): number =>
    v < halfVertexCount ? (v % halfStride) * 0.5 : waistX[v - halfVertexCount];
  const getVertexY = (v: number): number =>
    v < halfVertexCount ? ((v / halfStride) | 0) * 0.5 : waistY[v - halfVertexCount];

  for (let startV = 0; startV < totalVertices; startV++) {
    const startDeg = outCount[startV];
    if (startDeg === 0) continue;

    for (let slot = 0; slot < startDeg; slot++) {
      const firstEdge = startV * 2 + slot;
      if (outUsed[firstEdge] !== 0) continue;

      let loopLen = 0;
      let currV = startV;
      let currEdge = firstEdge;

      while (currEdge !== -1 && outUsed[currEdge] === 0) {
        outUsed[currEdge] = 1;
        loopVerts[loopLen++] = currV;

        const prevV = currV;
        currV = outNext[currEdge];

        const nextDeg = outCount[currV];
        if (nextDeg === 0) {
          currEdge = -1;
        } else if (nextDeg === 1) {
          const e0 = currV * 2;
          currEdge = outUsed[e0] === 0 ? e0 : -1;
        } else {
          const e0 = currV * 2;
          const e1 = e0 + 1;
          const u0 = outUsed[e0];
          const u1 = outUsed[e1];

          if (u0 !== 0 && u1 !== 0) {
            currEdge = -1;
          } else if (u0 !== 0) {
            currEdge = e1;
          } else if (u1 !== 0) {
            currEdge = e0;
          } else {
            // Degree-2 corner with two unused outgoing candidates: pick smallest positive turn via cross product
            const cx = getVertexX(currV);
            const cy = getVertexY(currV);
            const inDx = cx - getVertexX(prevV);
            const inDy = cy - getVertexY(prevV);

            const t0 = outNext[e0];
            const out0x = getVertexX(t0) - cx;
            const out0y = getVertexY(t0) - cy;

            const t1 = outNext[e1];
            const out1x = getVertexX(t1) - cx;
            const out1y = getVertexY(t1) - cy;

            const r0 = getTurnRank(inDx, inDy, out0x, out0y);
            const r1 = getTurnRank(inDx, inDy, out1x, out1y);
            if (r0 !== r1) {
              currEdge = r0 < r1 ? e0 : e1;
            } else {
              currEdge = out0x * out1y - out0y * out1x > 0 ? e0 : e1;
            }
          }
        }
      }

      // Assert loop closure: the last segment's endpoint must cycle back to startV
      if (loopLen >= 3 && currV === startV) {
        for (let i = 0; i < loopLen; i++) {
          const v = loopVerts[i];
          if (v < halfVertexCount) {
            const hx = v % halfStride;
            loopX[i] = hx * 0.5;
            loopY[i] = ((v - hx) / halfStride) * 0.5;
          } else {
            const wi = v - halfVertexCount;
            loopX[i] = waistX[wi];
            loopY[i] = waistY[wi];
          }
        }

        // Simplify consecutive collinear points along straight lines
        const startCoord = coordCount;
        let simplifiedLen = 0;
        for (let i = 0; i < loopLen; i++) {
          const prevIdx = i === 0 ? loopLen - 1 : i - 1;
          const nextIdx = i + 1 === loopLen ? 0 : i + 1;

          const cx = loopX[i];
          const cy = loopY[i];
          const v1x = cx - loopX[prevIdx];
          const v1y = cy - loopY[prevIdx];
          const v2x = loopX[nextIdx] - cx;
          const v2y = loopY[nextIdx] - cy;

          const cross = v1x * v2y - v1y * v2x;
          const dot = v1x * v2x + v1y * v2y;

          if (Math.abs(cross) < 1e-4 && dot > 0) {
            continue;
          }
          coords[coordCount++] = cx;
          coords[coordCount++] = cy;
          simplifiedLen++;
        }

        if (simplifiedLen >= 3) {
          lengths[contourCount++] = simplifiedLen;
        } else {
          coordCount = startCoord;
        }
      }
    }
  }

  return {
    coords: coords.subarray(0, coordCount),
    lengths: lengths.subarray(0, contourCount),
  };
}

/**
 * Extracts unified perimeter contour loops for active modules, incorporating calibrated diagonal neck bridges.
 *
 * @publicApi
 * @param activeGrid 1D binary array of length moduleCount * moduleCount (1 = active, 0 = inactive).
 * @param moduleCount Module dimension of the QR code.
 * @param drawX Physical X offset for canvas drawing.
 * @param drawY Physical Y offset for canvas drawing.
 * @param cellSize Physical pixel width/height of a single QR module.
 * @returns Array of closed polygon contours in physical pixel coordinates.
 */
export function extractFluidContours(
  activeGrid: Uint8Array,
  moduleCount: number,
  drawX: number,
  drawY: number,
  cellSize: number
): Contour[] {
  const { coords, lengths } = extractUnitFluidContours(activeGrid, moduleCount);
  const contours: Contour[] = [];
  let offset = 0;

  for (let p = 0; p < lengths.length; p++) {
    const n = lengths[p];
    const loop: Point[] = new Array(n);
    for (let i = 0; i < n; i++) {
      loop[i] = {
        x: drawX + coords[offset] * cellSize,
        y: drawY + coords[offset + 1] * cellSize,
      };
      offset += 2;
    }
    contours.push(loop);
  }

  return contours;
}

/**
 * Pre-computes smooth unit-space Bezier curve parameters for all contours into a flat Float32Array buffer.
 */
function buildFluidContourPaths(unitContours: UnitContours): CachedFluidPaths {
  const { coords, lengths } = unitContours;
  const contourCount = lengths.length;
  if (contourCount === 0) {
    return { data: new Float32Array(0), contourLengths: new Uint32Array(0) };
  }

  let totalCorners = 0;
  for (let p = 0; p < contourCount; p++) {
    totalCorners += lengths[p];
  }

  const data = new Float32Array(totalCorners * CURVE_STRIDE);
  const contourLengths = new Uint32Array(contourCount);
  let validContours = 0;
  let coordBase = 0;
  let dataBase = 0;

  for (let p = 0; p < contourCount; p++) {
    const n = lengths[p];
    if (n < 3) {
      coordBase += n * 2;
      continue;
    }

    // Signed shoelace area in unit coordinates
    let area = 0;
    for (let i = 0; i < n; i++) {
      const i2 = coordBase + i * 2;
      const next2 = coordBase + (i + 1 === n ? 0 : (i + 1) * 2);
      area += coords[i2] * coords[next2 + 1] - coords[next2] * coords[i2 + 1];
    }
    const isClockwise = area > 0;

    // Emit corners in drawing order: corner 1..n-1 followed by corner 0 (so corner 0 is at the last slot)
    for (let i = 0; i < n; i++) {
      const prevIdx = i === 0 ? n - 1 : i - 1;
      const nextIdx = i + 1 === n ? 0 : i + 1;

      const prev2 = coordBase + prevIdx * 2;
      const curr2 = coordBase + i * 2;
      const next2 = coordBase + nextIdx * 2;

      const cx = coords[curr2];
      const cy = coords[curr2 + 1];
      const v1x = cx - coords[prev2];
      const v1y = cy - coords[prev2 + 1];
      const len1 = Math.hypot(v1x, v1y);

      const v2x = coords[next2] - cx;
      const v2y = coords[next2 + 1] - cy;
      const len2 = Math.hypot(v2x, v2y);

      const slot = i === 0 ? n - 1 : i - 1;
      const out = dataBase + slot * CURVE_STRIDE;

      let unitSafeR = 0;
      let d1x = 0;
      let d1y = 0;
      let d2x = 0;
      let d2y = 0;

      if (len1 >= 1e-5 && len2 >= 1e-5) {
        d1x = v1x / len1;
        d1y = v1y / len1;
        d2x = v2x / len2;
        d2y = v2y / len2;

        // 2D cross product: positive = right turn, negative = left turn
        const cross = d1x * d2y - d1y * d2x;

        let targetR: number;
        if (isClockwise) {
          // Clockwise: right turns are exterior convex, left turns are interior concave
          targetR = cross > 0.05 ? UNIT_OUTER_R : cross < -0.05 ? UNIT_INNER_R : 0;
        } else {
          // Counter-clockwise (hole): left turns are exterior to hole, right turns are interior
          targetR = cross < -0.05 ? UNIT_OUTER_R : cross > 0.05 ? UNIT_INNER_R : 0;
        }

        unitSafeR = Math.min(targetR, len1 * 0.5, len2 * 0.5);
      }

      if (unitSafeR === 0) {
        data[out] = cx;
        data[out + 1] = cy;
        data[out + 2] = cx;
        data[out + 3] = cy;
        data[out + 4] = cx;
        data[out + 5] = cy;
        data[out + 6] = 0;
      } else {
        data[out] = cx - d1x * unitSafeR;
        data[out + 1] = cy - d1y * unitSafeR;
        data[out + 2] = cx;
        data[out + 3] = cy;
        data[out + 4] = cx + d2x * unitSafeR;
        data[out + 5] = cy + d2y * unitSafeR;
        data[out + 6] = unitSafeR;
      }
    }

    contourLengths[validContours++] = n;
    coordBase += n * 2;
    dataBase += n * CURVE_STRIDE;
  }

  return {
    data: dataBase === data.length ? data : data.subarray(0, dataBase),
    contourLengths:
      validContours === contourCount ? contourLengths : contourLengths.subarray(0, validContours),
  };
}

/**
 * Executes precomputed unit-space fluid paths onto the render surface by applying
 * direct coordinate transforms (`drawX + x * cellSize`, `drawY + y * cellSize`).
 */
function drawFluidPaths(
  ctx: RenderSurface,
  cached: CachedFluidPaths,
  drawX: number,
  drawY: number,
  cellSize: number
): void {
  const { data, contourLengths } = cached;
  let offset = 0;

  for (let p = 0; p < contourLengths.length; p++) {
    const len = contourLengths[p];
    // Corner 0 is stored at the last slot of the contour
    const lastBase = offset + (len - 1) * CURVE_STRIDE;
    if (data[lastBase + 6] * cellSize < 0.5) {
      ctx.moveTo(
        drawX + data[lastBase + 2] * cellSize,
        drawY + data[lastBase + 3] * cellSize
      );
    } else {
      ctx.moveTo(
        drawX + data[lastBase + 4] * cellSize,
        drawY + data[lastBase + 5] * cellSize
      );
    }

    for (let i = 0; i < len; i++) {
      const base = offset + i * CURVE_STRIDE;
      const cpx = drawX + data[base + 2] * cellSize;
      const cpy = drawY + data[base + 3] * cellSize;
      if (data[base + 6] * cellSize < 0.5) {
        ctx.lineTo(cpx, cpy);
      } else {
        ctx.lineTo(drawX + data[base] * cellSize, drawY + data[base + 1] * cellSize);
        ctx.quadraticCurveTo(
          cpx,
          cpy,
          drawX + data[base + 4] * cellSize,
          drawY + data[base + 5] * cellSize
        );
      }
    }

    ctx.closePath();
    offset += len * CURVE_STRIDE;
  }
}

/**
 * Main entrypoint to render fluid connected QR modules onto a canvas context.
 *
 * @param ctx 2D Canvas context or SvgContext.
 * @param activeGrid 1D binary array of active modules for the current color pass.
 * @param drawX Left drawing offset.
 * @param drawY Top drawing offset.
 * @param cellSize Physical size of one module.
 * @param moduleCount Module count along one dimension.
 */
export function renderFluidModules(
  ctx: RenderSurface,
  activeGrid: Uint8Array,
  drawX: number,
  drawY: number,
  cellSize: number,
  moduleCount: number
): void {
  const cacheKey = getCacheKey(activeGrid, moduleCount);
  let paths = fluidPathCache.get(cacheKey);

  if (paths) {
    cacheHits++;
  } else {
    cacheMisses++;
    const unitContours = extractUnitFluidContours(activeGrid, moduleCount);
    paths = buildFluidContourPaths(unitContours);
    if (fluidPathCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = fluidPathCache.keys().next().value;
      if (oldestKey !== undefined) fluidPathCache.delete(oldestKey);
    }
    fluidPathCache.set(cacheKey, paths);
  }

  drawFluidPaths(ctx, paths, drawX, drawY, cellSize);
}
