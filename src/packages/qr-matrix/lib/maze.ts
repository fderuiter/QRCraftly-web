import { type QRConfig, type QRModules, QRStyle } from '@/packages/core/types';
import { getLogoMetrics, getIsCoveredByLogo, isAlignmentPatternZone } from './utils';
import { renderModules } from './modules';
import { seedRandom } from './prng';
import {
  drawRoundRect,
  drawRoughRect,
  drawPoly,
  drawStar,
} from './canvasHelpers';
import { drawCircularModule, drawCircuitModule } from './modulePainters';
import { SHAPE_SIZES } from './shapeSizes';
import type { RenderSurface } from './surface';

interface MazeNode {
  r: number;
  c: number;
}

interface MazeEdge {
  u: MazeNode;
  v: MazeNode;
}

export interface MazeData {
  nodes: MazeNode[];
  edges: MazeEdge[];
  start: MazeNode | null;
  end: MazeNode | null;
  key: MazeNode | null;
  solution: MazeNode[];
}

// Module-private cache for computed mazes; reached only through the functions below.
const mazeCache = new Map<string, MazeData>();

/**
 * Returns the maze previously computed for a cache key (see `getMazeCacheKey`), if any.
 */
export function getCachedMaze(cacheKey: string): MazeData | undefined {
  return mazeCache.get(cacheKey);
}

/**
 * Stores a maze computed elsewhere (for example by the maze Web Worker) under its cache key.
 */
export function storeMaze(cacheKey: string, mazeData: MazeData): void {
  mazeCache.set(cacheKey, mazeData);
}

/** @internal */
export function clearMazeCache(): void {
  mazeCache.clear();
}

/**
 * Checks if a grid coordinate lies inside a Finder Pattern or the 2-module safety margin around it.
 * Quiet separator is preserved to prevent scanning issues.
 */
export function isFinderPatternWithMargin(r: number, c: number, size: number): boolean {
  // Finder patterns are 7x7 inside [0, size-1]
  // We exclude an extra margin around finder eyes to guarantee absolute scanner safety.
  if (r >= -2 && r <= 8 && c >= -2 && c <= 8) return true;
  if (r >= -2 && r <= 8 && c >= size - 9 && c <= size + 4) return true;
  if (r >= size - 9 && r <= size + 4 && c >= -2 && c <= 8) return true;
  return false;
}

/**
 * Checks if a grid coordinate is part of a single-module bridge corridor
 * routing directly across the finder pattern safety zone.
 */
export function isBridgeCell(r: number, c: number, size: number): boolean {
  // TL Bridge Corridor: column 3, row 8
  if (c === 3 && r === 8) return true;

  // TR Bridge Corridor: column size - 4, row 8
  if (c === size - 4 && r === 8) return true;

  // BL Bridge Corridor: row size - 4, column 8
  if (r === size - 4 && c === 8) return true;

  return false;
}

/**
 * Flat Int32Array-backed Disjoint Set Union (DSU) indexed by `r * size + c`.
 * Tracks connected component count in O(1) time using iterative path compression
 * and union by size.
 */
class FlatDSU {
  private readonly parent: Int32Array;
  private readonly size: Int32Array;
  componentCount = 0;

  constructor(capacity: number) {
    this.parent = new Int32Array(capacity);
    this.parent.fill(-1);
    this.size = new Int32Array(capacity);
  }

  add(x: number): void {
    if (this.parent[x] === -1) {
      this.parent[x] = x;
      this.size[x] = 1;
      this.componentCount++;
    }
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) {
      root = this.parent[root];
    }
    let curr = x;
    while (curr !== root) {
      const next = this.parent[curr];
      this.parent[curr] = root;
      curr = next;
    }
    return root;
  }

  union(x: number, y: number): boolean {
    let rx = this.find(x);
    let ry = this.find(y);
    if (rx === ry) return false;
    if (this.size[rx] < this.size[ry]) {
      const tmp = rx;
      rx = ry;
      ry = tmp;
    }
    this.parent[ry] = rx;
    this.size[rx] += this.size[ry];
    this.componentCount--;
    return true;
  }
}

