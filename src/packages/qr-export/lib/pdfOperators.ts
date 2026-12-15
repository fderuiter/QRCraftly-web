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

/**
 * PostScript and PDF operator writers shared by the EPS and PDF exports (#1605): number and
 * colour formatting, gradient shading dictionaries and path operators.
 */

import { rgbToCmyk, type CmykColor } from '@/packages/core/encoding';
import { parseSvgPath, type PathCommandVisitor } from './pathParser';
import { ScenePathOp, type Matrix, type RgbColor, type SceneGradient, type ScenePathCommands } from './sceneTypes';

/** Formats a number for PostScript and PDF: at most 3 decimals, no exponent. */
export function formatNum(n: number): string {
  const rounded = Math.round(n * 1000) / 1000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/** `r g b` as three numbers. */
export const formatRgb = (c: RgbColor): string => `${formatNum(c.r)} ${formatNum(c.g)} ${formatNum(c.b)}`;

/** `c m y k` as four numbers. */
export const formatCmyk = (c: CmykColor): string =>
  `${formatNum(c.c)} ${formatNum(c.m)} ${formatNum(c.y)} ${formatNum(c.k)}`;

export const formatMatrix = (m: Matrix): string => m.map(formatNum).join(' ');

// --- shading -----------------------------------------------------------------------------

const exponential = (c0: RgbColor, c1: RgbColor, colorSpace: 'rgb' | 'cmyk' = 'rgb'): string => {
  if (colorSpace === 'cmyk') {
    return `<< /FunctionType 2 /Domain [0 1] /C0 [${formatCmyk(rgbToCmyk(c0))}] /C1 [${formatCmyk(rgbToCmyk(c1))}] /N 1 >>`;
  }
  return `<< /FunctionType 2 /Domain [0 1] /C0 [${formatRgb(c0)}] /C1 [${formatRgb(c1)}] /N 1 >>`;
};

/**
 * Builds the shading dictionary for a gradient. PostScript (LanguageLevel 3) and PDF use
 * the same syntax: an axial or radial shading over a stitching function with one segment per
 * pair of stops.
 */
export function shadingDictionary(gradient: SceneGradient, colorSpace: 'rgb' | 'cmyk' = 'rgb'): string {
  const { stops } = gradient;
  let fn: string;
  if (stops.length <= 2) {
    fn = exponential(stops[0].color, stops[stops.length - 1].color, colorSpace);
  } else {
    const segments = stops.slice(1).map((stop, i) => exponential(stops[i].color, stop.color, colorSpace));
    const bounds = stops.slice(1, -1).map((stop) => formatNum(stop.offset));
    const encode = segments.map(() => '0 1').join(' ');
    fn = `<< /FunctionType 3 /Domain [0 1] /Functions [${segments.join(' ')}] /Bounds [${bounds.join(' ')}] /Encode [${encode}] >>`;
  }
  const type = gradient.type === 'linear' ? 2 : 3;
  const cs = colorSpace === 'cmyk' ? '/DeviceCMYK' : '/DeviceRGB';
  return `<< /ShadingType ${type} /ColorSpace ${cs} /Coords [${gradient.coords.map(formatNum).join(' ')}] /Function ${fn} /Extend [true true] >>`;
}

// --- paths -------------------------------------------------------------------------------

/** Converts compact numeric path commands into an SVG `d` path string on demand. */
export function commandsToSvgPath(commands: ScenePathCommands): string {
  const { ops, coords } = commands;
  const out: string[] = [];
  let ci = 0;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op === ScenePathOp.MOVE) {
      out.push(`M ${formatNum(coords[ci])} ${formatNum(coords[ci + 1])}`);
      ci += 2;
    } else if (op === ScenePathOp.LINE) {
      out.push(`L ${formatNum(coords[ci])} ${formatNum(coords[ci + 1])}`);
      ci += 2;
    } else if (op === ScenePathOp.QUAD) {
      out.push(`Q ${formatNum(coords[ci])} ${formatNum(coords[ci + 1])} ${formatNum(coords[ci + 2])} ${formatNum(coords[ci + 3])}`);
      ci += 4;
    } else if (op === ScenePathOp.CURVE) {
      out.push(
        `C ${formatNum(coords[ci])} ${formatNum(coords[ci + 1])}, ${formatNum(coords[ci + 2])} ${formatNum(coords[ci + 3])}, ${formatNum(coords[ci + 4])} ${formatNum(coords[ci + 5])}`
      );
      ci += 6;
    } else if (op === ScenePathOp.CLOSE) {
      out.push('Z');
    }
  }
  return out.join(' ');
}

