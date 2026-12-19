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

export { drawQR, drawQRInternal } from './lib/renderer';
export {
  ensureRenderEngines,
  hasRequiredRenderEngines,
  renderRegisteredMaze,
  type RenderEngineConfig,
} from './lib/engineRegistry';
export { buildMatrix, resolveEncodedValue, type QrEncoder, type MatrixSource } from './lib/buildMatrix';
export { loadQrEncoder, QrEncodeError, type QrSymbolEncoder, type QrSymbol, type QrModuleGrid, type QrEncodeOptions, type QrEncodeErrorKind, type QrEncodedSegment, type QrSegmentInput, type QrSegmentMode, type QrEccLetter } from './lib/encoder';
export { createMatrixWorker, createMazeWorker } from './lib/workerFactory';
export {
  MIN_LOGO_BACKING_PADDING,
  getLogoMetrics,
  type LogoMetrics,
  type LayoutMetrics,
} from './lib/utils';
export { renderModules, type ModuleRenderOptions } from './lib/modules';
export { renderEyes } from './lib/eyes';
export type { RenderSurface } from './lib/surface';
export { isFinderPattern } from './lib/finderPattern';
export type { Contour } from './lib/fluid';
export type { MazeData } from './lib/maze';
