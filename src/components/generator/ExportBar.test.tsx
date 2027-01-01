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
import { useRef } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { QRType, type QRConfig } from '@/packages/core/types';
import { ToastProvider } from '@/components/ui/Toast';
import { useExportFlow } from '@/hooks/useExportFlow';
import type { ExportStatus } from '@/hooks/useQRDownload';
import { ExportBar } from './ExportBar';
import { EMPTY_STATE_ID } from './exportsOffNote';

const exportAsset = vi.hoisted(() => vi.fn());
const warmScanCheckMock = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@/hooks/useQRDownload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useQRDownload')>()),
  exportQRAsset: (_config: QRConfig, format: string, options?: unknown) => exportAsset(format, options),
}));
vi.mock('@/packages/scannability/scan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/packages/scannability/scan')>()),
  warmScanCheck: warmScanCheckMock,
}));

const config: QRConfig = { ...DEFAULT_CONFIG, type: QRType.URL, value: 'https://example.com' };

function Harness({ isEmpty = false, isDefaultBaseline = false }: { isEmpty?: boolean; isDefaultBaseline?: boolean }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const activeConfig = isDefaultBaseline ? DEFAULT_CONFIG : config;
  const flow = useExportFlow({
    config: activeConfig,
    effectiveConfig: activeConfig,
    isEmpty,
    refused: false,
    isDefaultBaseline,
    previewFailure: null,
    verdict: 'physical-pass',
    health: undefined,
  });
  return (
    <>
      {isEmpty && <p id={EMPTY_STATE_ID}>Sample Preview</p>}
      <ExportBar flow={flow} verdict="physical-pass" health={undefined} canShare rowRef={rowRef} inputFocused={false} />
    </>
  );
}

const renderBar = (isEmpty?: boolean, isDefaultBaseline?: boolean) =>
  render(<ToastProvider><Harness isEmpty={isEmpty} isDefaultBaseline={isDefaultBaseline} /></ToastProvider>);
const downloadButton = () => screen.getByRole('button', { name: /^Download PNG$|^Downloaded$/ });

describe('ExportBar', () => {
  beforeEach(() => {
    exportAsset.mockReset();
    exportAsset.mockImplementation(async (format: string) => ({ success: true, format }));
    warmScanCheckMock.mockReset();
    warmScanCheckMock.mockResolvedValue(undefined);
  });

  it('marks every export off, says why, and exports nothing while there is no content', async () => {
    renderBar(true);
    for (const button of [downloadButton(), screen.getByRole('button', { name: 'Copy QR code to clipboard' }), screen.getByRole('button', { name: 'Share QR code' })]) {
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAttribute('aria-describedby', EMPTY_STATE_ID);
    }
    await userEvent.click(downloadButton());
    expect(exportAsset).not.toHaveBeenCalled();
  });

  it('shows the busy state on the button that is exporting', async () => {
    let finish: (status: ExportStatus) => void = () => {};
    exportAsset.mockImplementationOnce(() => new Promise<ExportStatus>((resolve) => { finish = resolve; }));
    renderBar();
    await userEvent.click(downloadButton());
    expect(downloadButton()).toHaveAttribute('aria-busy', 'true');
    await waitFor(() => expect(exportAsset).toHaveBeenCalledTimes(1));
    await act(async () => finish({ success: true, format: 'png' }));
    expect(downloadButton()).not.toHaveAttribute('aria-busy', 'true');
  });

  it('shows Downloaded and announces it once the export finishes, with focus back on the button', async () => {
    renderBar();
    await userEvent.click(downloadButton());
    expect(await screen.findByRole('button', { name: 'Downloaded' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('PNG downloaded');
  });

  it('opens and closes the download options', async () => {
    renderBar();
    const toggle = screen.getByRole('button', { name: 'Download options' });
    await userEvent.click(toggle);
    expect(await screen.findByRole('group', { name: 'Download options' })).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes download options on Escape even when the trigger was hovered and clicked', async () => {
    const user = userEvent.setup();
    renderBar();
    const toggle = screen.getByRole('button', { name: 'Download options' });
    await user.hover(toggle);
    await user.click(toggle);
    expect(await screen.findByRole('group', { name: 'Download options' })).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: 'Download options' })).not.toBeInTheDocument();
  });

  it('copies SVG from the download options panel without duplicating Copy image and passes axe', async () => {
    const { container } = renderBar();
    const toggle = screen.getByRole('button', { name: 'Download options' });
    await userEvent.click(toggle);
    expect(await screen.findByRole('group', { name: 'Download options' })).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    expect(await axe(container)).toHaveNoViolations();
    expect(screen.queryByRole('button', { name: 'Copy image' })).not.toBeInTheDocument();

    const copySvgButton = screen.getByRole('button', { name: 'Copy as SVG' });
    expect(copySvgButton).toBeInTheDocument();

    await userEvent.click(copySvgButton);
    expect(exportAsset).toHaveBeenCalledWith('svg-copy', expect.objectContaining({ size: 2048 }));
  });

  it('renders download options inside a bottom sheet modal below md with close button, backdrop dismiss, Escape, and zero axe violations', async () => {
    const originalMatchMedia = window.matchMedia;
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));

    try {
      const user = userEvent.setup();
      renderBar();
      const toggle = screen.getByRole('button', { name: 'Download options' });
      await user.click(toggle);

      const dialog = await screen.findByRole('dialog', { name: 'Download options' });
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(dialog).toBeInTheDocument();
      expect(document.body.style.overflow).toBe('hidden');
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      expect(await axe(document.body)).toHaveNoViolations();

      // Selecting Custom size reveals Width in pixels inside the sheet without closing it.
      await user.click(screen.getByRole('radio', { name: 'Custom' }));
      expect(screen.getByLabelText('Width in pixels')).toBeInTheDocument();

      // Close button dismisses the sheet and restores scroll lock.
      await user.click(screen.getByRole('button', { name: 'Close download options' }));
      expect(screen.queryByRole('dialog', { name: 'Download options' })).not.toBeInTheDocument();
      expect(document.body.style.overflow).toBe('');

      // Reopen and dismiss via backdrop click.
      await user.click(toggle);
      expect(screen.getByRole('dialog', { name: 'Download options' })).toBeInTheDocument();
      const backdrop = document.body.querySelector('[role="presentation"]');
      expect(backdrop).not.toBeNull();
      await user.click(backdrop!);
      expect(screen.queryByRole('dialog', { name: 'Download options' })).not.toBeInTheDocument();

      // Reopen and dismiss via Escape.
      await user.click(toggle);
      expect(screen.getByRole('dialog', { name: 'Download options' })).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: 'Download options' })).not.toBeInTheDocument();
    } finally {
      vi.stubGlobal('matchMedia', originalMatchMedia);
    }
  });

  it('has no axe violations, with exports on or off', async () => {
    const { container, unmount } = renderBar();
    expect(await axe(container)).toHaveNoViolations();
    unmount();
    const off = renderBar(true);
    expect(await axe(off.container)).toHaveNoViolations();
  });

  it('warms the export scan check once when hovering or focusing export controls on the default baseline', async () => {
    const user = userEvent.setup();
    renderBar(false, true);
    expect(warmScanCheckMock).not.toHaveBeenCalled();

    const copyButton = screen.getByRole('button', { name: 'Copy QR code to clipboard' });
    await user.hover(copyButton);
    expect(warmScanCheckMock).toHaveBeenCalledTimes(1);

    copyButton.focus();
    expect(warmScanCheckMock).toHaveBeenCalledTimes(1);
  });
});
