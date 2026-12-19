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

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageContent } from '@/data/pageProseBuilder';
import { PrerenderedContentSlot } from './PrerenderedContentSlot';

const loadPageProseMock = vi.fn<(routeId: string) => Promise<PageContent | null>>();

vi.mock('virtual:page-prose-loader', () => ({
  loadPageProse: (routeId: string) => loadPageProseMock(routeId),
}));

const sampleServerPage: PageContent = {
  id: 'mosaic-qr-code',
  title: 'Mosaic QR Code',
  related: [],
  guides: [],
};

describe('PrerenderedContentSlot', () => {
  beforeEach(() => {
    loadPageProseMock.mockReset();
    document.body.innerHTML = '';
  });

  it('renders full serverContent directly without calling loadPageProse', () => {
    const renderFn = vi.fn((content: PageContent) => <p>{content.title}</p>);

    render(
      <PrerenderedContentSlot
        id="test-slot"
        routeId="mosaic-qr-code"
        serverContent={sampleServerPage}
        render={renderFn}
      />,
    );

    expect(renderFn).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Mosaic QR Code')).toBeInTheDocument();
    expect(loadPageProseMock).not.toHaveBeenCalled();
  });

  it('preserves matching prerendered DOM without calling render or loadPageProse, and wires delegated handlers', () => {
    const host = document.createElement('div');
    host.innerHTML =
      '<div id="test-slot" data-prerendered-route="mosaic-qr-code"><button type="button" data-demo="1">Preserved action</button></div>';
    document.body.appendChild(host);

    const renderFn = vi.fn(() => <p>Should not render</p>);
    const onPreservedClick = vi.fn();
    const cleanup = vi.fn();
    const onPreservedMount = vi.fn(() => cleanup);

    const { unmount } = render(
      <PrerenderedContentSlot
        id="test-slot"
        routeId="mosaic-qr-code"
        serverContent={null}
        render={renderFn}
        onPreservedClick={onPreservedClick}
        onPreservedMount={onPreservedMount}
      />,
      { container: host, hydrate: true },
    );

    expect(renderFn).not.toHaveBeenCalled();
    expect(loadPageProseMock).not.toHaveBeenCalled();
    expect(onPreservedMount).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Preserved action' }));
    expect(onPreservedClick).toHaveBeenCalledTimes(1);

    unmount();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('lazily loads prose via virtual:page-prose-loader on SPA navigation when prerendered DOM is absent or mismatched', async () => {
    loadPageProseMock.mockResolvedValue(sampleServerPage);
    const onLazyContentReady = vi.fn();

    render(
      <PrerenderedContentSlot
        id="test-slot"
        routeId="mosaic-qr-code"
        as="section"
        serverContent={null}
        render={(content) => <p>Loaded: {content.title}</p>}
        onLazyContentReady={onLazyContentReady}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Loaded: Mosaic QR Code')).toBeInTheDocument();
      expect(onLazyContentReady).toHaveBeenCalledTimes(1);
    });
    expect(loadPageProseMock).toHaveBeenCalledWith('mosaic-qr-code');
  });

  it('ignores stale prerendered DOM from a different route and falls back to lazy loading', async () => {
    const existing = document.createElement('div');
    existing.id = 'test-slot';
    existing.setAttribute('data-prerendered-route', 'other-route');
    existing.textContent = 'Stale prose';
    document.body.appendChild(existing);

    loadPageProseMock.mockResolvedValue(sampleServerPage);

    await act(async () => {
      render(
        <PrerenderedContentSlot
          id="test-slot"
          routeId="mosaic-qr-code"
          serverContent={null}
          render={(content) => <p>Fresh: {content.title}</p>}
        />,
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Fresh: Mosaic QR Code')).toBeInTheDocument();
    });
    expect(loadPageProseMock).toHaveBeenCalledWith('mosaic-qr-code');
  });
});
