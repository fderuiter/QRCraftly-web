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

import { beforeEach, describe, expect, it } from 'vitest';
import { QRStyle } from '@/packages/core/types';
import {
  ensureRenderEngines,
  hasRequiredRenderEngines,
  resetRenderEnginesForTest,
} from '../lib/engineRegistry';
import {
  getBorderEngine,
  getFluidEngine,
  getFrameEngine,
  getMazeEngine,
  getMosaicEngine,
} from '../lib/engineStore';

describe('engineRegistry', () => {
  beforeEach(() => {
    resetRenderEnginesForTest();
  });

  it('requires no optional engines for standard default config', async () => {
    const config = {
      style: QRStyle.STANDARD,
      isBorderEnabled: false,
      borderSize: 0,
      frameStyle: 'none' as const,
      isMazeEnabled: false,
      mosaicImageUrl: null,
    };

    expect(hasRequiredRenderEngines(config)).toBe(true);
    await expect(ensureRenderEngines(config)).resolves.toBe(false);
    expect(getFluidEngine()).toBeNull();
    expect(getBorderEngine()).toBeNull();
    expect(getFrameEngine()).toBeNull();
    expect(getMazeEngine()).toBeNull();
    expect(getMosaicEngine()).toBeNull();
  });

  it('loads only the fluid engine when QRStyle.FLUID is requested and caches it', async () => {
    const config = { style: QRStyle.FLUID };
    expect(hasRequiredRenderEngines(config)).toBe(false);

    await expect(ensureRenderEngines(config)).resolves.toBe(true);
    expect(hasRequiredRenderEngines(config)).toBe(true);
    expect(getFluidEngine()).not.toBeNull();
    expect(getBorderEngine()).toBeNull();
    expect(getFrameEngine()).toBeNull();
    expect(getMazeEngine()).toBeNull();
    expect(getMosaicEngine()).toBeNull();

    // Subsequent calls resolve false without reloading.
    await expect(ensureRenderEngines(config)).resolves.toBe(false);
  });

  it('loads border engine only when enabled with positive borderSize', async () => {
    expect(hasRequiredRenderEngines({ isBorderEnabled: true, borderSize: 0 })).toBe(true);
    expect(hasRequiredRenderEngines({ isBorderEnabled: true, borderSize: 0.1 })).toBe(false);

    await expect(ensureRenderEngines({ isBorderEnabled: true, borderSize: 0.1 })).resolves.toBe(true);
    expect(getBorderEngine()).not.toBeNull();
    expect(getFrameEngine()).toBeNull();
  });

  it('loads frame, maze, and mosaic engines independently on demand', async () => {
    await expect(ensureRenderEngines({ frameStyle: 'banner' })).resolves.toBe(true);
    expect(getFrameEngine()).not.toBeNull();
    expect(getMazeEngine()).toBeNull();
    expect(getMosaicEngine()).toBeNull();

    await expect(ensureRenderEngines({ isMazeEnabled: true })).resolves.toBe(true);
    expect(getMazeEngine()).not.toBeNull();
    expect(getMosaicEngine()).toBeNull();

    await expect(ensureRenderEngines({ mosaicImageUrl: 'data:image/png;base64,abc' })).resolves.toBe(true);
    expect(getMosaicEngine()).not.toBeNull();
  });

  it('deduplicates concurrent loads for the same engine', async () => {
    const [first, second] = await Promise.all([
      ensureRenderEngines({ style: QRStyle.FLUID, frameStyle: 'card' }),
      ensureRenderEngines({ style: QRStyle.FLUID, frameStyle: 'card' }),
    ]);

    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(getFluidEngine()).not.toBeNull();
    expect(getFrameEngine()).not.toBeNull();
  });
});