/**
 * Writes an SVG path with a writer's operators.
 * When `commands` is provided (direct `SvgScene` emission), skips `parseSvgPath` completely.
 * @param d - SVG path data (used when `commands` is omitted).
 * @param ops - Operator names for move, line, curve and close.
 * @param commands - Optional pre-parsed numeric path commands.
 */
export function pathOperators(
  d: string,
  ops: { move: string; line: string; curve: string; close: string },
  commands?: ScenePathCommands
): string {
  const out: string[] = [];
  if (commands) {
    const { ops: cmdOps, coords } = commands;
    let ci = 0;
    let curX = 0;
    let curY = 0;
    let startX = 0;
    let startY = 0;
    for (let i = 0; i < cmdOps.length; i++) {
      const op = cmdOps[i];
      if (op === ScenePathOp.MOVE) {
        curX = coords[ci];
        curY = coords[ci + 1];
        startX = curX;
        startY = curY;
        ci += 2;
        out.push(`${formatNum(curX)} ${formatNum(curY)} ${ops.move}`);
      } else if (op === ScenePathOp.LINE) {
        curX = coords[ci];
        curY = coords[ci + 1];
        ci += 2;
        out.push(`${formatNum(curX)} ${formatNum(curY)} ${ops.line}`);
      } else if (op === ScenePathOp.QUAD) {
        const cpx = coords[ci];
        const cpy = coords[ci + 1];
        const x = coords[ci + 2];
        const y = coords[ci + 3];
        ci += 4;
        const cp1x = curX + (2 / 3) * (cpx - curX);
        const cp1y = curY + (2 / 3) * (cpy - curY);
        const cp2x = x + (2 / 3) * (cpx - x);
        const cp2y = y + (2 / 3) * (cpy - y);
        curX = x;
        curY = y;
        out.push(`${formatNum(cp1x)} ${formatNum(cp1y)} ${formatNum(cp2x)} ${formatNum(cp2y)} ${formatNum(x)} ${formatNum(y)} ${ops.curve}`);
      } else if (op === ScenePathOp.CURVE) {
        const a = coords[ci];
        const b = coords[ci + 1];
        const c = coords[ci + 2];
        const d2 = coords[ci + 3];
        curX = coords[ci + 4];
        curY = coords[ci + 5];
        ci += 6;
        out.push(`${formatNum(a)} ${formatNum(b)} ${formatNum(c)} ${formatNum(d2)} ${formatNum(curX)} ${formatNum(curY)} ${ops.curve}`);
      } else if (op === ScenePathOp.CLOSE) {
        curX = startX;
        curY = startY;
        out.push(ops.close);
      }
    }
    return out.join('\n');
  }
  const visitor: PathCommandVisitor = {
    moveTo: (x, y) => out.push(`${formatNum(x)} ${formatNum(y)} ${ops.move}`),
    lineTo: (x, y) => out.push(`${formatNum(x)} ${formatNum(y)} ${ops.line}`),
    curveTo: (a, b, c, d2, x, y) =>
      out.push(`${formatNum(a)} ${formatNum(b)} ${formatNum(c)} ${formatNum(d2)} ${formatNum(x)} ${formatNum(y)} ${ops.curve}`),
    closePath: () => out.push(ops.close),
  };
  parseSvgPath(d, visitor);
  return out.join('\n');
}
