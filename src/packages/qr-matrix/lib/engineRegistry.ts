/*
    QRCraftly
    Copyright (C) 2026 fderuiter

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

import { type QRConfig, type QRModules, QRStyle } from '@/packages/core/types';
import type { RenderSurface } from './surface';
import type { MazeData } from './maze';
import {
  getBorderEngine,
  getFluidEngine,
  getFrameEngine,
  getMazeEngine,
  getMosaicEngine,
  setBorderEngine,
  setFluidEngine,
  setFrameEngine,
  setMazeEngine,
  setMosaicEngine,
  type BorderEngine,
  type FluidEngine,
  type FrameEngine,
  type MazeEngine,
  type MosaicEngine,
} from './engineStore';

let fluidPromise: Promise<FluidEngine> | null = null;
let borderPromise: Promise<BorderEngine> | null = null;
let framePromise: Promise<FrameEngine> | null = null;
let mazePromise: Promise<MazeEngine> | null = null;
let mosaicPromise: Promise<MosaicEngine> | null = null;

/**
 * Renders the maze overlay synchronously if the maze engine has been loaded.
 * Used by packages outside `qr-matrix` (such as Arcade) so they never statically import `maze.ts`.
 */
export function renderRegisteredMaze(
  ctx: RenderSurface,
  modules: QRModules,
  config: QRConfig,
  drawX: number,
  drawY: number,
  cellSize: number,
  moduleCount: number,
  precomputedMazeData?: MazeData | null
): void {
  getMazeEngine()?.renderMaze(ctx, modules, config, drawX, drawY, cellSize, moduleCount, precomputedMazeData);
}

function loadFluidEngine(): Promise<FluidEngine> {
  const existing = getFluidEngine();
  if (existing) return Promise.resolve(existing);
  if (!fluidPromise) {
    fluidPromise = import('./fluid')
      .then((mod) => {
        const engine: FluidEngine = { renderFluidModules: mod.renderFluidModules };
        setFluidEngine(engine);
        return engine;
      })
      .catch((err) => {
        fluidPromise = null;
        throw err;
      });
  }
  return fluidPromise;
}

function loadBorderEngine(): Promise<BorderEngine> {
  const existing = getBorderEngine();
  if (existing) return Promise.resolve(existing);
  if (!borderPromise) {
    borderPromise = import('./border')
      .then((mod) => {
        const engine: BorderEngine = {
          renderBorder: mod.renderBorder,
          renderBorderDecoration: mod.renderBorderDecoration,
        };
        setBorderEngine(engine);
        return engine;
      })
      .catch((err) => {
        borderPromise = null;
        throw err;
      });
  }
  return borderPromise;
}

function loadFrameEngine(): Promise<FrameEngine> {
  const existing = getFrameEngine();
  if (existing) return Promise.resolve(existing);
  if (!framePromise) {
    framePromise = import('./frame')
      .then((mod) => {
        const engine: FrameEngine = { renderFrame: mod.renderFrame };
        setFrameEngine(engine);
        return engine;
      })
      .catch((err) => {
        framePromise = null;
        throw err;
      });
  }
  return framePromise;
}

function loadMazeEngine(): Promise<MazeEngine> {
  const existing = getMazeEngine();
  if (existing) return Promise.resolve(existing);
  if (!mazePromise) {
    mazePromise = import('./maze')
      .then((mod) => {
        const engine: MazeEngine = { renderMaze: mod.renderMaze };
        setMazeEngine(engine);
        return engine;
      })
      .catch((err) => {
        mazePromise = null;
        throw err;
      });
  }
  return mazePromise;
}

function loadMosaicEngine(): Promise<MosaicEngine> {
  const existing = getMosaicEngine();
  if (existing) return Promise.resolve(existing);
  if (!mosaicPromise) {
    mosaicPromise = Promise.all([import('./mosaic'), import('./mosaicSource')])
      .then(([mosaicMod, sourceMod]) => {
        const engine: MosaicEngine = {
          getCachedMosaicPlan: mosaicMod.getCachedMosaicPlan,
          renderMosaic: mosaicMod.renderMosaic,
          DEFAULT_MOSAIC_OPTIONS: mosaicMod.DEFAULT_MOSAIC_OPTIONS,
          getMosaicSource: sourceMod.getMosaicSource,
        };
        setMosaicEngine(engine);
        return engine;
      })
      .catch((err) => {
        mosaicPromise = null;
        throw err;
      });
  }
  return mosaicPromise;
}

/** Config fields that determine which optional style engines must be loaded. */
export type RenderEngineConfig = Pick<
  Partial<QRConfig>,
  'style' | 'isBorderEnabled' | 'borderSize' | 'frameStyle' | 'isMazeEnabled' | 'mosaicImageUrl'
>;

/**
 * Checks whether every optional style engine required by `config` is already loaded in memory.
 *
 * @param config - The QR configuration (or partial style fields) to inspect.
 * @returns `true` if no async engine loads are required before synchronous painting.
 */
export function hasRequiredRenderEngines(config: RenderEngineConfig): boolean {
  if (config.style === QRStyle.FLUID && !getFluidEngine()) return false;
  if (config.isBorderEnabled && (config.borderSize ?? 0) > 0 && !getBorderEngine()) return false;
  if (config.frameStyle && config.frameStyle !== 'none' && !getFrameEngine()) return false;
  if (config.isMazeEnabled && !getMazeEngine()) return false;
  if (config.mosaicImageUrl && !getMosaicEngine()) return false;
  return true;
}

/**
 * Dynamically imports and caches only the optional style engines required by `config`.
 * Resolves to `true` when at least one engine was loaded asynchronously, or `false` when
 * every required engine was already present in memory.
 *
 * @param config - The QR configuration (or partial style fields) to inspect.
 * @returns Promise resolving to whether any new engine was loaded.
 */
export async function ensureRenderEngines(config: RenderEngineConfig): Promise<boolean> {
  const loaders: Promise<unknown>[] = [];

  if (config.style === QRStyle.FLUID && !getFluidEngine()) {
    loaders.push(loadFluidEngine());
  }
  if (config.isBorderEnabled && (config.borderSize ?? 0) > 0 && !getBorderEngine()) {
    loaders.push(loadBorderEngine());
  }
  if (config.frameStyle && config.frameStyle !== 'none' && !getFrameEngine()) {
    loaders.push(loadFrameEngine());
  }
  if (config.isMazeEnabled && !getMazeEngine()) {
    loaders.push(loadMazeEngine());
  }
  if (config.mosaicImageUrl && !getMosaicEngine()) {
    loaders.push(loadMosaicEngine());
  }

  if (loaders.length === 0) {
    return false;
  }

  await Promise.all(loaders);
  return true;
}

/**
 * Resets all cached style engines and in-flight promises.
 * @internal
 */
export function resetRenderEnginesForTest(): void {
  setFluidEngine(null);
  setBorderEngine(null);
  setFrameEngine(null);
  setMazeEngine(null);
  setMosaicEngine(null);
  fluidPromise = null;
  borderPromise = null;
  framePromise = null;
  mazePromise = null;
  mosaicPromise = null;
}
