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

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '../../../tests/utils/axe';
import { describe, expect, it, vi } from 'vitest';
import StyleControls from '../StyleControls';
import LiveStyleThumbnails from './LiveStyleThumbnails';
import { QRProvider, useQRStore, useQRStoreSelector } from '../../context/QRContext';
import { ToastProvider } from '../ui/Toast';
import { PATTERNS, PRESET_COLORS } from '../../constants';
import { DEFAULT_CONFIG, hasCustomEyeColor } from '@/packages/core/config';
import { type QRConfig, QRStyle } from '@/packages/core/types';
import * as qrMatrix from '@/packages/qr-matrix';
import { generateQRSvg } from '@/packages/qr-export';

vi.mock('@/packages/qr-export', () => ({
  generateQRSvg: vi.fn(async (cfg: QRConfig) => `<svg xmlns="http://www.w3.org/2000/svg" data-value="${cfg.value}" viewBox="0 0 1 1"></svg>`),
}));

function Harness({ onStore }: { onStore?: (store: ReturnType<typeof useQRStore>) => void }) {
  const store = useQRStore();
  const config = useQRStoreSelector((s) => s.config);
  onStore?.(store);
  return <StyleControls config={config} onChange={store.updateConfig} />;
}

function setup(initialConfig?: Partial<QRConfig>) {
  let store!: ReturnType<typeof useQRStore>;
  const utils = render(
    <ToastProvider>
      <QRProvider initialConfig={initialConfig}>
        <Harness onStore={(s) => (store = s)} />
      </QRProvider>
    </ToastProvider>
  );
  return { ...utils, store: () => store };
}

