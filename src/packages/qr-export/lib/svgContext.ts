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

import { parseCanvasFont } from './canvasFont';
import { commandsToSvgPath, formatNum } from './pdfOperators';
import {
  ScenePathOp,
  type Matrix as SceneMatrix,
  type RgbColor,
  type SceneClip,
  type SceneElement,
  type ScenePaint,
  type ScenePath,
  type ScenePathCommands,
  type SvgScene,
} from './sceneTypes';
import { apply, BASELINE_SHIFT, BLACK, compose, normalizeStops, parseColor } from './svgValues';
import { toLatin1Codes } from './winAnsi';

const round3 = (v: number): number => {
  const rounded = Math.round(v * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
};

/**
 * A 2D affine transformation matrix in column-major form:
 *   | a  c  e |
 *   | b  d  f |
 *   | 0  0  1 |
 */
interface Matrix {
  a: number; b: number;
  c: number; d: number;
  e: number; f: number;
}

function identityMatrix(): Matrix {
  return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
}

function multiplyMatrix(m1: Matrix, m2: Matrix): Matrix {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

function toSceneMatrix(t: Matrix, round = false): SceneMatrix | null {
  if (t.a === 1 && t.b === 0 && t.c === 0 && t.d === 1 && t.e === 0 && t.f === 0) return null;
  return round
    ? [round3(t.a), round3(t.b), round3(t.c), round3(t.d), round3(t.e), round3(t.f)]
    : [t.a, t.b, t.c, t.d, t.e, t.f];
}

abstract class SvgGradient {
  public id: string;
  public transform: Matrix;
  public stops: Array<{ offset: number; color: string }> = [];
  private _cachedScenePaint: ScenePaint | null = null;

  constructor(id: string, transform: Matrix) {
    this.id = id;
    this.transform = transform;
  }

  addColorStop(offset: number, color: string): void {
    this.stops.push({ offset, color });
    this._cachedScenePaint = null;
  }

  protected formatStopsXml(): string {
    return this.stops.map(stop => 
      `      <stop offset="${stop.offset * 100}%" stop-color="${stop.color}" />`
    ).join('\n');
  }

  protected formatTransformAttr(): string {
    // Only apply gradientTransform if it's not the identity matrix
    const t = this.transform;
    const isIdentity = t.a === 1 && t.b === 0 && t.c === 0 && t.d === 1 && t.e === 0 && t.f === 0;
    return isIdentity ? '' : ` gradientTransform="matrix(${t.a} ${t.b} ${t.c} ${t.d} ${t.e} ${t.f})"`;
  }

  /**
   * Resolves this gradient to a cached {@link ScenePaint} so multiple paths sharing
   * the same gradient keep identical {@link SceneGradient} object references.
   */
  toScenePaint(): ScenePaint {
    if (this._cachedScenePaint) return this._cachedScenePaint;
    const stops = normalizeStops(
      this.stops.map((stop) => ({
        offset: stop.offset,
        color: parseColor(stop.color) || BLACK,
      }))
    );
    if (stops.length === 0) {
      this._cachedScenePaint = { color: BLACK };
      return this._cachedScenePaint;
    }
    const [first] = stops;
    const same = (c: RgbColor) => c.r === first.color.r && c.g === first.color.g && c.b === first.color.b;
    if (stops.every((stop) => same(stop.color))) {
      this._cachedScenePaint = { color: first.color };
      return this._cachedScenePaint;
    }
    this._cachedScenePaint = {
      gradient: {
        type: this.gradientType,
        coords: this.toSceneCoords(),
        stops,
        transform: toSceneMatrix(this.transform),
      },
    };
    return this._cachedScenePaint;
  }

  protected abstract readonly gradientType: 'linear' | 'radial';
  protected abstract toSceneCoords(): number[];
  abstract toSvgString(): string;
}

class SvgRadialGradient extends SvgGradient {
  protected readonly gradientType = 'radial' as const;
  public x0: number;
  public y0: number;
  public r0: number;
  public x1: number;
  public y1: number;
  public r1: number;

  constructor(id: string, x0: number, y0: number, r0: number, x1: number, y1: number, r1: number, transform: Matrix) {
    super(id, transform);
    this.x0 = x0;
    this.y0 = y0;
    this.r0 = r0;
    this.x1 = x1;
    this.y1 = y1;
    this.r1 = r1;
  }

  protected toSceneCoords(): number[] {
    return [this.x0, this.y0, this.r0 > 0 ? this.r0 : 0, this.x1, this.y1, this.r1];
  }

  toSvgString(): string {
    const stopsXml = this.formatStopsXml();
    const transformAttr = this.formatTransformAttr();
    const frAttr = this.r0 > 0 ? ` fr="${this.r0}"` : '';

    return [
      `    <radialGradient id="${this.id}" cx="${this.x1}" cy="${this.y1}" r="${this.r1}" fx="${this.x0}" fy="${this.y0}"${frAttr} gradientUnits="userSpaceOnUse"${transformAttr}>`,
      stopsXml,
      `    </radialGradient>`
    ].join('\n');
  }
}

class SvgLinearGradient extends SvgGradient {
  protected readonly gradientType = 'linear' as const;
  public x0: number;
  public y0: number;
  public x1: number;
  public y1: number;

  constructor(id: string, x0: number, y0: number, x1: number, y1: number, transform: Matrix) {
    super(id, transform);
    this.x0 = x0;
    this.y0 = y0;
    this.x1 = x1;
    this.y1 = y1;
  }

  protected toSceneCoords(): number[] {
    return [this.x0, this.y0, this.x1, this.y1];
  }

  toSvgString(): string {
    const stopsXml = this.formatStopsXml();
    const transformAttr = this.formatTransformAttr();

    return [
      `    <linearGradient id="${this.id}" x1="${this.x0}" y1="${this.y0}" x2="${this.x1}" y2="${this.y1}" gradientUnits="userSpaceOnUse"${transformAttr}>`,
      stopsXml,
      `    </linearGradient>`
    ].join('\n');
  }
}

interface ContextState {
  transform: Matrix;
  fillStyle: string | SvgGradient;
  strokeStyle: string | SvgGradient;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  dashArray: number[];
}

let cachedCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
function getMeasuringContext(): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  if (cachedCtx) return cachedCtx;
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(1, 1);
      cachedCtx = canvas.getContext('2d');
      if (cachedCtx) return cachedCtx;
    }
  } catch (_e) {
    // Ignore error
  }
  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const canvas = document.createElement('canvas');
      cachedCtx = canvas.getContext('2d');
      if (cachedCtx) return cachedCtx;
    }
  } catch (_e) {
    // Ignore error
  }
  return null;
}