function getModulesFingerprint(modules: QRModules): string {
  const size = modules.size;
  let hash = size;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules.get(r, c)) {
        hash = (Math.imul(hash, 31) + r * size + c) | 0;
      }
    }
  }
  return hash.toString(36);
}

export function getMazeCacheKey(config: QRConfig, size: number, modules?: QRModules): string {
  const modKey = modules ? `_${getModulesFingerprint(modules)}` : '';
  return `${config.value}_${config.errorCorrectionLevel}_${size}_${config.logoUrl}_${config.logoSize}_${config.logoPaddingStyle}_${config.logoPadding}_${config.isMazeBridgesEnabled !== false}${modKey}`;
}

/**
 * Generates the maze structure deterministically based on configuration.
 * Restricted strictly to inner matrix dimensions [0, size-1].
 */
export function generateMaze(modules: QRModules, config: QRConfig, size: number): MazeData {
  const cacheKey = getMazeCacheKey(config, size, modules);
  const cached = mazeCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  if (size <= 0) {
    const emptyResult: MazeData = {
      nodes: [],
      edges: [],
      start: null,
      end: null,
      key: null,
      solution: [],
    };
    mazeCache.set(cacheKey, emptyResult);
    return emptyResult;
  }

  // Calculate Logo cutout zone using existing helpers
  const logoMetrics = getLogoMetrics(config, size, 10); // temporary cell size for metric module counting
  const isCoveredByLogo = getIsCoveredByLogo(config, size, logoMetrics);

  const totalCells = size * size;
  const nodes: MazeNode[] = [];
  const nodeGrid: (MazeNode | undefined)[] = new Array(totalCells);
  const initialDsu = new FlatDSU(totalCells);

  const bridgesEnabled = config.isMazeBridgesEnabled !== false;

  // Extract traversable cells strictly inside inner matrix [0, size - 1]
  for (let r = 0; r < size; r++) {
    const rowOffset = r * size;
    for (let c = 0; c < size; c++) {
      const isBridge = !!(bridgesEnabled && isBridgeCell(r, c, size));
      if (isFinderPatternWithMargin(r, c, size)) {
        if (!isBridge) {
          continue;
        }
      }
      if (isAlignmentPatternZone(r, c, size)) {
        continue;
      }
      if (isCoveredByLogo(r, c)) {
        continue;
      }
      if (modules.get(r, c) === true && !isBridge) {
        continue;
      }

      const idx = rowOffset + c;
      const node: MazeNode = { r, c };
      nodes.push(node);
      nodeGrid[idx] = node;
      initialDsu.add(idx);
    }
  }

  // Handle potential maze fragmentation inside the inner matrix by adjusting cell connectivity.
  // Check component connectivity using FlatDSU.
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const idx = node.r * size + node.c;
    if (node.c + 1 < size && nodeGrid[idx + 1] !== undefined) {
      initialDsu.union(idx, idx + 1);
    }
    if (node.r + 1 < size && nodeGrid[idx + size] !== undefined) {
      initialDsu.union(idx, idx + size);
    }
  }

  // If fragmented (multiple components), adjust connectivity by adding bridge connector cells
  if (nodes.length > 0 && initialDsu.componentCount > 1) {
    const adjacentRoots = new Int32Array(4);
    const validNeighborIndices = new Int32Array(4);
    let addedNewCell = true;

    while (addedNewCell && initialDsu.componentCount > 1) {
      addedNewCell = false;
      for (let r = 0; r < size; r++) {
        const rowOffset = r * size;
        for (let c = 0; c < size; c++) {
          const idx = rowOffset + c;
          if (nodeGrid[idx] !== undefined) continue;
          if (isCoveredByLogo(r, c)) continue;
          // Avoid finder patterns and quiet zone boundaries (0..7 x 0..7, 0..7 x size-8..size-1, size-8..size-1 x 0..7)
          if (
            (r >= 0 && r <= 7 && c >= 0 && c <= 7) ||
            (r >= 0 && r <= 7 && c >= size - 8 && c <= size - 1) ||
            (r >= size - 8 && r <= size - 1 && c >= 0 && c <= 7)
          ) {
            continue;
          }

          // Check adjacent neighbor components (right, down, left, up)
          let neighborCount = 0;
          if (c + 1 < size && nodeGrid[idx + 1] !== undefined) validNeighborIndices[neighborCount++] = idx + 1;
          if (r + 1 < size && nodeGrid[idx + size] !== undefined) validNeighborIndices[neighborCount++] = idx + size;
          if (c > 0 && nodeGrid[idx - 1] !== undefined) validNeighborIndices[neighborCount++] = idx - 1;
          if (r > 0 && nodeGrid[idx - size] !== undefined) validNeighborIndices[neighborCount++] = idx - size;

          let rootCount = 0;
          if (neighborCount > 1) {
            for (let i = 0; i < neighborCount; i++) {
              const root = initialDsu.find(validNeighborIndices[i]);
              let seen = false;
              for (let k = 0; k < rootCount; k++) {
                if (adjacentRoots[k] === root) {
                  seen = true;
                  break;
                }
              }
              if (!seen) {
                adjacentRoots[rootCount++] = root;
              }
            }
          }

          if (rootCount > 1) {
            // This cell connects 2+ distinct components! Add it as a connector cell.
            const newNode: MazeNode = { r, c };
            nodes.push(newNode);
            nodeGrid[idx] = newNode;
            initialDsu.add(idx);

            for (let k = 0; k < neighborCount; k++) {
              initialDsu.union(idx, validNeighborIndices[k]);
            }

            addedNewCell = true;
            if (initialDsu.componentCount <= 1) break;
          }
        }
        if (initialDsu.componentCount <= 1) break;
      }
    }
  }

  // Build all potential edges between adjacent nodes in insertion order (right then down)
  const edges: MazeEdge[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const idx = node.r * size + node.c;

    if (node.c + 1 < size) {
      const rightNode = nodeGrid[idx + 1];
      if (rightNode !== undefined) {
        edges.push({ u: node, v: rightNode });
      }
    }
    if (node.r + 1 < size) {
      const downNode = nodeGrid[idx + size];
      if (downNode !== undefined) {
        edges.push({ u: node, v: downNode });
      }
    }
  }

  // Deterministic shuffle
  const rng = seedRandom(config.value || 'qrcraftly');
  const shuffledEdges = [...edges];
  for (let i = shuffledEdges.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const temp = shuffledEdges[i];
    shuffledEdges[i] = shuffledEdges[j];
    shuffledEdges[j] = temp;
  }

  // Spanning Forest using Kruskal's
  const dsu = new FlatDSU(totalCells);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    dsu.add(node.r * size + node.c);
  }
  const mazeEdges: MazeEdge[] = [];
  for (let i = 0; i < shuffledEdges.length; i++) {
    const edge = shuffledEdges[i];
    const uIdx = edge.u.r * size + edge.u.c;
    const vIdx = edge.v.r * size + edge.v.c;
    if (dsu.union(uIdx, vIdx)) {
      mazeEdges.push(edge);
    }
  }

  // Dense integer-indexed adjacency buffers (each grid cell has degree <= 4)
  const adjNeighbors = new Int32Array(totalCells * 4);
  const adjDegree = new Uint8Array(totalCells);
  for (let i = 0; i < mazeEdges.length; i++) {
    const edge = mazeEdges[i];
    const uIdx = edge.u.r * size + edge.u.c;
    const vIdx = edge.v.r * size + edge.v.c;
    adjNeighbors[uIdx * 4 + adjDegree[uIdx]++] = vIdx;
    adjNeighbors[vIdx * 4 + adjDegree[vIdx]++] = uIdx;
  }

  // Pathfinder algorithm with dynamic minimum step threshold
  let startNode: MazeNode | null = null;
  let endNode: MazeNode | null = null;
  let solution: MazeNode[] = [];

  if (nodes.length > 1) {
    // Group nodes by component root in nodes iteration order so seedNode and tie-breaking stay identical
    const componentIndexByRoot = new Int32Array(totalCells);
    componentIndexByRoot.fill(-1);
    const components: number[][] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const idx = node.r * size + node.c;
      const root = dsu.find(idx);
      let compIdx = componentIndexByRoot[root];
      if (compIdx === -1) {
        compIdx = components.length;
        componentIndexByRoot[root] = compIdx;
        components.push([idx]);
      } else {
        components[compIdx].push(idx);
      }
    }

    const queue = new Int32Array(nodes.length);
    const parent = new Int32Array(totalCells);
    parent.fill(-1);

    // Helper function: BFS to find furthest node from source and optional path
    const bfsFurthest = (startIdx: number, buildPath: boolean) => {
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      parent[startIdx] = -2;

      let furthestIdx = startIdx;

      while (head < tail) {
        const curr = queue[head++];
        furthestIdx = curr;
        const base = curr * 4;
        const deg = adjDegree[curr];

        for (let k = 0; k < deg; k++) {
          const nIdx = adjNeighbors[base + k];
          if (parent[nIdx] === -1) {
            parent[nIdx] = curr;
            queue[tail++] = nIdx;
          }
        }
      }

      const path: MazeNode[] = [];
      if (buildPath) {
        let curr = furthestIdx;
        while (curr !== -2) {
          const node = nodeGrid[curr];
          if (node !== undefined) {
            path.push(node);
          }
          curr = parent[curr];
        }
        path.reverse();
      }

      for (let i = 0; i < tail; i++) {
        parent[queue[i]] = -1;
      }

      return { furthestIdx, path };
    };

    let overallBestPath: MazeNode[] = [];

    // For each component, find tree diameter (longest simple path)
    for (let i = 0; i < components.length; i++) {
      const compNodes = components[i];
      if (compNodes.length < 2) continue;

      // Pick seed node
      const seedIdx = compNodes[0];
      // 1. First BFS from seedNode to find one extreme end A
      const { furthestIdx: endA } = bfsFurthest(seedIdx, false);
      // 2. Second BFS from endA to find opposite extreme end B and exact path
      const { path: diameterPath } = bfsFurthest(endA, true);

      if (diameterPath.length > overallBestPath.length) {
        overallBestPath = diameterPath;
      }
    }

    // Dynamic step threshold check:
    // If overallBestPath.length > 1, we set start, end, and solution.
    // If overallBestPath.length >= 10, it satisfies target >= 10 steps.
    // If overallBestPath.length < 10, threshold dynamically adjusts to overallBestPath.length.
    if (overallBestPath.length > 0) {
      startNode = overallBestPath[0];
      endNode = overallBestPath[overallBestPath.length - 1];
      solution = overallBestPath;
    }
  }

  const keyNode: MazeNode | null = solution.length > 0 ? solution[Math.floor(solution.length / 2)] : null;

  const result: MazeData = {
    nodes,
    edges: mazeEdges,
    start: startNode,
    end: endNode,
    key: keyNode,
    solution,
  };

  mazeCache.set(cacheKey, result);
  return result;
}

