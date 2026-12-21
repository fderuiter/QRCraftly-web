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

import type { RenderSurface, SurfaceImageRef } from '@/packages/qr-matrix/canvas';
import { parseCanvasFont } from './canvasFont';
import type { Matrix } from './sceneTypes';
import { apply, compose, parseColor } from './svgValues';
import { measureCanvasTextWidth } from './textMeasure';
import {
  round3,
  toNonIdentityMatrix,
  VectorGradient,
  VectorLinearGradient,
  VectorRadialGradient,
  type RectQuad,
  type VectorBackend,
  type VectorPaint,
} from './vectorBackend';

type SurfacePaint = string | CanvasGradient | CanvasPattern;

interface ContextState {
  transform: Matrix | null;
  fillStyle: SurfacePaint;
  strokeStyle: SurfacePaint;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  dashArray: number[];
}

const VALID_HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const VALID_RGB_COLOR_RE = /^rgb\(\s*\d+(?:\.\d+)?%?\s*,\s*\d+(?:\.\d+)?%?\s*,\s*\d+(?:\.\d+)?%?\s*\)$/i;
const VALID_RGBA_COLOR_RE =
  /^rgba\(\s*\d+(?:\.\d+)?%?\s*,\s*\d+(?:\.\d+)?%?\s*,\s*\d+(?:\.\d+)?%?\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)%?\s*\)$/i;
const VALID_KEYWORD_COLOR_RE = /^[a-z]+$/i;

const isValidCssColor = (color: string): boolean =>
  VALID_HEX_COLOR_RE.test(color) ||
  VALID_RGB_COLOR_RE.test(color) ||
  VALID_RGBA_COLOR_RE.test(color) ||
  VALID_KEYWORD_COLOR_RE.test(color);

const normalizePaint = (style: SurfacePaint): VectorPaint | null => {
  if (style instanceof VectorGradient) return style;
  if (typeof style !== 'string') return null;
  const trimmed = style.trim();
  if (parseColor(trimmed) === null) return null;
  return isValidCssColor(trimmed) ? trimmed : '#000000';
};

const svgTextAnchor = (align: CanvasTextAlign): 'start' | 'middle' | 'end' => {
  switch (align) {
    case 'center':
      return 'middle';
    case 'right':
    case 'end':
      return 'end';
    default:
      return 'start';
  }
};

const svgDominantBaseline = (baseline: CanvasTextBaseline): string => {
  switch (baseline) {
    case 'middle':
      return 'middle';
    case 'top':
    case 'hanging':
      return 'hanging';
    case 'bottom':
    case 'ideographic':
      return 'ideographic';
    default:
      return 'auto';
  }
};

/**
 * Shared Canvas2D-compatible vector drawing frontend implementing {@link RenderSurface}.
 * Owns transform stack, style state, path arc decomposition, gradient creation, and
 * edge-case normalization, delegating output emission to a pluggable {@link VectorBackend}.
 */
export class VectorContext<B extends VectorBackend = VectorBackend> implements RenderSurface {
  // Public style properties (mirrors CanvasRenderingContext2D)
  fillStyle: SurfacePaint = '#000000';
  strokeStyle: SurfacePaint = '#000000';
  lineWidth: number = 1;
  font: string = '10px sans-serif';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';

  // Mock canvas property for compatibility with drawQR signature
  readonly canvas: { width: number; height: number };

  protected readonly _backend: B;
  private _transform: Matrix | null = null;
  private _stateStack: ContextState[] = [];
  private _dashArray: number[] = [];
  private _isNewSubpath: boolean = true;
  private _hasPath: boolean = false;
  private _radialGradientCount = 0;
  private _linearGradientCount = 0;

