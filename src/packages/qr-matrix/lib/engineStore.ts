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

import type { QRConfig, QRModules } from '@/packages/core/types';
import type { LayoutMetrics } from './utils';
import type { RenderImage, RenderSurface } from './surface';
import type { MazeData } from './maze';
import type { MosaicOptions, MosaicPlan, MosaicSource } from './mosaic';

export interface FluidEngine {
  renderFluidModules: (
    ctx: RenderSurface,
    activeGrid: Uint8Array,
    drawX: number,
    drawY: number,
    cellSize: number,
    moduleCount: number
  ) => void;
}

export interface BorderEngine {
  renderBorder: (
    ctx: RenderSurface,
    config: QRConfig,
    displaySize: number,
    borderPx: number
  ) => void;
  renderBorderDecoration: (
    ctx: RenderSurface,
    config: QRConfig,
    displaySize: number,
    borderPx: number,
    borderLogoImg: RenderImage | null
  ) => void;
}

export interface FrameEngine {
  renderFrame: (
    ctx: RenderSurface,
    config: QRConfig,
    displaySize: number,
    layout: LayoutMetrics
  ) => void;
}

export interface MazeEngine {
  renderMaze: (
    ctx: RenderSurface,
    modules: QRModules,
    config: QRConfig,
    drawX: number,
    drawY: number,
    cellSize: number,
    moduleCount: number,
    precomputedMazeData?: MazeData | null
  ) => void;
}

export interface MosaicEngine {
  getCachedMosaicPlan: (
    modules: QRModules,
    source: MosaicSource,
    options?: MosaicOptions
  ) => MosaicPlan;
  renderMosaic: (
    ctx: RenderSurface,
    plan: MosaicPlan,
    drawX: number,
    drawY: number,
    cellSize: number,
    isCoveredByLogo?: (r: number, c: number) => boolean
  ) => void;
  DEFAULT_MOSAIC_OPTIONS: MosaicOptions;
  getMosaicSource: (url: string | null | undefined) => MosaicSource | undefined;
}

let fluidEngine: FluidEngine | null = null;
let borderEngine: BorderEngine | null = null;
let frameEngine: FrameEngine | null = null;
let mazeEngine: MazeEngine | null = null;
let mosaicEngine: MosaicEngine | null = null;

/** Returns the loaded fluid module engine, or `null` if not yet loaded. */
export function getFluidEngine(): FluidEngine | null {
  return fluidEngine;
}

/** Registers the loaded fluid module engine. */
export function setFluidEngine(engine: FluidEngine | null): void {
  fluidEngine = engine;
}

/** Returns the loaded border engine, or `null` if not yet loaded. */
export function getBorderEngine(): BorderEngine | null {
  return borderEngine;
}

/** Registers the loaded border engine. */
export function setBorderEngine(engine: BorderEngine | null): void {
  borderEngine = engine;
}

/** Returns the loaded frame engine, or `null` if not yet loaded. */
export function getFrameEngine(): FrameEngine | null {
  return frameEngine;
}

/** Registers the loaded frame engine. */
export function setFrameEngine(engine: FrameEngine | null): void {
  frameEngine = engine;
}

/** Returns the loaded maze rendering engine, or `null` if not yet loaded. */
export function getMazeEngine(): MazeEngine | null {
  return mazeEngine;
}

/** Registers the loaded maze rendering engine. */
export function setMazeEngine(engine: MazeEngine | null): void {
  mazeEngine = engine;
}

/** Returns the loaded mosaic rendering engine, or `null` if not yet loaded. */
export function getMosaicEngine(): MosaicEngine | null {
  return mosaicEngine;
}

/** Registers the loaded mosaic rendering engine. */
export function setMosaicEngine(engine: MosaicEngine | null): void {
  mosaicEngine = engine;
}
