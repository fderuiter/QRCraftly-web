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

import type { Matrix, RgbColor, ScenePaint } from './sceneTypes';
import { BLACK, normalizeStops, parseColor } from './svgValues';

/** Rounds a coordinate or scalar to 3 decimal places and normalizes `-0` to `0`. */
export const round3 = (v: number): number => {
  const rounded = Math.round(v * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
};

/** Returns true when `m` is `null` or equals the 2D identity matrix `[1, 0, 0, 1, 0, 0]`. */
export const isIdentityMatrix = (m: Matrix | null): boolean =>
  m === null || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0);

/** Returns `null` for an identity matrix, or the (optionally rounded) tuple matrix otherwise. */
export const toNonIdentityMatrix = (m: Matrix | null, round = false): Matrix | null => {
  if (isIdentityMatrix(m) || !m) return null;
  return round
    ? [round3(m[0]), round3(m[1]), round3(m[2]), round3(m[3]), round3(m[4]), round3(m[5])]
    : m;
};

/**
 * Shared gradient descriptor created by {@link VectorContext}.
 * Caches its {@link ScenePaint} resolution so multiple paths sharing the same gradient
 * retain identical {@link SceneGradient} object references for PDF shading deduplication.
 */
export abstract class VectorGradient implements CanvasGradient {
  public readonly id: string;
  public readonly transform: Matrix | null;
  public readonly stops: Array<{ offset: number; color: string }> = [];
  private _cachedScenePaint: ScenePaint | null = null;

  constructor(id: string, transform: Matrix | null) {
    this.id = id;
    this.transform = transform;
  }

  addColorStop(offset: number, color: string): void {
    this.stops.push({ offset, color });
    this._cachedScenePaint = null;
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
        transform: toNonIdentityMatrix(this.transform),
      },
    };
    return this._cachedScenePaint;
  }

  abstract readonly gradientType: 'linear' | 'radial';
  protected abstract toSceneCoords(): number[];
}

export class VectorRadialGradient extends VectorGradient {
  readonly gradientType = 'radial' as const;
  public readonly x0: number;
  public readonly y0: number;
  public readonly r0: number;
  public readonly x1: number;
  public readonly y1: number;
  public readonly r1: number;

  constructor(id: string, x0: number, y0: number, r0: number, x1: number, y1: number, r1: number, transform: Matrix | null) {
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
}

export class VectorLinearGradient extends VectorGradient {
  readonly gradientType = 'linear' as const;
  public readonly x0: number;
  public readonly y0: number;
  public readonly x1: number;
  public readonly y1: number;

  constructor(id: string, x0: number, y0: number, x1: number, y1: number, transform: Matrix | null) {
    super(id, transform);
    this.x0 = x0;
    this.y0 = y0;
    this.x1 = x1;
    this.y1 = y1;
  }

  protected toSceneCoords(): number[] {
    return [this.x0, this.y0, this.x1, this.y1];
  }
}

/** Normalized paint value passed from {@link VectorContext} to a {@link VectorBackend}. */
export type VectorPaint = string | VectorGradient;

/** Four transformed and rounded rectangle corners: `[x0, y0, x1, y1, x2, y2, x3, y3]`. */
export type RectQuad = readonly [number, number, number, number, number, number, number, number];

/** Normalized text draw instruction emitted by {@link VectorContext}. */
export interface VectorTextDraw {
  text: string;
  x: number;
  y: number;
  paint: VectorPaint;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  fontStyle: string;
  anchor: 'start' | 'middle' | 'end';
  baseline: string;
  textLength: number | null;
}

/** Normalized 3- or 5-parameter image draw instruction emitted by {@link VectorContext}. */
export interface VectorImageDraw {
  href: string;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  matrix: Matrix | null;
}

/** Normalized 9-parameter sub-image draw instruction emitted by {@link VectorContext}. */
export interface VectorSubImageDraw extends VectorImageDraw {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  imgWidth: number;
  imgHeight: number;
}

/** Narrow output interface implemented by SVG XML and direct scene backends. */
export interface VectorBackend {
  registerGradient(gradient: VectorGradient): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  rect(quad: RectQuad): void;
  fill(paint: VectorPaint): void;
  stroke(paint: VectorPaint, lineWidth: number, dash: readonly number[]): void;
  fillRect(quad: RectQuad, paint: VectorPaint): void;
  strokeRect(quad: RectQuad, paint: VectorPaint, lineWidth: number, dash: readonly number[]): void;
  fillText(draw: VectorTextDraw): void;
  drawImage(draw: VectorImageDraw): void;
  drawSubImage(draw: VectorSubImageDraw): void;
}
