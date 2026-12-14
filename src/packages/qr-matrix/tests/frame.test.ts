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

import { describe, it, expect, vi } from 'vitest';
import { calculateLayout } from '../lib/utils';
import { renderFrame, FRAME_FONT_STACKS } from '../lib/frame';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import type { QRConfig } from '@/packages/core/types';

function createMockContext(): CanvasRenderingContext2D {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn().mockReturnValue({ width: 50 }),
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
  } as unknown as CanvasRenderingContext2D;
}

describe('Frame Matrix & Layout Rendering', () => {
  it('adjusts draw bounds when frameStyle is active', () => {
    const normalLayout = calculateLayout(DEFAULT_CONFIG as QRConfig, 512, 29);

    const framedConfig: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      frameStyle: 'pill',
      framePosition: 'bottom',
    };
    const framedLayout = calculateLayout(framedConfig, 512, 29);

    expect(framedLayout.drawSize).toBeLessThan(normalLayout.drawSize);
    expect(framedLayout.quietPx).toBeCloseTo(4 * framedLayout.cellSize, 9);
  });

  it('renders frame shapes onto canvas context without error', () => {
    const mockCtx = createMockContext();

    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      frameStyle: 'speech-bubble',
      frameText: 'SCAN HERE',
      framePosition: 'bottom',
      frameIcon: 'scan',
      frameBgColor: '#2563eb',
      frameTextColor: '#ffffff',
    };

    const layout = calculateLayout(config, 512, 29);
    expect(() => renderFrame(mockCtx, config, 512, layout)).not.toThrow();
  });

  it('applies configured frameFontFamily to canvas font property', () => {
    const mockCtx = createMockContext();

    const config: QRConfig = {
      ...(DEFAULT_CONFIG as QRConfig),
      frameStyle: 'pill',
      frameText: 'SCAN ME',
      frameFontFamily: 'serif',
    };

    const layout = calculateLayout(config, 512, 29);
    renderFrame(mockCtx, config, 512, layout);

    const expectedStack = FRAME_FONT_STACKS['serif'];
    expect(mockCtx.font).toContain(expectedStack);
  });

  it('falls back to default sans-serif font stack on invalid or unknown frameFontFamily', () => {
    const mockCtx = createMockContext();

    const config: QRConfig = { ...(DEFAULT_CONFIG as QRConfig), frameStyle: 'pill', frameText: 'SCAN ME' };
    // A value from an old or hand-edited file that is not a preset, and an Object prototype key.
    Reflect.set(config, 'frameFontFamily', 'constructor');

    const layout = calculateLayout(config, 512, 29);
    renderFrame(mockCtx, config, 512, layout);

    expect(mockCtx.font).toContain(FRAME_FONT_STACKS['sans-serif']);
  });
});
