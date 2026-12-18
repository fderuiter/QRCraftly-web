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
import { renderBorder, renderBorderDecoration } from '../lib/border';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import type { QRConfig } from '@/packages/core/types';

describe('renderBorder', () => {
  const createMockContext = () => ({
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    setLineDash: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: '',
    textBaseline: '',
  } as unknown as CanvasRenderingContext2D);

  it('renders solid border', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderColor: '#ff0000',
      borderStyle: 'solid',
    };
    renderBorder(ctx, config, 200, 20);
    expect(ctx.fillStyle).toBe('#ff0000');
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 200, 200);
  });

  it('renders dashed border', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderColor: '#ff0000',
      borderStyle: 'dashed',
      bgColor: '#ffffff',
    };
    renderBorder(ctx, config, 200, 20);
    expect(ctx.setLineDash).toHaveBeenNthCalledWith(1, [10, 10]);
    expect(ctx.setLineDash).toHaveBeenNthCalledWith(2, []);
    expect(ctx.strokeRect).toHaveBeenCalled();
  });

  it('renders dotted border', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderColor: '#ff0000',
      borderStyle: 'dotted',
      bgColor: '#ffffff',
    };
    renderBorder(ctx, config, 200, 20);
    expect(ctx.setLineDash).toHaveBeenNthCalledWith(1, [4, 4]);
    expect(ctx.setLineDash).toHaveBeenNthCalledWith(2, []);
    expect(ctx.strokeRect).toHaveBeenCalled();
  });

  it('renders double border', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderColor: '#ff0000',
      borderStyle: 'double',
      bgColor: '#ffffff',
    };
    renderBorder(ctx, config, 200, 20);
    expect(ctx.strokeStyle).toBe('#ffffff');
    expect(ctx.lineWidth).toBe(3);
    expect(ctx.strokeRect).toHaveBeenCalled();
  });
});

