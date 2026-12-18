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

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../../tests/utils/axe';
import { BulkCsvWorkspace } from './BulkCsvWorkspace';
import { ToastProvider } from './ui/Toast';
import { PageCopyContext } from '@/data/copy/PageCopyContext';
import { PageContentContext } from '@/data/PageContentContext';
import { buildPageContent } from '@/data/pageContent';
import { copy } from '@/data/copy/bulk-csv-qr-code';
import { bulkCsvInputRuntime } from './inputs/bulkCsvRuntime';
import { registerInputRuntime } from './inputs/inputRuntimes';
import { clearRetainedAppearance } from '@/context/QRContext';
import { STYLE_FILE_FORMAT } from '@/utils/styleFile';

vi.mock('./QRCanvas', () => ({
  default: ({ config }: { config: { value: string; fgColor: string } }) => (
    <canvas data-testid="qr-canvas-mock" data-value={config.value} data-fg={config.fgColor} />
  ),
}));

vi.mock('@/hooks/useScannability', () => ({
  useScannability: () => ({
    status: 'idle',
    health: undefined,
    checkScannability: vi.fn(),
    workerRecoveryActive: false,
  }),
}));

const bulkPageContent = buildPageContent({ urlPathname: '/bulk-csv-qr-code' });

function renderWorkspace() {
  registerInputRuntime(bulkCsvInputRuntime);
  return render(
    <ToastProvider>
      <PageContentContext.Provider value={bulkPageContent}>
        <PageCopyContext.Provider value={copy}>
          <BulkCsvWorkspace title="Bulk QR Code Generator from CSV" toolId="bulk-csv-qr-code" />
        </PageCopyContext.Provider>
      </PageContentContext.Provider>
    </ToastProvider>,
  );
}

describe('BulkCsvWorkspace', () => {
  beforeEach(() => {
    clearRetainedAppearance();
  });

  it('renders ToolWorkspaceLayout with mode switcher, mobile jump link, BulkCsvInput, StyleControls, PreviewCard, and SidebarContent', async () => {
    renderWorkspace();

    expect(screen.getByTestId('tool-workspace')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: /Bulk QR Code Generator from CSV/i })).toBeInTheDocument();

    // Mode switcher: Bulk CSV active, Single QR linking to /
    const nav = screen.getByRole('navigation', { name: 'Generator mode' });
    expect(nav).toBeInTheDocument();
    const bulkLink = screen.getByRole('link', { name: /Bulk CSV/ });
    const singleLink = screen.getByRole('link', { name: /Single QR/ });
    expect(bulkLink).toHaveAttribute('aria-current', 'page');
    expect(singleLink).toHaveAttribute('href', '/');
    expect(singleLink).not.toHaveAttribute('aria-current');

    // Mobile jump link
    const jumpLink = screen.getByRole('link', { name: /Preview Row 1/i });
    expect(jumpLink).toHaveAttribute('href', '#qr-preview');

    // BulkCsvInput loads in the primary slot
    expect(await screen.findByRole('button', { name: /Choose File/i })).toBeInTheDocument();

    // Secondary slot (Appearance / StyleControls) and PreviewCard with batch banner
    expect(screen.getByText('Appearance')).toBeInTheDocument();
    expect(screen.getByTestId('preview-status')).toBeInTheDocument();
    expect(screen.getByTestId('bulk-preview-banner')).toHaveTextContent(/Row 1 preview/i);

    // Below-workspace educational content (How-to & FAQ from PageCopyContext)
    expect(screen.getByText(/How to Make Bulk QR Codes/i)).toBeInTheDocument();
  });

  it('omits single-QR TypeSelector, Scan QR Code button, ExportBar, and mobile sticky bar', async () => {
    renderWorkspace();
    await screen.findByRole('button', { name: /Choose File/i });

    expect(screen.queryByRole('navigation', { name: /QR code type/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Scan QR Code/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('export-actions')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download PNG/i })).not.toBeInTheDocument();
    expect(document.querySelector('[data-docked-bar]')).toBeNull();
  });

  it('supports .qrcraftly.json style-file drop and style undo/redo while disabling Ctrl+S and Ctrl+C single-QR shortcuts', async () => {
    renderWorkspace();
    await screen.findByRole('button', { name: /Choose File/i });

    const canvas = screen.getByTestId('qr-canvas-mock');
    const initialFg = canvas.getAttribute('data-fg');

    // Drop a .qrcraftly.json style file
    const styleFile = new File(
      [JSON.stringify({ format: STYLE_FILE_FORMAT, version: 1, style: { fgColor: '#112233' } })],
      'brand.qrcraftly.json',
      { type: 'application/json' },
    );
    fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [styleFile] } });

    await waitFor(() => {
      expect(screen.getByTestId('qr-canvas-mock')).toHaveAttribute('data-fg', '#112233');
    });

    // Undo restores previous style; Redo reapplies it
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitFor(() => {
      expect(screen.getByTestId('qr-canvas-mock')).toHaveAttribute('data-fg', initialFg ?? '#000000');
    });
    await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await waitFor(() => {
      expect(screen.getByTestId('qr-canvas-mock')).toHaveAttribute('data-fg', '#112233');
    });

    // Ctrl+S is not intercepted in batch mode
    const saveEvent = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true, bubbles: true });
    document.dispatchEvent(saveEvent);
    expect(saveEvent.defaultPrevented).toBe(false);

    // Ctrl+C inside preview is not intercepted in batch mode
    const stage = screen.getByTestId('qr-stage');
    const copyEvent = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true, bubbles: true });
    stage.dispatchEvent(copyEvent);
    expect(copyEvent.defaultPrevented).toBe(false);
  });

  it('has no axe accessibility violations', async () => {
    const { container } = renderWorkspace();
    await screen.findByRole('button', { name: /Choose File/i });
    expect(await axe(container)).toHaveNoViolations();
  });
});