/** An image the SVG context can embed: anything with a `src` URL, such as a loaded logo. */
export interface SvgImageRef {
  src: string;
  width?: number;
  height?: number;
  naturalWidth?: number;
  naturalHeight?: number;
}

/**
 * A virtual 2D drawing context that captures canvas draw calls and produces
 * equivalent SVG XML. It implements the subset of CanvasRenderingContext2D
 * methods actually used by the QR rendering pipeline.
 *
 * Usage:
 *   const ctx = new SvgContext(1024, 1024);
 *   drawQRInternal(ctx, ...);
 *   const svgString = ctx.serialize();
 */
export class SvgContext {
  // Public style properties (mirrors CanvasRenderingContext2D)
  fillStyle: string | SvgGradient = '#000000';
  strokeStyle: string | SvgGradient = '#000000';
  lineWidth: number = 1;
  font: string = '10px sans-serif';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';

  public title?: string;
  public description?: string;

  // Mock canvas property for compatibility with drawQR signature
  readonly canvas: { width: number; height: number };

  private readonly _width: number;
  private readonly _height: number;
  private readonly _mode: 'svg' | 'scene';
  private _elements: string[] = [];
  private _sceneElements: SceneElement[] = [];
  private _pathChunks: string[] = [];
  private _pathOps: number[] = [];
  private _pathCoords: number[] = [];
  private _isNewSubpath: boolean = true;
  private _transform: Matrix = identityMatrix();
  private _stateStack: ContextState[] = [];
  private _dashArray: number[] = [];
  private _gradients: Array<SvgGradient> = [];
  private _radialGradientCount = 0;
  private _linearGradientCount = 0;

