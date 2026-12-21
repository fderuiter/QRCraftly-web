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

import type { Matrix } from './sceneTypes';
import {
  toNonIdentityMatrix,
  VectorGradient,
  VectorLinearGradient,
  VectorRadialGradient,
  type RectQuad,
  type VectorBackend,
  type VectorImageDraw,
  type VectorPaint,
  type VectorSubImageDraw,
  type VectorTextDraw,
} from './vectorBackend';

const escapeAttr = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeText = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const formatPaintAttr = (paint: VectorPaint): string =>
  paint instanceof VectorGradient ? `url(#${paint.id})` : escapeAttr(paint);

const formatQuadPath = (q: RectQuad): string =>
  `M ${q[0]} ${q[1]} L ${q[2]} ${q[3]} L ${q[4]} ${q[5]} L ${q[6]} ${q[7]} Z`;

const formatTransformAttr = (m: Matrix | null): string =>
  m ? ` transform="matrix(${m[0]} ${m[1]} ${m[2]} ${m[3]} ${m[4]} ${m[5]})"` : '';

const formatGradientXml = (grad: VectorGradient): string => {
  const stopsXml = grad.stops
    .map((stop) => `      <stop offset="${stop.offset * 100}%" stop-color="${escapeAttr(stop.color)}" />`)
    .join('\n');
  const t = toNonIdentityMatrix(grad.transform);
  const transformAttr = t ? ` gradientTransform="matrix(${t[0]} ${t[1]} ${t[2]} ${t[3]} ${t[4]} ${t[5]})"` : '';

  if (grad instanceof VectorRadialGradient) {
    const frAttr = grad.r0 > 0 ? ` fr="${grad.r0}"` : '';
    return [
      `    <radialGradient id="${grad.id}" cx="${grad.x1}" cy="${grad.y1}" r="${grad.r1}" fx="${grad.x0}" fy="${grad.y0}"${frAttr} gradientUnits="userSpaceOnUse"${transformAttr}>`,
      stopsXml,
      `    </radialGradient>`,
    ].join('\n');
  }

  if (grad instanceof VectorLinearGradient) {
    return [
      `    <linearGradient id="${grad.id}" x1="${grad.x0}" y1="${grad.y0}" x2="${grad.x1}" y2="${grad.y1}" gradientUnits="userSpaceOnUse"${transformAttr}>`,
      stopsXml,
      `    </linearGradient>`,
    ].join('\n');
  }

  return '';
};

/**
 * SVG XML backend for {@link VectorContext}.
 * Allocates only XML string and gradient definition buffers and exposes {@link serialize}.
 */
export class SvgXmlBackend implements VectorBackend {
  public title?: string;
  public description?: string;

  private readonly _width: number;
  private readonly _height: number;
  private _elements: string[] = [];
  private _pathChunks: string[] = [];
  private _gradients: VectorGradient[] = [];

  constructor(width: number, height: number, title?: string, description?: string) {
    this._width = width;
    this._height = height;
    this.title = title;
    this.description = description;
  }

  registerGradient(gradient: VectorGradient): void {
    this._gradients.push(gradient);
  }

  beginPath(): void {
    this._pathChunks.length = 0;
  }

  closePath(): void {
    this._pathChunks.push('Z');
  }

  moveTo(x: number, y: number): void {
    this._pathChunks.push(`M ${x} ${y}`);
  }

  lineTo(x: number, y: number): void {
    this._pathChunks.push(`L ${x} ${y}`);
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this._pathChunks.push(`Q ${cpx} ${cpy} ${x} ${y}`);
  }

  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void {
    this._pathChunks.push(`C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${x} ${y}`);
  }

  rect(quad: RectQuad): void {
    this._pathChunks.push(formatQuadPath(quad));
  }

  fill(paint: VectorPaint): void {
    if (this._pathChunks.length === 0) return;
    this._elements.push(`<path d="${this._pathChunks.join(' ')}" fill="${formatPaintAttr(paint)}" fill-rule="evenodd"/>`);
  }

