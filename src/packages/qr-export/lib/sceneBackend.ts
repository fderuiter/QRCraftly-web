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

import { commandsToSvgPath } from './pdfOperators';
import {
  ScenePathOp,
  type RgbColor,
  type SceneClip,
  type SceneElement,
  type ScenePaint,
  type ScenePath,
  type ScenePathCommands,
  type SvgScene,
} from './sceneTypes';
import { apply, BASELINE_SHIFT, BLACK, compose, parseColor } from './svgValues';
import {
  VectorGradient,
  type RectQuad,
  type VectorBackend,
  type VectorImageDraw,
  type VectorPaint,
  type VectorSubImageDraw,
  type VectorTextDraw,
} from './vectorBackend';
import { toLatin1Codes } from './winAnsi';

const resolveSceneFill = (paint: VectorPaint): ScenePaint | null => {
  if (paint instanceof VectorGradient) {
    return paint.toScenePaint();
  }
  const color = parseColor(paint);
  return color ? { color } : null;
};

/**
 * Resolves a {@link VectorPaint} to a solid {@link RgbColor} for scene operations
 * that accept a single RGB color (strokes and text), using a gradient's resolved
 * stop color rather than falling back to `BLACK` via `parseColor("url(#...)")`.
 */
const resolveSceneColor = (paint: VectorPaint): RgbColor | null => {
  if (paint instanceof VectorGradient) {
    const resolved = paint.toScenePaint();
    return 'color' in resolved ? resolved.color : (resolved.gradient.stops[0]?.color ?? BLACK);
  }
  return parseColor(paint);
};

const makeScenePath = (
  commands: ScenePathCommands,
  fill: ScenePaint | null,
  evenOdd: boolean,
  stroke: ScenePath['stroke']
): ScenePath => ({
  kind: 'path',
  get d(): string {
    return commandsToSvgPath(commands);
  },
  commands,
  fill,
  evenOdd,
  stroke,
  matrix: null,
  clips: [],
});

const quadToCommands = (q: RectQuad): ScenePathCommands => ({
  ops: [ScenePathOp.MOVE, ScenePathOp.LINE, ScenePathOp.LINE, ScenePathOp.LINE, ScenePathOp.CLOSE],
  coords: [q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7]],
});

/**
 * Direct {@link SvgScene} backend for {@link VectorContext}.
 * Allocates only scene element and numeric path buffers and exposes {@link toScene}.
 */
export class SceneBackend implements VectorBackend {
  public title?: string;

  private readonly _width: number;
  private readonly _height: number;
  private _elements: SceneElement[] = [];
  private _pathOps: number[] = [];
  private _pathCoords: number[] = [];

  constructor(width: number, height: number, title?: string) {
    this._width = width;
    this._height = height;
    this.title = title;
  }

  registerGradient(_gradient: VectorGradient): void {
    // Scene paths reference resolved SceneGradient objects directly; no defs table is needed.
  }

  beginPath(): void {
    this._pathOps.length = 0;
    this._pathCoords.length = 0;
  }

  closePath(): void {
    this._pathOps.push(ScenePathOp.CLOSE);
  }

  moveTo(x: number, y: number): void {
    this._pathOps.push(ScenePathOp.MOVE);
    this._pathCoords.push(x, y);
  }

  lineTo(x: number, y: number): void {
    this._pathOps.push(ScenePathOp.LINE);
    this._pathCoords.push(x, y);
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this._pathOps.push(ScenePathOp.QUAD);
    this._pathCoords.push(cpx, cpy, x, y);
  }

  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void {
    this._pathOps.push(ScenePathOp.CURVE);
    this._pathCoords.push(cp1x, cp1y, cp2x, cp2y, x, y);
  }

  rect(quad: RectQuad): void {
    this._pathOps.push(ScenePathOp.MOVE, ScenePathOp.LINE, ScenePathOp.LINE, ScenePathOp.LINE, ScenePathOp.CLOSE);
    this._pathCoords.push(quad[0], quad[1], quad[2], quad[3], quad[4], quad[5], quad[6], quad[7]);
  }

  fill(paint: VectorPaint): void {
    if (this._pathOps.length === 0) return;
    const fill = resolveSceneFill(paint);
    if (!fill) return;
    this._elements.push(
      makeScenePath({ ops: this._pathOps.slice(), coords: this._pathCoords.slice() }, fill, true, null)
    );
  }

  stroke(paint: VectorPaint, lineWidth: number, dash: readonly number[]): void {
    if (this._pathOps.length === 0) return;
    const strokeColor = resolveSceneColor(paint);
    if (!strokeColor) return;
    this._elements.push(
      makeScenePath(
        { ops: this._pathOps.slice(), coords: this._pathCoords.slice() },
        null,
        false,
        { color: strokeColor, width: lineWidth, dash: [...dash] }
      )
    );
  }

  fillRect(quad: RectQuad, paint: VectorPaint): void {
    const fill = resolveSceneFill(paint);
    if (!fill) return;
    this._elements.push(makeScenePath(quadToCommands(quad), fill, false, null));
  }

  strokeRect(quad: RectQuad, paint: VectorPaint, lineWidth: number, dash: readonly number[]): void {
    const strokeColor = resolveSceneColor(paint);
    if (!strokeColor) return;
    this._elements.push(
      makeScenePath(quadToCommands(quad), null, false, { color: strokeColor, width: lineWidth, dash: [...dash] })
    );
  }

  fillText(draw: VectorTextDraw): void {
    const color = resolveSceneColor(draw.paint);
    if (!color) return;
    this._elements.push({
      kind: 'text',
      codes: toLatin1Codes(draw.text),
      x: draw.x,
      y: draw.y + (BASELINE_SHIFT[draw.baseline] || 0) * draw.fontSize,
      color,
      fontSize: draw.fontSize,
      bold: /\bbold\b|\b[6-9]00\b/.test(draw.fontWeight),
      anchor: draw.anchor,
      textLength: draw.textLength,
      matrix: null,
      clips: [],
    });
  }

  drawImage(draw: VectorImageDraw): void {
    this._elements.push({
      kind: 'image',
      href: draw.href,
      x: draw.dx,
      y: draw.dy,
      width: draw.dw,
      height: draw.dh,
      matrix: draw.matrix,
      clips: [],
    });
  }

  drawSubImage(draw: VectorSubImageDraw): void {
    let matrix = compose(draw.matrix, [1, 0, 0, 1, draw.dx, draw.dy]);
    if (draw.sw > 0 && draw.sh > 0) {
      matrix = compose(matrix, [
        draw.dw / draw.sw,
        0,
        0,
        draw.dh / draw.sh,
        (-draw.sx * draw.dw) / draw.sw,
        (-draw.sy * draw.dh) / draw.sh,
      ]);
    }
    const clip: SceneClip = [
      apply(draw.matrix, draw.dx, draw.dy),
      apply(draw.matrix, draw.dx + draw.dw, draw.dy),
      apply(draw.matrix, draw.dx + draw.dw, draw.dy + draw.dh),
      apply(draw.matrix, draw.dx, draw.dy + draw.dh),
    ];
    this._elements.push({
      kind: 'image',
      href: draw.href,
      x: 0,
      y: 0,
      width: draw.imgWidth,
      height: draw.imgHeight,
      matrix,
      clips: [clip],
    });
  }

  /** Returns the captured drawing operations as a flat {@link SvgScene}. */
  toScene(): SvgScene {
    return {
      width: this._width,
      height: this._height,
      title: this.title?.trim() || 'QR Code',
      elements: this._elements,
    };
  }
}