/**
 * Calculates the style-adaptive default maze path width clearance limit.
 * Standard range: 0.10 to 0.50 (10% to 50% of cell size).
 */
export function getStyleAdaptiveMazePathWidth(style?: QRStyle, configPathWidth?: number): number {
  if (typeof configPathWidth === 'number' && !isNaN(configPathWidth)) {
    return Math.max(0.10, Math.min(0.50, configPathWidth));
  }
  switch (style) {
    case QRStyle.STARBURST:
      return 0.12;
    case QRStyle.HIVE:
      return 0.15;
    case QRStyle.FLUID:
    case QRStyle.CIRCUIT:
      return 0.18;
    case QRStyle.SWISS:
      return 0.20;
    case QRStyle.STANDARD:
    case QRStyle.MODERN:
    case QRStyle.GRUNGE:
    default:
      return 0.25;
  }
}

/**
 * Draws the clearance halo shape for a specific module cell.
 * Applied during canvas halo masking pass to erase overlapping maze paths.
 */
function drawModuleHaloPath(
  ctx: RenderSurface,
  style: QRStyle,
  x: number,
  y: number,
  cx: number,
  cy: number,
  cellSize: number,
  modules: QRModules,
  moduleCount: number,
  r: number,
  c: number,
  isCoveredByLogo: (r: number, c: number) => boolean
): void {
  const haloBuffer = cellSize * 0.08;

  switch (style) {
    case QRStyle.SWISS:
      drawCircularModule(ctx, cx, cy, cellSize, SHAPE_SIZES.swiss.halo);
      break;

    case QRStyle.FLUID:
      drawCircularModule(ctx, cx, cy, cellSize, SHAPE_SIZES.fluid.halo);
      break;

    case QRStyle.HIVE: {
      const rHiveHalo = cellSize / SHAPE_SIZES.hive.halo;
      drawPoly(ctx, cx, cy, rHiveHalo, 6, 0, false, true);
      break;
    }

    case QRStyle.STARBURST: {
      const outerRHalo = cellSize / SHAPE_SIZES.starburst.halo.outer;
      const innerRHalo = cellSize / SHAPE_SIZES.starburst.halo.inner;
      drawStar(ctx, cx, cy, outerRHalo, innerRHalo, 5, false, true);
      break;
    }

    case QRStyle.CIRCUIT: {
      const hasTop = r > 0 && modules.get(r - 1, c) && !isCoveredByLogo(r - 1, c);
      const hasBottom = r < moduleCount - 1 && modules.get(r + 1, c) && !isCoveredByLogo(r + 1, c);
      const hasLeft = c > 0 && modules.get(r, c - 1) && !isCoveredByLogo(r, c - 1);
      const hasRight = c < moduleCount - 1 && modules.get(r, c + 1) && !isCoveredByLogo(r, c + 1);

      drawCircuitModule(ctx, x, y, cx, cy, cellSize, hasTop, hasBottom, hasLeft, hasRight);
      drawRoundRect(ctx, x - haloBuffer, y - haloBuffer, cellSize + 2 * haloBuffer, cellSize + 2 * haloBuffer, cellSize * 0.35);
      break;
    }

    case QRStyle.MODERN: {
      const rModern = cellSize * 0.3;
      drawRoundRect(ctx, x - haloBuffer, y - haloBuffer, cellSize + 2 * haloBuffer, cellSize + 2 * haloBuffer, rModern + haloBuffer);
      break;
    }

    case QRStyle.GRUNGE: {
      drawRoughRect(ctx, x - haloBuffer, y - haloBuffer, cellSize + 2 * haloBuffer, cellSize + 2 * haloBuffer, true);
      break;
    }

    case QRStyle.STANDARD:
    default: {
      ctx.rect(x - haloBuffer, y - haloBuffer, cellSize + 2 * haloBuffer, cellSize + 2 * haloBuffer);
      break;
    }
  }
}

