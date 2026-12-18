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
import { MIN_LOGO_BACKING_PADDING, type LayoutMetrics, type LogoMetrics } from '../index';
import { renderLogo } from '../lib/logo';
import { calculateLayout, fitImageInSquare, getLogoMetrics, getIsCoveredByLogo } from '../lib/utils';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import type { FramePosition, QRConfig } from '@/packages/core/types';

describe('renderLogo', () => {
  const createMockContext = () => ({
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    fillStyle: '',
  } as unknown as CanvasRenderingContext2D);

  const centeredLayout: Pick<LayoutMetrics, 'drawX' | 'drawY' | 'drawSize'> = {
    drawX: 0,
    drawY: 0,
    drawSize: 200,
  };

  const mockMetrics: LogoMetrics = {
    logoSizePx: 40,
    logoPaddingPx: 5,
    cutoutModuleSize: 5,
    effectiveLogoSizeModules: 4,
    effectivePaddingModules: 0.5,
  };

  it('does nothing if no logoUrl or logoImg', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      logoUrl: '',
    };
    renderLogo(ctx, config, null, centeredLayout, mockMetrics);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('renders logo with no padding', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      logoUrl: 'logo.png',
      logoPaddingStyle: 'none',
    };
    const mockImg = {} as HTMLImageElement;
    renderLogo(ctx, config, mockImg, centeredLayout, mockMetrics);
    expect(ctx.fillRect).not.toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 80, 80, 40, 40);
  });

  it('renders logo with circle padding and custom background color', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      logoUrl: 'logo.png',
      logoPaddingStyle: 'circle',
      logoBackgroundColor: '#ff0000',
    };
    const mockImg = {} as HTMLImageElement;
    renderLogo(ctx, config, mockImg, centeredLayout, mockMetrics);
    expect(ctx.fillStyle).toBe('#ff0000');
    expect(ctx.beginPath).toHaveBeenCalled();
    expect(ctx.arc).toHaveBeenCalledWith(100, 100, 25, 0, Math.PI * 2);
    expect(ctx.fill).toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 80, 80, 40, 40);
  });

  it('renders logo with circle padding and default background color fallback', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      logoUrl: 'logo.png',
      logoPaddingStyle: 'circle',
      logoBackgroundColor: '',
      bgColor: '#0000ff',
    };
    const mockImg = {} as HTMLImageElement;
    renderLogo(ctx, config, mockImg, centeredLayout, mockMetrics);
    expect(ctx.fillStyle).toBe('#0000ff');
    expect(ctx.beginPath).toHaveBeenCalled();
    expect(ctx.arc).toHaveBeenCalledWith(100, 100, 25, 0, Math.PI * 2);
    expect(ctx.fill).toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 80, 80, 40, 40);
  });

  it('renders logo with square padding', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      logoUrl: 'logo.png',
      logoPaddingStyle: 'square',
      logoBackgroundColor: '#00ff00',
    };
    const mockImg = {} as HTMLImageElement;
    renderLogo(ctx, config, mockImg, centeredLayout, mockMetrics);
    expect(ctx.fillStyle).toBe('#00ff00');
    expect(ctx.fillRect).toHaveBeenCalledWith(75, 75, 50, 50);
    expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 80, 80, 40, 40);
  });

  it.each(['square', 'circle'] as const)(
    'omits %s backing fill when logoBackgroundColor is transparent while still drawing the logo',
    (logoPaddingStyle) => {
      const ctx = createMockContext();
      const config: QRConfig = {
        ...DEFAULT_CONFIG,
        logoUrl: 'logo.png',
        bgColor: '#ffffff',
        logoPaddingStyle,
        logoBackgroundColor: 'transparent',
      };
      const mockImg = {} as HTMLImageElement;
      renderLogo(ctx, config, mockImg, centeredLayout, mockMetrics);
      expect(ctx.fillRect).not.toHaveBeenCalled();
      expect(ctx.fill).not.toHaveBeenCalled();
      expect(ctx.beginPath).not.toHaveBeenCalled();
      expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 80, 80, 40, 40);
    }
  );

  it('omits backing fill when uncustomized logo inherits transparent bgColor', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      logoUrl: 'logo.png',
      bgColor: 'transparent',
      logoPaddingStyle: 'circle',
      logoBackgroundColor: '',
    };
    const mockImg = {} as HTMLImageElement;
    renderLogo(ctx, config, mockImg, centeredLayout, mockMetrics);
    expect(ctx.fillRect).not.toHaveBeenCalled();
    expect(ctx.fill).not.toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 80, 80, 40, 40);
  });

  describe('framed layout centering', () => {
    const positions: FramePosition[] = ['top', 'bottom', 'left', 'right'];
    const paddingStyles = ['none', 'circle', 'square'] as const;
    const cases = positions.flatMap((framePosition) =>
      paddingStyles.map((logoPaddingStyle) => ({ framePosition, logoPaddingStyle }))
    );

    it.each(cases)(
      'centers logo and $logoPaddingStyle backing on shifted QR matrix for $framePosition frame',
      ({ framePosition, logoPaddingStyle }) => {
        const ctx = createMockContext();
        const config: QRConfig = {
          ...DEFAULT_CONFIG,
          logoUrl: 'logo.png',
          logoPaddingStyle,
          logoBackgroundColor: '#ffffff',
          frameStyle: 'pill',
          framePosition,
        };
        const displaySize = 300;
        const moduleCount = 29;
        const layout = calculateLayout(config, displaySize, moduleCount);
        const metrics = getLogoMetrics(config, moduleCount, layout.cellSize);
        const expectedCenterX = layout.drawX + layout.drawSize / 2;
        const expectedCenterY = layout.drawY + layout.drawSize / 2;
        const expectedLx = expectedCenterX - metrics.logoSizePx / 2;
        const expectedLy = expectedCenterY - metrics.logoSizePx / 2;
        const mockImg = {} as HTMLImageElement;

        renderLogo(ctx, config, mockImg, layout, metrics);

        expect(ctx.drawImage).toHaveBeenCalledWith(
          mockImg,
          expectedLx,
          expectedLy,
          metrics.logoSizePx,
          metrics.logoSizePx
        );

        if (logoPaddingStyle === 'none') {
          expect(ctx.arc).not.toHaveBeenCalled();
          expect(ctx.fillRect).not.toHaveBeenCalled();
        } else if (logoPaddingStyle === 'circle') {
          expect(ctx.arc).toHaveBeenCalledWith(
            expectedCenterX,
            expectedCenterY,
            metrics.logoSizePx / 2 + metrics.logoPaddingPx,
            0,
            Math.PI * 2
          );
          expect(ctx.fill).toHaveBeenCalled();
        } else {
          const expectedSize = metrics.logoSizePx + metrics.logoPaddingPx * 2;
          expect(ctx.fillRect).toHaveBeenCalledWith(
            expectedLx - metrics.logoPaddingPx,
            expectedLy - metrics.logoPaddingPx,
            expectedSize,
            expectedSize
          );
        }
      }
    );

    it('keeps logo and backing centered when both decorative border and CTA frame are enabled', () => {
      const ctx = createMockContext();
      const config: QRConfig = {
        ...DEFAULT_CONFIG,
        logoUrl: 'logo.png',
        logoPaddingStyle: 'circle',
        logoBackgroundColor: '#ffffff',
        frameStyle: 'banner',
        framePosition: 'top',
        isBorderEnabled: true,
        borderSize: 0.08,
      };
      const displaySize = 300;
      const moduleCount = 29;
      const layout = calculateLayout(config, displaySize, moduleCount);
      const metrics = getLogoMetrics(config, moduleCount, layout.cellSize);
      const expectedCenterX = layout.drawX + layout.drawSize / 2;
      const expectedCenterY = layout.drawY + layout.drawSize / 2;
      const mockImg = {} as HTMLImageElement;

      renderLogo(ctx, config, mockImg, layout, metrics);

      expect(expectedCenterY).toBeGreaterThan(displaySize / 2);
      expect(ctx.arc).toHaveBeenCalledWith(
        expectedCenterX,
        expectedCenterY,
        metrics.logoSizePx / 2 + metrics.logoPaddingPx,
        0,
        Math.PI * 2
      );
      expect(ctx.drawImage).toHaveBeenCalledWith(
        mockImg,
        expectedCenterX - metrics.logoSizePx / 2,
        expectedCenterY - metrics.logoSizePx / 2,
        metrics.logoSizePx,
        metrics.logoSizePx
      );
    });
  });

  it('preserves cutoutModuleSize gap for transparent square/circle backings and zero gap for none', () => {
    const moduleCount = 29;
    const cellSize = 10;

    const transparentSquareConfig: QRConfig = {
      ...DEFAULT_CONFIG,
      logoUrl: 'logo.png',
      bgColor: 'transparent',
      logoBackgroundColor: 'transparent',
      logoPaddingStyle: 'square',
      logoPadding: 1,
    };
    const squareMetrics = getLogoMetrics(transparentSquareConfig, moduleCount, cellSize);
    expect(squareMetrics.effectivePaddingModules).toBeGreaterThanOrEqual(MIN_LOGO_BACKING_PADDING);
    expect(squareMetrics.cutoutModuleSize).toBeCloseTo(
      squareMetrics.effectiveLogoSizeModules + squareMetrics.effectivePaddingModules * 2
    );
    const isCoveredSquare = getIsCoveredByLogo(transparentSquareConfig, moduleCount, squareMetrics);
    expect(isCoveredSquare(14, 14)).toBe(true);

    const noneConfig: QRConfig = {
      ...transparentSquareConfig,
      logoPaddingStyle: 'none',
    };
    const noneMetrics = getLogoMetrics(noneConfig, moduleCount, cellSize);
    expect(noneMetrics.effectivePaddingModules).toBe(0);
    expect(noneMetrics.cutoutModuleSize).toBeCloseTo(noneMetrics.effectiveLogoSizeModules);
  });

  describe('non-square aspect ratio preservation (#1999)', () => {
    it.each([
      { label: 'wide 400x100', dims: { naturalWidth: 400, naturalHeight: 100 }, expected: [80, 95, 40, 10] },
      { label: 'tall 100x400', dims: { naturalWidth: 100, naturalHeight: 400 }, expected: [95, 80, 10, 40] },
      { label: 'square 200x200', dims: { naturalWidth: 200, naturalHeight: 200 }, expected: [80, 80, 40, 40] },
      { label: 'fallback width/height 400x100', dims: { width: 400, height: 100 }, expected: [80, 95, 40, 10] },
      { label: 'dimensionless', dims: {}, expected: [80, 80, 40, 40] },
    ])('contain-fits $label logo inside square box while keeping square backing unchanged', ({ dims, expected }) => {
      const ctx = createMockContext();
      const config: QRConfig = {
        ...DEFAULT_CONFIG,
        logoUrl: 'logo.png',
        logoPaddingStyle: 'square',
        logoBackgroundColor: '#ffffff',
      };
      const img = { src: 'logo.png', ...dims };

      renderLogo(ctx, config, img, centeredLayout, mockMetrics);

      expect(ctx.fillRect).toHaveBeenCalledWith(75, 75, 50, 50);
      expect(ctx.drawImage).toHaveBeenCalledWith(img, ...expected);
    });

    it.each([
      { label: 'zero dimensions', dims: { naturalWidth: 0, naturalHeight: 0 } },
      { label: 'negative width', dims: { naturalWidth: -10, naturalHeight: 100 } },
      { label: 'NaN height', dims: { naturalWidth: 100, naturalHeight: Number.NaN } },
      { label: 'Infinity width', dims: { naturalWidth: Number.POSITIVE_INFINITY, naturalHeight: 100 } },
    ])('falls back to the square box for $label', ({ dims }) => {
      expect(fitImageInSquare(dims, 10, 20, 40)).toEqual({ x: 10, y: 20, width: 40, height: 40 });
    });
  });
});
