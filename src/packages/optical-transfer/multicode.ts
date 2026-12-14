/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

/**
 * Multi-code transfer (#1142). Experimental and off unless a caller opts in through
 * `planMultiCode`; the app reaches it only behind preview switches.
 */

export { TILE_QUIET_MODULES, TILE_LAYOUTS, qrModuleCount, layoutFootprint, type TileLayout, type TileLayoutId, type TileSymbolPlan, type ScreenSize, type LayoutChoice, type LayoutOptions } from './lib/multicode/layout';
export { tileSlot, tileFrameIndex } from './lib/multicode/stagger';
export type { PacerTick, FrameClock, VsyncPacer, VsyncPacerOptions } from './lib/multicode/pacing';
export { TileTracker, createSymbolDedup, type Rect, type TileCrop, type TrackPlan, type CropResult, type SymbolDedup, type TileTrackerOptions } from './lib/multicode/tracker';
export type { DecoderPool, DecoderPoolOptions, DecoderPoolStats, PoolSizeOptions } from './lib/multicode/pool';
export type { MultiCodeOptions, MultiCodePlan } from './lib/multicode/plan';
export type { TilePlan, TileReader, TileReaderOptions, TileVideoSource, TileWorker } from './lib/receiver/tileReader';
export type { TileCode, TileReadRequest, TileReadResponse } from './lib/receiver/tileContracts';
export { MULTI_RATE_PROFILES, createMultiRateSender, type MultiRateProfile, type MultiRateProfileName, type MultiRateFrame, type MultiRateSender, type MultiRateSenderOptions } from './lib/multicode/multirate';
export type { LayerObservation } from './lib/multicode/layerHint';