  constructor(width: number, height: number, backend: B) {
    this.canvas = { width, height };
    this._backend = backend;
  }

  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): VectorRadialGradient {
    this._radialGradientCount++;
    const id = `radial-grad-${this._radialGradientCount}`;
    const grad = new VectorRadialGradient(id, x0, y0, r0, x1, y1, r1, this._transform);
    this._backend.registerGradient(grad);
    return grad;
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): VectorLinearGradient {
    this._linearGradientCount++;
    const id = `linear-grad-${this._linearGradientCount}`;
    const grad = new VectorLinearGradient(id, x0, y0, x1, y1, this._transform);
    this._backend.registerGradient(grad);
    return grad;
  }

  // ── Transform helpers ──────────────────────────────────────────────────────

  private _transformPt(x: number, y: number): [number, number] {
    const [tx, ty] = apply(this._transform, x, y);
    return [round3(tx), round3(ty)];
  }

  private _rectQuad(x: number, y: number, w: number, h: number): RectQuad {
    const x2 = x + w;
    const y2 = y + h;
    const [x0, y0] = this._transformPt(x, y);
    const [x1, y1] = this._transformPt(x2, y);
    const [rx2, ry2] = this._transformPt(x2, y2);
    const [x3, y3] = this._transformPt(x, y2);
    return [x0, y0, x1, y1, rx2, ry2, x3, y3];
  }

  // ── State management ───────────────────────────────────────────────────────

  save(): void {
    this._stateStack.push({
      transform: this._transform,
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
    this._transform = compose(this._transform, [sx, 0, 0, sy, 0, 0]);
  }

  translate(tx: number, ty: number): void {
    this._transform = compose(this._transform, [1, 0, 0, 1, tx, ty]);
  }

  rotate(angle: number): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this._transform = compose(this._transform, [cos, sin, -sin, cos, 0, 0]);
  }

  setLineDash(segments: number[]): void {
    this._dashArray = segments.filter(Number.isFinite);
  }

  // ── Path API ───────────────────────────────────────────────────────────────

  beginPath(): void {
    this._backend.beginPath();
    this._isNewSubpath = true;
    this._hasPath = false;
  }

  closePath(): void {
    this._backend.closePath();
    this._isNewSubpath = true;
    this._hasPath = true;
  }

  moveTo(x: number, y: number): void {
    const [tx, ty] = this._transformPt(x, y);
    this._backend.moveTo(tx, ty);
    this._isNewSubpath = false;
    this._hasPath = true;
  }

  lineTo(x: number, y: number): void {
    const [tx, ty] = this._transformPt(x, y);
    this._backend.lineTo(tx, ty);
    this._isNewSubpath = false;
    this._hasPath = true;
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    const [tcpx, tcpy] = this._transformPt(cpx, cpy);
    const [tx, ty] = this._transformPt(x, y);
    this._backend.quadraticCurveTo(tcpx, tcpy, tx, ty);
    this._isNewSubpath = false;
    this._hasPath = true;
  }

  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void {
    const [tcp1x, tcp1y] = this._transformPt(cp1x, cp1y);
    const [tcp2x, tcp2y] = this._transformPt(cp2x, cp2y);
    const [tx, ty] = this._transformPt(x, y);
    this._backend.bezierCurveTo(tcp1x, tcp1y, tcp2x, tcp2y, tx, ty);
    this._isNewSubpath = false;
    this._hasPath = true;
  }

  /**
   * Adds a rectangular sub-path to the current path (with transform applied).
   * The four corners are transformed individually so rotated rects are handled correctly.
   */
  rect(x: number, y: number, w: number, h: number): void {
    this._backend.rect(this._rectQuad(x, y, w, h));
    this._isNewSubpath = true;
    this._hasPath = true;
  }

  /**
   * Adds an arc/circle sub-path to the current path.
   * Converts curved arcs into transformed cubic Bezier curves using the active
   * transformation matrix to preserve rotation and non-uniform scaling.
   */
  arc(cx: number, cy: number, r: number, startAngle: number, endAngle: number, anticlockwise: boolean = false): void {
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

    const totalSweep = Math.min(Math.PI * 2, Math.abs(sweep));
    const signedSweep = anticlockwise ? -totalSweep : totalSweep;

    const maxSegmentAngle = Math.PI / 2;
    const numSegments = Math.max(1, Math.ceil(totalSweep / maxSegmentAngle));
    const segmentSweep = signedSweep / numSegments;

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
        const [tp0x, tp0y] = this._transformPt(p0x, p0y);
        if (this._isNewSubpath) {
          this._backend.moveTo(tp0x, tp0y);
          this._isNewSubpath = false;
        } else {
          this._backend.lineTo(tp0x, tp0y);
        }
      }

      const [tp1x, tp1y] = this._transformPt(p1x, p1y);
      const [tp2x, tp2y] = this._transformPt(p2x, p2y);
      const [tp3x, tp3y] = this._transformPt(p3x, p3y);
      this._backend.bezierCurveTo(tp1x, tp1y, tp2x, tp2y, tp3x, tp3y);
      this._hasPath = true;
    }
  }

  // ── Immediate draw calls ───────────────────────────────────────────────────

  fill(): void {
    if (!this._hasPath) return;
    const paint = normalizePaint(this.fillStyle);
    if (!paint) return;
    this._backend.fill(paint);
  }

  stroke(): void {
    if (!this._hasPath) return;
    const paint = normalizePaint(this.strokeStyle);
    if (!paint) return;
    this._backend.stroke(paint, round3(this.lineWidth), this._dashArray);
  }

  /** Fills a rectangle directly (without modifying the current path). */
  fillRect(x: number, y: number, w: number, h: number): void {
    const paint = normalizePaint(this.fillStyle);
    if (!paint) return;
    this._backend.fillRect(this._rectQuad(x, y, w, h), paint);
  }

  /** Strokes a rectangle directly, supporting dashed/dotted border styles. */
  strokeRect(x: number, y: number, w: number, h: number): void {
    const paint = normalizePaint(this.strokeStyle);
    if (!paint) return;
    this._backend.strokeRect(this._rectQuad(x, y, w, h), paint, round3(this.lineWidth), this._dashArray);
  }

  /**
   * No-op: In the QR renderer, clearRect is always followed by a fillRect with
   * the background colour, so the area will be properly painted over.
   */
  clearRect(_x: number, _y: number, _w: number, _h: number): void {
    // Intentional no-op for vector export
  }

  /** Measures text width for layout calculations. */
  measureText(text: string): Pick<TextMetrics, 'width'> {
    return { width: measureCanvasTextWidth(text, this.font) };
  }

  /** Renders text via the active backend with normalized font, guards, and alignment. */
  fillText(text: string, x: number, y: number, maxWidth?: number): void {
    if (!text) return;
    const paint = normalizePaint(this.fillStyle);
    if (!paint) return;

    const [tx, ty] = this._transformPt(x, y);
    const font = parseCanvasFont(this.font);
    const roundedSize = round3(font.fontSize);
    const fontSize = roundedSize > 0 ? roundedSize : 16;
    const squeeze = maxWidth !== undefined && maxWidth > 0 && measureCanvasTextWidth(text, this.font) > maxWidth;
    const roundedMaxWidth = squeeze && maxWidth !== undefined ? round3(maxWidth) : null;
    const textLength = roundedMaxWidth !== null && roundedMaxWidth > 0 ? roundedMaxWidth : null;

    this._backend.fillText({
      text,
      x: tx,
      y: ty,
      paint,
      fontFamily: font.fontFamily,
      fontSize,
      fontWeight: font.fontWeight,
      fontStyle: font.fontStyle,
      anchor: svgTextAnchor(this.textAlign),
      baseline: svgDominantBaseline(this.textBaseline),
      textLength,
    });
  }

  /**
   * Draws an image via the active backend.
   * Supports 3-parameter, 5-parameter, and 9-parameter drawImage signatures and
   * enforces positive dimension guards consistently across all backends.
   */
  drawImage(image: CanvasImageSource | SurfaceImageRef, dx: number, dy: number): void;
  drawImage(image: CanvasImageSource | SurfaceImageRef, dx: number, dy: number, dw: number, dh: number): void;
  drawImage(
    image: CanvasImageSource | SurfaceImageRef,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ): void;
  drawImage(image: CanvasImageSource | SurfaceImageRef, ...args: number[]): void {
    // Only images with a URL can be embedded; a canvas or bitmap source draws nothing here.
    const ref: SurfaceImageRef | null = 'src' in image && typeof image.src === 'string' ? image : null;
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
      dx = args[0];
      dy = args[1];
      dw = ref.naturalWidth || ref.width || 0;
      dh = ref.naturalHeight || ref.height || 0;
    } else if (args.length === 4) {
      dx = args[0];
      dy = args[1];
      dw = args[2];
      dh = args[3];
    } else if (args.length === 8) {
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

    const rdx = round3(dx);
    const rdy = round3(dy);
    const rdw = round3(dw);
    const rdh = round3(dh);
    if (!(rdw > 0 && rdh > 0)) return;

    const matrix = toNonIdentityMatrix(this._transform, true);

    if (isSubImage) {
      const rsx = round3(sx);
      const rsy = round3(sy);
      const rsw = round3(sw);
      const rsh = round3(sh);
      const imgWidth = round3(ref.naturalWidth || ref.width || sw);
      const imgHeight = round3(ref.naturalHeight || ref.height || sh);
      if (!(imgWidth > 0 && imgHeight > 0)) return;

      this._backend.drawSubImage({
        href,
        dx: rdx,
        dy: rdy,
        dw: rdw,
        dh: rdh,
        sx: rsx,
        sy: rsy,
        sw: rsw,
        sh: rsh,
        imgWidth,
        imgHeight,
        matrix,
      });
    } else {
      this._backend.drawImage({
        href,
        dx: rdx,
        dy: rdy,
        dw: rdw,
        dh: rdh,
        matrix,
      });
    }
  }
}