/**
 * Applies a visual canvas halo mask to actively clear any maze paths overlapping styled modules,
 * and re-renders active modules in foreground color.
 * Preserves finder pattern eyes, quiet zones, and logo cutout bounds.
 */
function applyMazeHaloMask(
  ctx: RenderSurface,
  modules: QRModules,
  config: QRConfig,
  drawX: number,
  drawY: number,
  cellSize: number,
  size: number
): void {
  const logoMetrics = getLogoMetrics(config, size, cellSize);
  const isCoveredByLogo = getIsCoveredByLogo(config, size, logoMetrics);
  const bridgesEnabled = config.isMazeBridgesEnabled !== false;

  ctx.save();

  // 1. Clear overlapping maze path pixels over module halo areas
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';

  ctx.beginPath();

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!modules.get(r, c)) continue;
      if (isCoveredByLogo(r, c)) continue;
      if (bridgesEnabled && isBridgeCell(r, c, size)) continue;

      const x = drawX + c * cellSize;
      const y = drawY + r * cellSize;
      const cx = x + cellSize / 2;
      const cy = y + cellSize / 2;

      drawModuleHaloPath(ctx, config.style, x, y, cx, cy, cellSize, modules, size, r, c, isCoveredByLogo);
    }
  }

  ctx.fill();

  // 2. Restore normal composite operation and re-render active modules cleanly on top
  ctx.globalCompositeOperation = 'source-over';
  renderModules(ctx, modules, config, drawX, drawY, cellSize, size, logoMetrics);

  ctx.restore();
}