  stroke(paint: VectorPaint, lineWidth: number, dash: readonly number[]): void {
    if (this._pathChunks.length === 0) return;
    const dashAttr = dash.length > 0 ? ` stroke-dasharray="${dash.join(' ')}"` : '';
    this._elements.push(
      `<path d="${this._pathChunks.join(' ')}" fill="none" stroke="${formatPaintAttr(paint)}" stroke-width="${lineWidth}"${dashAttr}/>`
    );
  }

  fillRect(quad: RectQuad, paint: VectorPaint): void {
    this._elements.push(`<path d="${formatQuadPath(quad)}" fill="${formatPaintAttr(paint)}"/>`);
  }

  strokeRect(quad: RectQuad, paint: VectorPaint, lineWidth: number, dash: readonly number[]): void {
    const dashAttr = dash.length > 0 ? ` stroke-dasharray="${dash.join(' ')}"` : '';
    this._elements.push(
      `<path d="${formatQuadPath(quad)}" fill="none" stroke="${formatPaintAttr(paint)}" stroke-width="${lineWidth}"${dashAttr}/>`
    );
  }

  fillText(draw: VectorTextDraw): void {
    const textLengthAttr =
      draw.textLength !== null ? ` textLength="${draw.textLength}" lengthAdjust="spacingAndGlyphs"` : '';
    // SVG has no `font` presentation attribute, so the canvas shorthand is split into its parts (#1467).
    const styleAttr = draw.fontStyle === 'normal' ? '' : ` font-style="${draw.fontStyle}"`;
    this._elements.push(
      `<text x="${draw.x}" y="${draw.y}" fill="${formatPaintAttr(draw.paint)}" font-family="${escapeAttr(draw.fontFamily)}" font-size="${draw.fontSize}" font-weight="${draw.fontWeight}"${styleAttr} text-anchor="${draw.anchor}" dominant-baseline="${draw.baseline}"${textLengthAttr}>${escapeText(draw.text)}</text>`
    );
  }

  drawImage(draw: VectorImageDraw): void {
    const tAttr = formatTransformAttr(draw.matrix);
    this._elements.push(
      `<image href="${escapeAttr(draw.href)}" x="${draw.dx}" y="${draw.dy}" width="${draw.dw}" height="${draw.dh}" preserveAspectRatio="xMidYMid meet"${tAttr}/>`
    );
  }

  drawSubImage(draw: VectorSubImageDraw): void {
    const tAttr = formatTransformAttr(draw.matrix);
    const svgOpen = `<svg x="${draw.dx}" y="${draw.dy}" width="${draw.dw}" height="${draw.dh}" viewBox="${draw.sx} ${draw.sy} ${draw.sw} ${draw.sh}" preserveAspectRatio="none">`;
    const imgTag = `<image href="${escapeAttr(draw.href)}" x="0" y="0" width="${draw.imgWidth}" height="${draw.imgHeight}" preserveAspectRatio="none"/>`;

    if (tAttr) {
      this._elements.push(`<g${tAttr}>`, `  ${svgOpen}`, `    ${imgTag}`, `  </svg>`, `</g>`);
    } else {
      this._elements.push(svgOpen, `  ${imgTag}`, `</svg>`);
    }
  }

  /** Returns the complete SVG XML document string. */
  serialize(): string {
    const titleTag = this.title ? `  <title>${escapeText(this.title)}</title>` : '';
    const descTag = this.description ? `  <desc>${escapeText(this.description)}</desc>` : '';

    const defs =
      this._gradients.length > 0
        ? [`  <defs>`, ...this._gradients.map(formatGradientXml), `  </defs>`]
        : [];

    const lines = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"`,
      `     width="${this._width}" height="${this._height}"`,
      `     viewBox="0 0 ${this._width} ${this._height}">`,
    ];

    if (titleTag) lines.push(titleTag);
    if (descTag) lines.push(descTag);

    lines.push(...defs);
    lines.push(...this._elements);
    lines.push(`</svg>`);

    return lines.join('\n');
  }
}