describe('Unified Pattern & Colors with LiveStyleThumbnails', () => {
  it('toggles live QR thumbnails inside Pattern & Colors and shows scan outlook labels', async () => {
    const user = userEvent.setup();
    const { container } = setup();

    // No live thumbnail images until toggled on
    const patternGroup = screen.getByRole('radiogroup', { name: 'Pattern Style' });
    const colorGroup = screen.getByRole('radiogroup', { name: 'Color Presets' });
    expect(within(patternGroup).getAllByRole('radio')).toHaveLength(PATTERNS.length);
    expect(within(colorGroup).getAllByRole('radio')).toHaveLength(PRESET_COLORS.length);
    expect(container.querySelectorAll('img')).toHaveLength(0);

    await user.click(screen.getByRole('switch', { name: 'Live QR thumbnails' }));

    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(PATTERNS.length + PRESET_COLORS.length));
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(screen.getByRole('radio', { name: 'Select Modern Soft pattern, expected to scan' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Select Grunge pattern, test before printing' })).toBeInTheDocument();
  });

  it('updates live thumbnails when QR content/value changes even though StyleControls is memoized', async () => {
    const user = userEvent.setup();
    vi.mocked(generateQRSvg).mockClear();
    const { store, container } = setup({ value: 'https://initial.example/a' });

    await user.click(screen.getByRole('switch', { name: 'Live QR thumbnails' }));
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(PATTERNS.length + PRESET_COLORS.length));

    const updatedUrl = `https://updated.example/long-payload-${Date.now()}`;
    act(() => {
      store().updateConfig({ value: updatedUrl });
    });

    await waitFor(() => {
      const srcs = Array.from(container.querySelectorAll('img')).map((img) => decodeURIComponent(img.getAttribute('src') ?? ''));
      expect(srcs.length).toBe(PATTERNS.length + PRESET_COLORS.length);
      expect(srcs.every((src) => src.includes(updatedUrl))).toBe(true);
    });
  });

  it('previews pattern and color tiles on mouse hover, ignores touch, and commits in one undoable step', async () => {
    const user = userEvent.setup();
    const { store } = setup();
    const tile = screen.getByRole('radio', { name: 'Select Swiss Dot pattern' });

    // Touch does not preview
    fireEvent.pointerOver(tile, { pointerType: 'touch' });
    expect(store().getState().config.style).toBe(DEFAULT_CONFIG.style);

    // Mouse hover previews without adding an undo step and keeps underlying tile checked
    fireEvent.pointerOver(tile, { pointerType: 'mouse' });
    expect(store().getState().config.style).toBe(QRStyle.SWISS);
    expect(store().getState().canUndo).toBe(false);
    expect(screen.getByRole('radio', { name: 'Select Standard Industrial pattern' })).toHaveAttribute('aria-checked', 'true');

    // Committing a hovered tile takes a single undo step back to the original style
    await user.click(tile);
    expect(store().getState().config.style).toBe(QRStyle.SWISS);
    act(() => void store().undo());
    expect(store().getState().config.style).toBe(DEFAULT_CONFIG.style);
    expect(store().getState().canUndo).toBe(false);
  });

  it('clears active gradients and custom eye colors when clicking a solid color preset or Surprise me', async () => {
    const user = userEvent.setup();
    const { store } = setup({
      gradientType: 'linear',
      gradientColorStops: [
        { offset: 0, color: '#111111' },
        { offset: 1, color: '#00ff00' },
      ],
      isCustomEyeColor: true,
      eyeFrameColor: '#ff0000',
      eyeBallColor: '#0000ff',
    });

    // Clicking a solid color preset (Classic) clears gradientType and custom eye colors
    await user.click(screen.getByRole('radio', { name: 'Select Classic theme' }));
    let cfg = store().getState().config;
    expect(cfg.gradientType).toBe('none');
    expect(cfg.fgColor).toBe('#000000');
    expect(hasCustomEyeColor(cfg)).toBe(false);

    // Clicking a preset with its own eye accent (Slate) also clears gradientType and replaces stale custom eye colors
    act(() => {
      store().updateConfig({
        gradientType: 'linear',
        isCustomEyeColor: true,
        eyeFrameColor: '#ff0000',
        eyeBallColor: '#0000ff',
      });
    });
    await user.click(screen.getByRole('radio', { name: 'Select Slate theme' }));
    cfg = store().getState().config;
    expect(cfg.gradientType).toBe('none');
    expect(cfg.fgColor).toBe('#334155');
    expect(cfg.eyeFrameColor).toBe('#0f172a');
    expect(cfg.eyeBallColor).toBe('#0f172a');

    // Re-enable gradient and custom eye colors, then click Surprise me
    act(() => {
      store().updateConfig({
        gradientType: 'radial',
        isCustomEyeColor: true,
        eyeFrameColor: '#ff0000',
        eyeBallColor: '#0000ff',
      });
    });

    await user.click(screen.getByRole('button', { name: /Surprise me/ }));
    cfg = store().getState().config;
    expect(cfg.gradientType).toBe('none');
    expect(cfg.eyeFrameColor).toBe(cfg.eyeColor);
    expect(cfg.eyeBallColor).toBe(cfg.eyeColor);
    expect(await screen.findByText('New style applied')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Grunge|Cyber Circuit|Starburst/, checked: true })).not.toBeInTheDocument();
  });

  it('builds QRModules once per settled batch and caps onThumbnails updates at or below 2', async () => {
    const buildMatrixSpy = vi.spyOn(qrMatrix, 'buildMatrix');
    buildMatrixSpy.mockClear();
    vi.mocked(generateQRSvg).mockClear();

    const onThumbnails = vi.fn();
    const uniqueValue = `https://example.com/batch-${Date.now()}`;
    render(<LiveStyleThumbnails config={{ ...DEFAULT_CONFIG, value: uniqueValue }} onThumbnails={onThumbnails} />);

    await waitFor(() => {
      expect(buildMatrixSpy).toHaveBeenCalledTimes(1);
      expect(onThumbnails).toHaveBeenCalled();
    });

    await waitFor(() => {
      const latest = onThumbnails.mock.calls[onThumbnails.mock.calls.length - 1]?.[0] as Record<string, string>;
      expect(Object.keys(latest)).toHaveLength(PATTERNS.length + PRESET_COLORS.length);
    });
    expect(onThumbnails.mock.calls.length).toBeLessThanOrEqual(2);
    buildMatrixSpy.mockRestore();
  });

  it('has no accessibility violations with live thumbnails enabled', async () => {
    const user = userEvent.setup();
    const { container } = setup();
    await user.click(screen.getByRole('switch', { name: 'Live QR thumbnails' }));
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(PATTERNS.length + PRESET_COLORS.length));
    expect(await axe(container)).toHaveNoViolations();
  });
});
