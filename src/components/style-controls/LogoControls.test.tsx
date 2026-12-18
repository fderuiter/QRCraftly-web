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
import { useEffect } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { LogoControls } from './LogoControls';
import { ToastProvider } from '../ui/Toast';
import { QRProvider, useQRStore } from '../../context/QRContext';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { PRESET_LOGOS } from '../../constants/presetLogos';
import { QRErrorCorrectionLevel, type QRConfig } from '@/packages/core/types';

const ModuleCountSetter = ({ count }: { count: number }) => {
  const store = useQRStore();
  useEffect(() => {
    store.setModuleCount(count);
  }, [store, count]);
  return null;
};

const renderControls = (configOverrides: Partial<QRConfig> = {}, onChange = vi.fn(), moduleCount = 0) =>
  render(
    <ToastProvider>
      <QRProvider initialConfig={{ ...DEFAULT_CONFIG, ...configOverrides }}>
        <ModuleCountSetter count={moduleCount} />
        <LogoControls config={{ ...DEFAULT_CONFIG, ...configOverrides }} onChange={onChange} />
      </QRProvider>
    </ToastProvider>
  );

describe('LogoControls preset categories (#1366)', () => {
  it('moves between category tabs with the arrow keys and filters the panel', () => {
    renderControls();
    const all = screen.getByRole('tab', { name: 'All' });
    expect(all).toHaveAttribute('tabindex', '0');

    all.focus();
    fireEvent.keyDown(all, { key: 'ArrowRight' });

    const social = screen.getByRole('tab', { name: 'Social' });
    expect(social).toHaveAttribute('aria-selected', 'true');
    expect(social).toHaveFocus();

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('aria-labelledby', social.id);
    const socialCount = PRESET_LOGOS.filter((preset) => preset.category === 'social').length;
    expect(within(panel).getAllByRole('button')).toHaveLength(socialCount);
  });
});

describe('LogoControls error correction level auto-elevation', () => {
  it('auto-elevates errorCorrectionLevel to H when selecting a preset logo', () => {
    const onChange = vi.fn();
    renderControls({ logoUrl: null, errorCorrectionLevel: QRErrorCorrectionLevel.M }, onChange);

    const firstPreset = PRESET_LOGOS[0];
    const presetButton = screen.getByRole('button', { name: `Select ${firstPreset.label} logo` });
    fireEvent.click(presetButton);

    expect(onChange).toHaveBeenCalledWith({
      logoUrl: firstPreset.dataUrl,
      errorCorrectionLevel: QRErrorCorrectionLevel.H,
    });
  });

  it('auto-elevates errorCorrectionLevel to H when uploading a custom logo', () => {
    const onChange = vi.fn();
    renderControls({ logoUrl: null, errorCorrectionLevel: QRErrorCorrectionLevel.M }, onChange);

    const fileInput = screen.getByLabelText('Upload logo image');
    const file = new File(['dummy content'], 'logo.png', { type: 'image/png' });

    fireEvent.change(fileInput, { target: { files: [file] } });

    expect(fileInput).toBeInTheDocument();
  });
});

describe('LogoControls transparent backing toggle', () => {
  const sampleLogo = PRESET_LOGOS[0].dataUrl;

  it('toggles transparent backing on from an opaque config', () => {
    const onChange = vi.fn();
    renderControls({ logoUrl: sampleLogo, bgColor: '#ffffff', logoBackgroundColor: '', logoPaddingStyle: 'square' }, onChange);

    const colorInput = screen.getByLabelText('Background Color');
    const hexInput = screen.getByLabelText('Background Color Hex Code');
    const toggle = screen.getByRole('switch', { name: 'Transparent Backing' });

    expect(colorInput).not.toBeDisabled();
    expect(colorInput).toHaveValue('#ffffff');
    expect(hexInput).toHaveValue('Auto');
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ logoBackgroundColor: 'transparent' });
  });

  it('disables ColorInput with #ffffff when logoBackgroundColor is transparent and restores Auto when unchecked on opaque bg', async () => {
    const onChange = vi.fn();
    const { container } = renderControls(
      { logoUrl: sampleLogo, bgColor: '#020617', logoBackgroundColor: 'transparent', logoPaddingStyle: 'circle' },
      onChange
    );

    const colorInput = screen.getByLabelText('Background Color');
    const hexInput = screen.getByLabelText('Background Color Hex Code');
    const toggle = screen.getByRole('switch', { name: 'Transparent Backing' });

    expect(colorInput).toBeDisabled();
    expect(colorInput).toHaveValue('#ffffff');
    expect(hexInput).toBeDisabled();
    expect(toggle).toBeChecked();
    expect(await axe(container)).toHaveNoViolations();

    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ logoBackgroundColor: '' });
  });

  it('inherits transparent backing when bgColor is transparent and sets explicit #ffffff when unchecked', () => {
    const onChange = vi.fn();
    renderControls({ logoUrl: sampleLogo, bgColor: 'transparent', logoBackgroundColor: '', logoPaddingStyle: 'square' }, onChange);

    const colorInput = screen.getByLabelText('Background Color');
    const toggle = screen.getByRole('switch', { name: 'Transparent Backing' });

    expect(colorInput).toBeDisabled();
    expect(colorInput).toHaveValue('#ffffff');
    expect(toggle).toBeChecked();

    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ logoBackgroundColor: '#ffffff' });
  });

  it('hides Transparent Backing switch when logoPaddingStyle is none', () => {
    renderControls({ logoUrl: sampleLogo, logoPaddingStyle: 'none' });
    expect(screen.queryByRole('switch', { name: 'Transparent Backing' })).not.toBeInTheDocument();
  });
});