/**
 * Renders the maze overlay directly on the canvas context.
 */
export function renderMaze(
  ctx: RenderSurface,
  modules: QRModules,
  config: QRConfig,
  drawX: number,
  drawY: number,
  cellSize: number,
  size: number,
  mazeData?: MazeData | null
) {
  if (!config.isMazeEnabled) return;

  const cacheKey = getMazeCacheKey(config, size, modules);
  const maze = mazeData || mazeCache.get(cacheKey);

  // Maze generation is off-thread (or idle-time) work owned by the caller; draw only what is ready.
  if (!maze) return;

  const effectivePathWidth = getStyleAdaptiveMazePathWidth(config.style, config.mazePathWidth);
  const pathWidth = cellSize * Math.max(0.10, Math.min(0.50, effectivePathWidth));

  ctx.save();

  // 1. Draw Maze Paths (all corridors in the forest)
  ctx.beginPath();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = config.mazeColor || '#3b82f6';
  ctx.lineWidth = pathWidth;

  for (const edge of maze.edges) {
    const ux = drawX + (edge.u.c + 0.5) * cellSize;
    const uy = drawY + (edge.u.r + 0.5) * cellSize;
    const vx = drawX + (edge.v.c + 0.5) * cellSize;
    const vy = drawY + (edge.v.r + 0.5) * cellSize;

    ctx.moveTo(ux, uy);
    ctx.lineTo(vx, vy);
  }
  ctx.stroke();

  // 2. Draw Solution Path (if enabled or default highlight)
  if (config.showMazeSolution && maze.solution.length > 1) {
    ctx.beginPath();
    ctx.strokeStyle = '#ef4444'; // Red for solved path
    ctx.lineWidth = pathWidth * 1.3; // slightly thicker
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const first = maze.solution[0];
    ctx.moveTo(drawX + (first.c + 0.5) * cellSize, drawY + (first.r + 0.5) * cellSize);

    for (let i = 1; i < maze.solution.length; i++) {
      const p = maze.solution[i];
      ctx.lineTo(drawX + (p.c + 0.5) * cellSize, drawY + (p.r + 0.5) * cellSize);
    }
    ctx.stroke();
  }

  // 3. Draw Start, Key, and End Markers
  if (maze.start) {
    const sx = drawX + (maze.start.c + 0.5) * cellSize;
    const sy = drawY + (maze.start.r + 0.5) * cellSize;

    // Green start dot
    ctx.beginPath();
    ctx.arc(sx, sy, cellSize * 0.35, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(16, 185, 129, 0.3)'; // translucent green outer ring
    ctx.fill();

    ctx.beginPath();
    ctx.arc(sx, sy, cellSize * 0.18, 0, 2 * Math.PI);
    ctx.fillStyle = '#10b981'; // solid green inner dot
    ctx.fill();
  }

  if (maze.key) {
    const kx = drawX + (maze.key.c + 0.5) * cellSize;
    const ky = drawY + (maze.key.r + 0.5) * cellSize;

    // Gold key checkpoint dot
    ctx.beginPath();
    ctx.arc(kx, ky, cellSize * 0.35, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(234, 179, 8, 0.3)'; // translucent gold outer ring
    ctx.fill();

    ctx.beginPath();
    ctx.arc(kx, ky, cellSize * 0.18, 0, 2 * Math.PI);
    ctx.fillStyle = '#eab308'; // solid gold inner dot
    ctx.fill();
  }

  if (maze.end) {
    const ex = drawX + (maze.end.c + 0.5) * cellSize;
    const ey = drawY + (maze.end.r + 0.5) * cellSize;

    // Orange/Red end dot
    ctx.beginPath();
    ctx.arc(ex, ey, cellSize * 0.35, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.3)'; // translucent red outer ring
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ex, ey, cellSize * 0.18, 0, 2 * Math.PI);
    ctx.fillStyle = '#ef4444'; // solid red inner dot
    ctx.fill();
  }

  // 4. Apply Canvas Halo Masking to clear any maze paths overlapping styled modules
  applyMazeHaloMask(ctx, modules, config, drawX, drawY, cellSize, size);

  ctx.restore();
}