describe('renderBorderDecoration', () => {
  const createMockContext = (measuredWidth?: number) => ({
    fillText: vi.fn(),
    drawImage: vi.fn(),
    ...(measuredWidth !== undefined ? { measureText: vi.fn().mockReturnValue({ width: measuredWidth }) } : {}),
    fillStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
  } as unknown as CanvasRenderingContext2D);

  it('does nothing if no decoration config', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderText: '',
      borderLogoUrl: '',
    };
    renderBorderDecoration(ctx, config, 200, 20, null);
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('renders border text at top-center', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderText: 'My QR Code',
      borderTextColor: '#00ff00',
      borderTextPosition: 'top-center',
    };
    renderBorderDecoration(ctx, config, 200, 20, null);
    expect(ctx.fillStyle).toBe('#00ff00');
    expect(ctx.fillText).toHaveBeenCalledWith('My QR Code', 100, 10);
  });

  it('renders border text at bottom-center', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderText: 'My QR Code',
      borderTextColor: '#00ff00',
      borderTextPosition: 'bottom-center',
    };
    renderBorderDecoration(ctx, config, 200, 20, null);
    expect(ctx.fillStyle).toBe('#00ff00');
    expect(ctx.fillText).toHaveBeenCalledWith('My QR Code', 100, 190);
  });

  it('renders border logo at bottom-center', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderLogoUrl: 'logo.png',
      borderLogoPosition: 'bottom-center',
    };
    const mockImg = {} as HTMLImageElement;
    renderBorderDecoration(ctx, config, 200, 20, mockImg);
    expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 92, 182, 16, 16);
  });

  it('renders border logo at bottom-right', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderLogoUrl: 'logo.png',
      borderLogoPosition: 'bottom-right',
    };
    const mockImg = {} as HTMLImageElement;
    renderBorderDecoration(ctx, config, 200, 20, mockImg);
    expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 164, 182, 16, 16);
  });

  it('renders border text with unsupported position (implicit else / false condition)', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderText: 'My QR Code',
      borderTextColor: '#00ff00',
      borderTextPosition: 'top-left' as any,
    };
    renderBorderDecoration(ctx, config, 200, 20, null);
    expect(ctx.fillStyle).toBe('#00ff00');
    expect(ctx.fillText).toHaveBeenCalledWith('My QR Code', 100, 10);
  });

  it('renders border logo with unsupported position (implicit else / false condition)', () => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderLogoUrl: 'logo.png',
      borderLogoPosition: 'top-left' as any,
    };
    const mockImg = {} as HTMLImageElement;
    renderBorderDecoration(ctx, config, 200, 20, mockImg);
    expect(ctx.drawImage).toHaveBeenCalledWith(mockImg, 92, 182, 16, 16);
  });

  it.each([
    { label: 'wide 400x100', dims: { naturalWidth: 400, naturalHeight: 100 }, expected: [92, 188, 16, 4] },
    { label: 'tall 100x400', dims: { naturalWidth: 100, naturalHeight: 400 }, expected: [98, 182, 4, 16] },
    { label: 'square 200x200', dims: { naturalWidth: 200, naturalHeight: 200 }, expected: [92, 182, 16, 16] },
    { label: 'dimensionless', dims: {}, expected: [92, 182, 16, 16] },
  ])('preserves aspect ratio for $label border logo (#1999)', ({ dims, expected }) => {
    const ctx = createMockContext();
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderLogoUrl: 'logo.png',
      borderLogoPosition: 'bottom-center',
    };
    const img = { src: 'logo.png', ...dims };
    renderBorderDecoration(ctx, config, 200, 20, img);
    expect(ctx.drawImage).toHaveBeenCalledWith(img, ...expected);
  });

  it('lays out border logo and border text side-by-side without overlapping at default bottom-center (#2002)', () => {
    const ctx = createMockContext(40);
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderText: 'SCAN ME',
      borderTextColor: '#ffffff',
      borderTextPosition: 'bottom-center',
      borderLogoUrl: 'logo.png',
      borderLogoPosition: 'bottom-center',
    };
    const img = { src: 'logo.png', naturalWidth: 200, naturalHeight: 100 };

    renderBorderDecoration(ctx, config, 200, 20, img);

    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.fillText).toHaveBeenCalledTimes(1);
    const [, logoX, logoY, logoW, logoH] = vi.mocked(ctx.drawImage).mock.calls[0];
    const [text, textX, textY] = vi.mocked(ctx.fillText).mock.calls[0];
    expect(text).toBe('SCAN ME');
    expect(logoW).toBeCloseTo(16);
    expect(logoH).toBeCloseTo(8);
    expect(logoY + logoH / 2).toBeCloseTo(190);
    expect(textY).toBeCloseTo(190);
    expect(ctx.textAlign).toBe('left');
    // Strictly disjoint with gap = borderPx * 0.25 = 5
    expect(textX).toBeCloseTo(logoX + logoW + 5);
    expect(logoX + logoW).toBeLessThan(textX);
    // Combined unit centered around displaySize / 2 = 100
    expect((logoX + (textX + 40)) / 2).toBeCloseTo(100);
  });

  it('passes maxWidth to fillText when combined bottom-center text exceeds the border band (#2002)', () => {
    const ctx = createMockContext(300);
    const config: QRConfig = {
      ...DEFAULT_CONFIG,
      borderText: 'A VERY LONG CALL TO ACTION TEXT FOR BORDER',
      borderTextColor: '#ffffff',
      borderTextPosition: 'bottom-center',
      borderLogoUrl: 'logo.png',
      borderLogoPosition: 'bottom-center',
    };
    const img = { src: 'logo.png', naturalWidth: 100, naturalHeight: 100 };

    renderBorderDecoration(ctx, config, 200, 20, img);

    const [, logoX, , logoW] = vi.mocked(ctx.drawImage).mock.calls[0];
    const [, textX, , maxWidth] = vi.mocked(ctx.fillText).mock.calls[0];
    // maxBandWidth = 200 - 40 = 160; maxTextWidth = 160 - 16 - 5 = 139
    expect(maxWidth).toBeCloseTo(139);
    expect(logoX).toBeCloseTo(20);
    expect(textX).toBeCloseTo(logoX + logoW + 5);
  });
});
