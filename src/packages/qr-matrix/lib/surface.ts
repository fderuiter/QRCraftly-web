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

/**
 * The drawing surface every renderer in this package draws on (#1604): a canvas 2D context, or
 * the SVG export's SvgContext, which records the same calls as SVG. It lists only the parts of
 * the canvas API the drawing code uses, so a call outside it fails to compile instead of failing
 * at SVG export time.
 *
 * The optional members are canvas features the SVG context does not reproduce: reading pixels,
 * line caps and joins, and compositing. Code that needs pixels checks for `getImageData` first.
 */
/** Structural image reference that non-DOM surfaces (such as SvgContext) can embed via `src`. */
export interface SurfaceImageRef {
  src: string;
  width?: number;
  height?: number;
  naturalWidth?: number;
  naturalHeight?: number;
}

/** Image accepted by QR renderers: either a loaded DOM image or a structural SVG image ref. */
export type RenderImage = HTMLImageElement | SurfaceImageRef;

interface SurfaceOverrides {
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
  measureText(text: string): Pick<TextMetrics, 'width'>;
}

export type RenderSurface = Pick<
  CanvasRenderingContext2D,
  | 'arc'
  | 'beginPath'
  | 'bezierCurveTo'
  | 'clearRect'
  | 'closePath'
  | 'createLinearGradient'
  | 'createRadialGradient'
  | 'fill'
  | 'fillRect'
  | 'fillStyle'
  | 'fillText'
  | 'font'
  | 'lineTo'
  | 'lineWidth'
  | 'moveTo'
  | 'quadraticCurveTo'
  | 'rect'
  | 'restore'
  | 'rotate'
  | 'save'
  | 'scale'
  | 'setLineDash'
  | 'stroke'
  | 'strokeRect'
  | 'strokeStyle'
  | 'textAlign'
  | 'textBaseline'
  | 'translate'
> &
  SurfaceOverrides &
  Partial<
    Pick<
      CanvasRenderingContext2D,
      'getImageData' | 'globalCompositeOperation' | 'imageSmoothingEnabled' | 'lineCap' | 'lineJoin'
    >
  >;