  constructor(width: number, height: number, title?: string, description?: string, mode: 'svg' | 'scene' = 'svg') {
    this._width = width;
    this._height = height;
    this._mode = mode;
    this.canvas = { width, height };
    this.title = title;
    this.description = description;
  }

  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): SvgRadialGradient {
    this._radialGradientCount++;
    const id = `radial-grad-${this._radialGradientCount}`;
    const grad = new SvgRadialGradient(id, x0, y0, r0, x1, y1, r1, { ...this._transform });
    this._gradients.push(grad);
    return grad;
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): SvgLinearGradient {
    this._linearGradientCount++;
    const id = `linear-grad-${this._linearGradientCount}`;
    const grad = new SvgLinearGradient(id, x0, y0, x1, y1, { ...this._transform });
    this._gradients.push(grad);
    return grad;
  }

  // ── Transform helpers ──────────────────────────────────────────────────────

  private _applyTransform(x: number, y: number): [number, number] {
    const m = this._transform;
    return [
      m.a * x + m.c * y + m.e,
      m.b * x + m.d * y + m.f,
    ];
  }

  /** Returns a formatted number with up to 3 decimal places, no trailing zeros. */
  private _n(v: number): string {
    return formatNum(v);
  }

  private _pt(x: number, y: number): string {
    const [tx, ty] = this._applyTransform(x, y);
    return `${this._n(tx)} ${this._n(ty)}`;
  }

  // ── State management ───────────────────────────────────────────────────────

  save(): void {
    this._stateStack.push({
      transform: { ...this._transform },
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      font: this.font,
      textAlign: this.textAlign,
      textBaseline: this.textBaseline,
      dashArray: [...this._dashArray],
    });
  }

  restore(): void {
    const state = this._stateStack.pop();
    if (state) {
      this._transform = state.transform;
      this.fillStyle = state.fillStyle;
      this.strokeStyle = state.strokeStyle;
      this.lineWidth = state.lineWidth;
      this.font = state.font;
      this.textAlign = state.textAlign;
      this.textBaseline = state.textBaseline;
      this._dashArray = state.dashArray;
    }
  }

  scale(sx: number, sy: number): void {
    this._transform = multiplyMatrix(this._transform, {
      a: sx, b: 0, c: 0, d: sy, e: 0, f: 0,
    });
  }

  translate(tx: number, ty: number): void {
    this._transform = multiplyMatrix(this._transform, {
      a: 1, b: 0, c: 0, d: 1, e: tx, f: ty,
    });
  }

  rotate(angle: number): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this._transform = multiplyMatrix(this._transform, {
      a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0,
    });
  }

  private _pushPt(x: number, y: number): void {
    const m = this._transform;
    this._pathCoords.push(round3(m.a * x + m.c * y + m.e), round3(m.b * x + m.d * y + m.f));
  }

  private _makeScenePath(
    commands: ScenePathCommands,
    fill: ScenePaint | null,
    evenOdd: boolean,
    stroke: ScenePath['stroke']
  ): ScenePath {
    return {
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
    };
  }

  private _rectCommands(x: number, y: number, w: number, h: number): ScenePathCommands {
    const m = this._transform;
    const x2 = x + w;
    const y2 = y + h;
    return {
      ops: [ScenePathOp.MOVE, ScenePathOp.LINE, ScenePathOp.LINE, ScenePathOp.LINE, ScenePathOp.CLOSE],
      coords: [
        round3(m.a * x + m.c * y + m.e),
        round3(m.b * x + m.d * y + m.f),
        round3(m.a * x2 + m.c * y + m.e),
        round3(m.b * x2 + m.d * y + m.f),
        round3(m.a * x2 + m.c * y2 + m.e),
        round3(m.b * x2 + m.d * y2 + m.f),
        round3(m.a * x + m.c * y2 + m.e),
        round3(m.b * x + m.d * y2 + m.f),
      ],
    };
  }

  // ── Path API ───────────────────────────────────────────────────────────────

  beginPath(): void {
    this._pathChunks.length = 0;
    this._pathOps.length = 0;
    this._pathCoords.length = 0;
    this._isNewSubpath = true;
  }

  closePath(): void {
    if (this._mode === 'scene') {
      this._pathOps.push(ScenePathOp.CLOSE);
    } else {
      this._pathChunks.push('Z');
    }
    this._isNewSubpath = true;
  }

  moveTo(x: number, y: number): void {
    if (this._mode === 'scene') {
      this._pathOps.push(ScenePathOp.MOVE);
      this._pushPt(x, y);
    } else {
      this._pathChunks.push(`M ${this._pt(x, y)}`);
    }
    this._isNewSubpath = false;
  }

  lineTo(x: number, y: number): void {
    if (this._mode === 'scene') {
      this._pathOps.push(ScenePathOp.LINE);
      this._pushPt(x, y);
    } else {
      this._pathChunks.push(`L ${this._pt(x, y)}`);
    }
    this._isNewSubpath = false;
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    if (this._mode === 'scene') {
      this._pathOps.push(ScenePathOp.QUAD);
      this._pushPt(cpx, cpy);
      this._pushPt(x, y);
    } else {
      this._pathChunks.push(`Q ${this._pt(cpx, cpy)} ${this._pt(x, y)}`);
    }
    this._isNewSubpath = false;
  }

  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void {
    if (this._mode === 'scene') {
      this._pathOps.push(ScenePathOp.CURVE);
      this._pushPt(cp1x, cp1y);
      this._pushPt(cp2x, cp2y);
      this._pushPt(x, y);
    } else {
      this._pathChunks.push(`C ${this._pt(cp1x, cp1y)}, ${this._pt(cp2x, cp2y)}, ${this._pt(x, y)}`);
    }
    this._isNewSubpath = false;
  }

  /**
   * Adds a rectangular sub-path to the current path (with transform applied).
   * The four corners are transformed individually so rotated rects are handled correctly.
   */
  rect(x: number, y: number, w: number, h: number): void {
    if (this._mode === 'scene') {
      this._pathOps.push(ScenePathOp.MOVE, ScenePathOp.LINE, ScenePathOp.LINE, ScenePathOp.LINE, ScenePathOp.CLOSE);
      this._pushPt(x, y);
      this._pushPt(x + w, y);
      this._pushPt(x + w, y + h);
      this._pushPt(x, y + h);
    } else {
      this._pathChunks.push(
        `M ${this._pt(x, y)} L ${this._pt(x + w, y)} L ${this._pt(x + w, y + h)} L ${this._pt(x, y + h)} Z`
      );
    }
    this._isNewSubpath = true;
  }

  /**
   * Adds an arc/circle sub-path to the current path.
   * Converts curved arcs into transformed cubic Bezier curves using the active
   * transformation matrix to preserve rotation and non-uniform scaling.
   */
  arc(cx: number, cy: number, r: number, startAngle: number, endAngle: number, anticlockwise: boolean = false): void {
    // Standardize sweep angle calculation
    let sweep = endAngle - startAngle;
    if (anticlockwise) {
      if (sweep > 0) {
        sweep = sweep - Math.PI * 2;
      } else if (sweep === 0) {
        return;
      }
    } else {
      if (sweep < 0) {
        sweep = sweep + Math.PI * 2;
      } else if (sweep === 0) {
        return;
      }
    }

    // If sweep is extremely large, cap it at 2 * PI
    const totalSweep = Math.min(Math.PI * 2, Math.abs(sweep));
    const signedSweep = anticlockwise ? -totalSweep : totalSweep;

    const maxSegmentAngle = Math.PI / 2; // 90 degrees
    const numSegments = Math.max(1, Math.ceil(totalSweep / maxSegmentAngle));
    const segmentSweep = signedSweep / numSegments;

    // Draw the segments
    for (let i = 0; i < numSegments; i++) {
      const a1 = startAngle + i * segmentSweep;
      const a2 = a1 + segmentSweep;

      const p0x = cx + r * Math.cos(a1);
      const p0y = cy + r * Math.sin(a1);
      const p3x = cx + r * Math.cos(a2);
      const p3y = cy + r * Math.sin(a2);

      const k = (4 / 3) * Math.tan((a2 - a1) / 4);

      const p1x = p0x - k * r * Math.sin(a1);
      const p1y = p0y + k * r * Math.cos(a1);
      const p2x = p3x + k * r * Math.sin(a2);
      const p2y = p3y - k * r * Math.cos(a2);

      if (i === 0) {
        // First segment start point
        if (this._isNewSubpath) {
          if (this._mode === 'scene') {
            this._pathOps.push(ScenePathOp.MOVE);
            this._pushPt(p0x, p0y);
          } else {
            this._pathChunks.push(`M ${this._pt(p0x, p0y)}`);
          }
          this._isNewSubpath = false;
        } else if (this._mode === 'scene') {
          this._pathOps.push(ScenePathOp.LINE);
          this._pushPt(p0x, p0y);
        } else {
          this._pathChunks.push(`L ${this._pt(p0x, p0y)}`);
        }
      }

      // Add the cubic Bezier curve to the path
      if (this._mode === 'scene') {
        this._pathOps.push(ScenePathOp.CURVE);
        this._pushPt(p1x, p1y);
        this._pushPt(p2x, p2y);
        this._pushPt(p3x, p3y);
      } else {
        this._pathChunks.push(`C ${this._pt(p1x, p1y)}, ${this._pt(p2x, p2y)}, ${this._pt(p3x, p3y)}`);
      }
    }
  }

  // ── Immediate draw calls ───────────────────────────────────────────────────

  private _resolveSceneFill(style: string | SvgGradient): ScenePaint | null {
    if (style instanceof SvgGradient) {
      return style.toScenePaint();
    }
    const color = parseColor(style);
    return color ? { color } : null;
  }

  fill(): void {
    if (this._mode === 'scene') {
      if (this._pathOps.length === 0) return;
      if (typeof this.fillStyle === 'string' && this._isTransparentFill(this.fillStyle)) return;
      const fill = this._resolveSceneFill(this.fillStyle);
      if (!fill) return;
      this._sceneElements.push(
        this._makeScenePath({ ops: this._pathOps.slice(), coords: this._pathCoords.slice() }, fill, true, null)
      );
      return;
    }
    if (this._pathChunks.length === 0) return;
    const fill = this._cssColor(this.fillStyle);
    if (this._isTransparentFill(fill)) return;
    this._elements.push(`<path d="${this._pathChunks.join(' ')}" fill="${fill}" fill-rule="evenodd"/>`);
  }

  stroke(): void {
    if (this._mode === 'scene') {
      if (this._pathOps.length === 0) return;
      const strokeColor = parseColor(this._cssColor(this.strokeStyle));
      const stroke = strokeColor
        ? { color: strokeColor, width: round3(this.lineWidth), dash: this._dashArray.filter(Number.isFinite) }
        : null;
      this._sceneElements.push(
        this._makeScenePath({ ops: this._pathOps.slice(), coords: this._pathCoords.slice() }, null, false, stroke)
      );
      return;
    }
    if (this._pathChunks.length === 0) return;
    const stroke = this._cssColor(this.strokeStyle);
    const dash = this._dashArray.length > 0
      ? ` stroke-dasharray="${this._dashArray.join(' ')}"`
      : '';
    this._elements.push(
      `<path d="${this._pathChunks.join(' ')}" fill="none" stroke="${stroke}" stroke-width="${this._n(this.lineWidth)}"${dash}/>`
    );
  }

  /** Fills a rectangle directly (without modifying the current path). */
  fillRect(x: number, y: number, w: number, h: number): void {
    if (this._mode === 'scene') {
      if (typeof this.fillStyle === 'string' && this._isTransparentFill(this.fillStyle)) return;
      const fill = this._resolveSceneFill(this.fillStyle);
      if (!fill) return;
      this._sceneElements.push(this._makeScenePath(this._rectCommands(x, y, w, h), fill, false, null));
      return;
    }
    const fill = this._cssColor(this.fillStyle);
    if (this._isTransparentFill(fill)) return;
    const d = `M ${this._pt(x, y)} L ${this._pt(x + w, y)} L ${this._pt(x + w, y + h)} L ${this._pt(x, y + h)} Z`;
    this._elements.push(`<path d="${d}" fill="${fill}"/>`);
  }

  /**
   * Strokes a rectangle directly.
   * Supports the dashed/dotted border styles used in the QR border renderer.
   */
  strokeRect(x: number, y: number, w: number, h: number): void {
    if (this._mode === 'scene') {
      const strokeColor = parseColor(this._cssColor(this.strokeStyle));
      const stroke = strokeColor
        ? { color: strokeColor, width: round3(this.lineWidth), dash: this._dashArray.filter(Number.isFinite) }
        : null;
      this._sceneElements.push(this._makeScenePath(this._rectCommands(x, y, w, h), null, false, stroke));
      return;
    }
    const d = `M ${this._pt(x, y)} L ${this._pt(x + w, y)} L ${this._pt(x + w, y + h)} L ${this._pt(x, y + h)} Z`;
    const stroke = this._cssColor(this.strokeStyle);
    const dash = this._dashArray.length > 0
      ? ` stroke-dasharray="${this._dashArray.join(' ')}"`
      : '';
    this._elements.push(
      `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${this._n(this.lineWidth)}"${dash}/>`
    );
  }

  /**
   * No-op: In the QR renderer, clearRect is always followed by a fillRect with
   * the background colour, so the area will be properly painted over.
   */
  clearRect(_x: number, _y: number, _w: number, _h: number): void {
    // Intentional no-op for SVG export (see comment above)
  }

  /** Measures text width for layout calculations. */
  measureText(text: string): Pick<TextMetrics, 'width'> {
    return { width: this._textWidth(text) };
  }

  /** Renders text as an SVG <text> element or a direct SceneText element. */
  fillText(text: string, x: number, y: number, maxWidth?: number): void {
    const fill = this._cssColor(this.fillStyle);
    const [tx, ty] = this._applyTransform(x, y);
    const anchor = this._svgTextAnchor(this.textAlign);
    const baseline = this._svgDominantBaseline(this.textBaseline);
    const font = parseCanvasFont(this.font);
    const squeeze = maxWidth !== undefined && maxWidth > 0 && this._textWidth(text) > maxWidth;

    if (this._mode === 'scene') {
      if (!text) return;
      const fontSize = round3(font.fontSize) > 0 ? round3(font.fontSize) : 16;
      const textLength = squeeze && maxWidth !== undefined ? round3(maxWidth) : null;
      this._sceneElements.push({
        kind: 'text',
        codes: toLatin1Codes(text),
        x: round3(tx),
        y: round3(ty) + (BASELINE_SHIFT[baseline] || 0) * fontSize,
        color: parseColor(fill) || BLACK,
        fontSize,
        bold: /\bbold\b|\b[6-9]00\b/.test(font.fontWeight),
        anchor,
        textLength: textLength !== null && textLength > 0 ? textLength : null,
        matrix: null,
        clips: [],
      });
      return;
    }

    const textLengthAttr = squeeze && maxWidth !== undefined
      ? ` textLength="${this._n(maxWidth)}" lengthAdjust="spacingAndGlyphs"`
      : '';

    // SVG has no `font` presentation attribute, so the canvas shorthand is split into its parts (#1467).
    const styleAttr = font.fontStyle === 'normal' ? '' : ` font-style="${font.fontStyle}"`;
    this._elements.push(
      `<text x="${this._n(tx)}" y="${this._n(ty)}" fill="${fill}" font-family="${this._escapeAttr(font.fontFamily)}" font-size="${this._n(font.fontSize)}" font-weight="${font.fontWeight}"${styleAttr} text-anchor="${anchor}" dominant-baseline="${baseline}"${textLengthAttr}>${this._escapeText(text)}</text>`
    );
  }

  /** Text width from a real canvas when one is available, else estimated from the font size. */
  private _textWidth(text: string): number {
    try {
      const measuringCtx = getMeasuringContext();
      if (measuringCtx && typeof measuringCtx.measureText === 'function') {
        measuringCtx.font = this.font;
        const metrics = measuringCtx.measureText(text);
        if (metrics && typeof metrics.width === 'number' && metrics.width > 0) {
          return metrics.width;
        }
      }
    } catch (_e) {
      // Fall back to the estimate below
    }
    return text.length * parseCanvasFont(this.font).fontSize * 0.55;
  }

  private _getTransformAttr(): string {
    const t = this._transform;
    const isIdentity = t.a === 1 && t.b === 0 && t.c === 0 && t.d === 1 && t.e === 0 && t.f === 0;
    return isIdentity ? '' : ` transform="matrix(${this._n(t.a)} ${this._n(t.b)} ${this._n(t.c)} ${this._n(t.d)} ${this._n(t.e)} ${this._n(t.f)})"`;
  }

  /**
   * Draws an image into the SVG as a base64-encoded <image> element.
   * Supports standard 3-parameter, 5-parameter, and 9-parameter image drawing operations
   * and applies matrix transformations directly to preserve rotation, skew, and scaling.
   */
  drawImage(image: CanvasImageSource | SvgImageRef, ...args: number[]): void {
    // Only images with a URL can be embedded; a canvas or bitmap source draws nothing here.
    const ref: SvgImageRef | null = 'src' in image && typeof image.src === 'string' ? image : null;
    const href = ref?.src ?? '';
    if (!ref || !href) return;

    let dx = 0;
    let dy = 0;
    let dw = 0;
    let dh = 0;

    let sx = 0;
    let sy = 0;
    let sw = 0;
    let sh = 0;
    let isSubImage = false;

    if (args.length === 2) {
      // 3-parameter: drawImage(image, dx, dy)
      dx = args[0];
      dy = args[1];
      dw = ref.naturalWidth || ref.width || 0;
      dh = ref.naturalHeight || ref.height || 0;
    } else if (args.length === 4) {
      // 5-parameter: drawImage(image, dx, dy, dw, dh)
      dx = args[0];
      dy = args[1];
      dw = args[2];
      dh = args[3];
    } else if (args.length === 8) {
      // 9-parameter: drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh)
      sx = args[0];
      sy = args[1];
      sw = args[2];
      sh = args[3];
      dx = args[4];
      dy = args[5];
      dw = args[6];
      dh = args[7];
      isSubImage = true;
    } else {
      return;
    }

    if (this._mode === 'scene') {
      const localMatrix = toSceneMatrix(this._transform, true);
      if (isSubImage) {
        const rdx = round3(dx);
        const rdy = round3(dy);
        const rdw = round3(dw);
        const rdh = round3(dh);
        const rsx = round3(sx);
        const rsy = round3(sy);
        const rsw = round3(sw);
        const rsh = round3(sh);
        const imgWidth = round3(ref.naturalWidth || ref.width || sw);
        const imgHeight = round3(ref.naturalHeight || ref.height || sh);
        if (imgWidth > 0 && imgHeight > 0) {
          let matrix = compose(localMatrix, [1, 0, 0, 1, rdx, rdy]);
          if (rsw > 0 && rsh > 0) {
            matrix = compose(matrix, [rdw / rsw, 0, 0, rdh / rsh, (-rsx * rdw) / rsw, (-rsy * rdh) / rsh]);
          }
          const clip: SceneClip = [
            apply(localMatrix, rdx, rdy),
            apply(localMatrix, rdx + rdw, rdy),
            apply(localMatrix, rdx + rdw, rdy + rdh),
            apply(localMatrix, rdx, rdy + rdh),
          ];
          this._sceneElements.push({
            kind: 'image',
            href,
            x: 0,
            y: 0,
            width: imgWidth,
            height: imgHeight,
            matrix,
            clips: [clip],
          });
        }
      } else {
        const rdw = round3(dw);
        const rdh = round3(dh);
        if (rdw > 0 && rdh > 0) {
          this._sceneElements.push({
            kind: 'image',
            href,
            x: round3(dx),
            y: round3(dy),
            width: rdw,
            height: rdh,
            matrix: localMatrix,
            clips: [],
          });
        }
      }
      return;
    }

    const tAttr = this._getTransformAttr();

    if (isSubImage) {
      const imgWidth = ref.naturalWidth || ref.width || sw;
      const imgHeight = ref.naturalHeight || ref.height || sh;

      if (tAttr) {
        this._elements.push(
          `<g${tAttr}>`,
          `  <svg x="${this._n(dx)}" y="${this._n(dy)}" width="${this._n(dw)}" height="${this._n(dh)}" viewBox="${this._n(sx)} ${this._n(sy)} ${this._n(sw)} ${this._n(sh)}" preserveAspectRatio="none">`,
          `    <image href="${this._escapeAttr(href)}" x="0" y="0" width="${this._n(imgWidth)}" height="${this._n(imgHeight)}" preserveAspectRatio="none"/>`,
          `  </svg>`,
          `</g>`
        );
      } else {
        this._elements.push(
          `<svg x="${this._n(dx)}" y="${this._n(dy)}" width="${this._n(dw)}" height="${this._n(dh)}" viewBox="${this._n(sx)} ${this._n(sy)} ${this._n(sw)} ${this._n(sh)}" preserveAspectRatio="none">`,
          `  <image href="${this._escapeAttr(href)}" x="0" y="0" width="${this._n(imgWidth)}" height="${this._n(imgHeight)}" preserveAspectRatio="none"/>`,
          `</svg>`
        );
      }
    } else {
      this._elements.push(
        `<image href="${this._escapeAttr(href)}" x="${this._n(dx)}" y="${this._n(dy)}" width="${this._n(dw)}" height="${this._n(dh)}" preserveAspectRatio="xMidYMid meet"${tAttr}/>`
      );
    }
  }

  setLineDash(segments: number[]): void {
    this._dashArray = [...segments];
  }

  /**
   * Returns the captured drawing operations as a flat {@link SvgScene}
   * without XML serialization or DOM parsing.
   */
  toScene(): SvgScene {
    return {
      width: this._width,
      height: this._height,
      title: this.title?.trim() || 'QR Code',
      elements: this._sceneElements,
    };
  }

  // ── SVG serialization ──────────────────────────────────────────────────────

  /**
   * Returns the complete SVG document as a string.
   */
  serialize(): string {
    const titleTag = this.title ? `  <title>${this._escapeText(this.title)}</title>` : '';
    const descTag = this.description ? `  <desc>${this._escapeText(this.description)}</desc>` : '';

    const defs = this._gradients.length > 0
      ? [
          `  <defs>`,
          ...this._gradients.map(g => g.toSvgString()),
          `  </defs>`
        ]
      : [];

    const lines = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"`,
      `     width="${this._width}" height="${this._height}"`,
      `     viewBox="0 0 ${this._width} ${this._height}">`,
    ];

    if (titleTag) {
      lines.push(titleTag);
    }
    if (descTag) {
      lines.push(descTag);
    }

    lines.push(...defs);
    lines.push(...this._elements);
    lines.push(`</svg>`);

    return lines.join('\n');
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private _cssColor(color: string | SvgGradient): string {
    if (color instanceof SvgGradient) {
      return `url(#${color.id})`;
    }
    return color || 'none';
  }

  private _isTransparentFill(fill: string): boolean {
    const normalized = fill.trim().toLowerCase();
    return normalized === 'transparent' || normalized === 'none';
  }

  private _svgTextAnchor(align: string): 'start' | 'middle' | 'end' {
    switch (align) {
      case 'center': return 'middle';
      case 'right': case 'end': return 'end';
      default: return 'start';
    }
  }

  private _svgDominantBaseline(baseline: string): string {
    switch (baseline) {
      case 'middle': return 'middle';
      case 'top': case 'hanging': return 'hanging';
      case 'bottom': case 'ideographic': return 'ideographic';
      default: return 'auto';
    }
  }

  private _escapeAttr(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  private _escapeText(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
}