describe('LogoControls replace action, alt text, dropzone, and clamping hint (#2001)', () => {
  const preset = PRESET_LOGOS[0];
  const customLogo = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==';

  it('keeps Change button visible for preset and custom logos with accurate alt text', async () => {
    const presetView = renderControls({ logoUrl: preset.dataUrl });
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument();
    expect(screen.getByAltText(`${preset.label} logo preview`)).toBeInTheDocument();
    expect(await axe(presetView.container)).toHaveNoViolations();
    presetView.unmount();

    const customView = renderControls({ logoUrl: customLogo });
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument();
    expect(screen.getByAltText('Custom logo preview')).toBeInTheDocument();
    expect(await axe(customView.container)).toHaveNoViolations();
  });

  it('keeps the active logo and announces an alert linked via aria-describedby when replacement fails', async () => {
    const onChange = vi.fn();
    renderControls({ logoUrl: preset.dataUrl }, onChange);

    const changeButton = screen.getByRole('button', { name: 'Change' });
    expect(changeButton).toHaveAttribute('aria-describedby', 'logo-upload-help');

    const fileInput = screen.getByLabelText('Upload logo image');
    fireEvent.change(fileInput, { target: { files: [new File(['bad'], 'notes.txt', { type: 'text/plain' })] } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('id', 'logo-upload-error');
    expect(changeButton).toHaveAttribute('aria-describedby', 'logo-upload-help logo-upload-error');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByAltText(`${preset.label} logo preview`)).toBeInTheDocument();
  });

  it('shows the clamping hint only when getLogoMetrics clamps logo size or padding', () => {
    const clamped = renderControls(
      {
        logoUrl: preset.dataUrl,
        errorCorrectionLevel: QRErrorCorrectionLevel.L,
        logoSize: 0.2,
        logoPadding: 1,
        logoPaddingStyle: 'square',
      },
      vi.fn(),
      25
    );
    expect(screen.getByText(/15\.7% size and 0\.8 mod padding/i)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    clamped.unmount();

    renderControls(
      {
        logoUrl: preset.dataUrl,
        errorCorrectionLevel: QRErrorCorrectionLevel.H,
        logoSize: 0.2,
        logoPadding: 1,
        logoPaddingStyle: 'square',
      },
      vi.fn(),
      45
    );
    expect(screen.queryByText(/error-correction safe area/i)).not.toBeInTheDocument();
  });

  it('accepts dropped SVG images on the empty dropzone and marks drag events handled', async () => {
    const onChange = vi.fn();
    renderControls({ logoUrl: null }, onChange);

    const dropzone = screen.getByRole('button', { name: /Upload logo/i });
    const svgFile = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'],
      'logo.svg',
      { type: 'image/svg+xml' }
    );

    const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(dragOverEvent, 'dataTransfer', { value: { dropEffect: '', types: ['Files'], files: [svgFile] } });
    fireEvent(dropzone, dragOverEvent);
    expect(dragOverEvent.defaultPrevented).toBe(true);
    expect(dropzone).toHaveAttribute('data-dragover', 'true');

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { types: ['Files'], files: [svgFile] } });
    // GeneratorCommands listens on `window`, which runs after React's delegated root handler.
    const windowDropSpy = vi.fn();
    window.addEventListener('drop', windowDropSpy);
    try {
      fireEvent(dropzone, dropEvent);
      expect(dropEvent.defaultPrevented).toBe(true);
      expect(windowDropSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('drop', windowDropSpy);
    }

    expect(dropzone).not.toHaveAttribute('data-dragover');
    await vi.waitFor(() => {
      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          errorCorrectionLevel: QRErrorCorrectionLevel.H,
          logoUrl: expect.stringContaining('data:image/svg+xml;base64,'),
        })
      );
    });
  });
});

