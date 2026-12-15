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

export interface PathCommandVisitor {
  moveTo?: (x: number, y: number) => void;
  lineTo?: (x: number, y: number) => void;
  curveTo?: (cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number) => void;
  closePath?: () => void;
}

const isAsciiLetter = (code: number): boolean => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const isDigit = (code: number): boolean => code >= 48 && code <= 57;

const isNumberStart = (d: string, pos: number, len: number): boolean => {
  const code = d.charCodeAt(pos);
  if (isDigit(code)) return true;
  if (code === 46) return pos + 1 < len && isDigit(d.charCodeAt(pos + 1)); // '.' followed by digit
  if (code === 45 || code === 43) {
    // '-' or '+' followed by digit or '.digit'
    if (pos + 1 >= len) return false;
    const next = d.charCodeAt(pos + 1);
    return isDigit(next) || (next === 46 && pos + 2 < len && isDigit(d.charCodeAt(pos + 2)));
  }
  return false;
};

/**
 * Tokenizes and parses an SVG path `d` string in a single pass without intermediate
 * regex token arrays, executing visitor callbacks with absolute coordinates.
 */
export function parseSvgPath(d: string, handler: PathCommandVisitor): void {
  const len = d.length;
  let pos = 0;

  const skipSeparators = (): void => {
    while (pos < len) {
      const code = d.charCodeAt(pos);
      if (isAsciiLetter(code) || isNumberStart(d, pos, len)) break;
      pos++;
    }
  };

  const readNumber = (): number | null => {
    skipSeparators();
    if (pos >= len || !isNumberStart(d, pos, len)) return null;
    const start = pos;
    const first = d.charCodeAt(pos);
    if (first === 45 || first === 43) pos++;
    while (pos < len && isDigit(d.charCodeAt(pos))) pos++;
    if (pos < len && d.charCodeAt(pos) === 46) {
      pos++;
      while (pos < len && isDigit(d.charCodeAt(pos))) pos++;
    }
    if (pos < len) {
      const exp = d.charCodeAt(pos);
      if (exp === 101 || exp === 69) {
        let expEnd = pos + 1;
        if (expEnd < len && (d.charCodeAt(expEnd) === 45 || d.charCodeAt(expEnd) === 43)) expEnd++;
        if (expEnd < len && isDigit(d.charCodeAt(expEnd))) {
          pos = expEnd + 1;
          while (pos < len && isDigit(d.charCodeAt(pos))) pos++;
        }
      }
    }
    return Number(d.slice(start, pos));
  };

  let currentCmd = '';
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;

  while (pos < len) {
    skipSeparators();
    if (pos >= len) break;

    const code = d.charCodeAt(pos);
    if (isAsciiLetter(code)) {
      currentCmd = d[pos];
      pos++;
    }

    if (currentCmd === 'M' || currentCmd === 'm') {
      const xVal = readNumber();
      if (xVal === null) break;
      const yVal = readNumber();
      if (yVal === null) break;
      curX = currentCmd === 'm' ? curX + xVal : xVal;
      curY = currentCmd === 'm' ? curY + yVal : yVal;
      startX = curX;
      startY = curY;
      handler.moveTo?.(curX, curY);
      currentCmd = currentCmd === 'M' ? 'L' : 'l';
    } else if (currentCmd === 'L' || currentCmd === 'l') {
      const xVal = readNumber();
      if (xVal === null) break;
      const yVal = readNumber();
      if (yVal === null) break;
      curX = currentCmd === 'l' ? curX + xVal : xVal;
      curY = currentCmd === 'l' ? curY + yVal : yVal;
      handler.lineTo?.(curX, curY);
    } else if (currentCmd === 'H' || currentCmd === 'h') {
      const xVal = readNumber();
      if (xVal === null) break;
      curX = currentCmd === 'h' ? curX + xVal : xVal;
      handler.lineTo?.(curX, curY);
    } else if (currentCmd === 'V' || currentCmd === 'v') {
      const yVal = readNumber();
      if (yVal === null) break;
      curY = currentCmd === 'v' ? curY + yVal : yVal;
      handler.lineTo?.(curX, curY);
    } else if (currentCmd === 'C' || currentCmd === 'c') {
      const cp1xRel = readNumber();
      if (cp1xRel === null) break;
      const cp1yRel = readNumber();
      if (cp1yRel === null) break;
      const cp2xRel = readNumber();
      if (cp2xRel === null) break;
      const cp2yRel = readNumber();
      if (cp2yRel === null) break;
      const xRel = readNumber();
      if (xRel === null) break;
      const yRel = readNumber();
      if (yRel === null) break;

      const cp1x = currentCmd === 'c' ? curX + cp1xRel : cp1xRel;
      const cp1y = currentCmd === 'c' ? curY + cp1yRel : cp1yRel;
      const cp2x = currentCmd === 'c' ? curX + cp2xRel : cp2xRel;
      const cp2y = currentCmd === 'c' ? curY + cp2yRel : cp2yRel;
      const x = currentCmd === 'c' ? curX + xRel : xRel;
      const y = currentCmd === 'c' ? curY + yRel : yRel;

      curX = x;
      curY = y;
      handler.curveTo?.(cp1x, cp1y, cp2x, cp2y, x, y);
    } else if (currentCmd === 'Q' || currentCmd === 'q') {
      const cpxRel = readNumber();
      if (cpxRel === null) break;
      const cpyRel = readNumber();
      if (cpyRel === null) break;
      const xRel = readNumber();
      if (xRel === null) break;
      const yRel = readNumber();
      if (yRel === null) break;

      const cpx = currentCmd === 'q' ? curX + cpxRel : cpxRel;
      const cpy = currentCmd === 'q' ? curY + cpyRel : cpyRel;
      const x = currentCmd === 'q' ? curX + xRel : xRel;
      const y = currentCmd === 'q' ? curY + yRel : yRel;

      // Convert quadratic Bezier to cubic Bezier
      const cp1x = curX + (2 / 3) * (cpx - curX);
      const cp1y = curY + (2 / 3) * (cpy - curY);
      const cp2x = x + (2 / 3) * (cpx - x);
      const cp2y = y + (2 / 3) * (cpy - y);

      curX = x;
      curY = y;
      handler.curveTo?.(cp1x, cp1y, cp2x, cp2y, x, y);
    } else if (currentCmd === 'Z' || currentCmd === 'z') {
      curX = startX;
      curY = startY;
      handler.closePath?.();
      // Z takes no arguments: clear it so stray numbers after it are skipped instead of looping.
      currentCmd = '';
    } else {
      // Skip stray numbers or unknown command arguments without looping.
      if (readNumber() === null && pos < len && !isAsciiLetter(d.charCodeAt(pos))) {
        pos++;
      }
    }
  }
}
