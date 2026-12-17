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

// @vitest-environment jsdom
import { memo, type ComponentType } from 'react';
import { render, act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ToastProvider } from '@/components/ui/Toast';
import { TRANSFER_DENSITY_PROFILES, createPrismSession } from '@/packages/optical-transfer';
import type { ScanCorners } from '@/packages/optical-scanner/client';

const { renderCounts, isReactMemo } = vi.hoisted(() => ({
  renderCounts: {
    CameraPanel: 0,
    VideoPanel: 0,
    ReceiveOptions: 0,
    ReceiveSimulator: 0,
    BetaNotice: 0,
  },
  isReactMemo: (component: unknown): boolean =>
    typeof component === 'object' && component !== null && '$$typeof' in component && component.$$typeof === Symbol.for('react.memo'),
}));

function makeMemoSpy<P extends object>(
  reactMemo: typeof memo,
  Component: ComponentType<P>,
  key: keyof typeof renderCounts
): ComponentType<P> {
  const Spy = (props: P) => {
    renderCounts[key] += 1;
    return <Component {...props} />;
  };
  return isReactMemo(Component) ? reactMemo(Spy) : Spy;
}

vi.mock('@/components/transfer/receive/CameraPanel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/transfer/receive/CameraPanel')>();
  const { memo: reactMemo } = await import('react');
  return { ...actual, CameraPanel: makeMemoSpy(reactMemo, actual.CameraPanel, 'CameraPanel') };
});

vi.mock('@/components/transfer/receive/VideoPanel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/transfer/receive/VideoPanel')>();
  const { memo: reactMemo } = await import('react');
  return { ...actual, VideoPanel: makeMemoSpy(reactMemo, actual.VideoPanel, 'VideoPanel') };
});

vi.mock('@/components/transfer/receive/ReceiveOptions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/transfer/receive/ReceiveOptions')>();
  const { memo: reactMemo } = await import('react');
  return { ...actual, ReceiveOptions: makeMemoSpy(reactMemo, actual.ReceiveOptions, 'ReceiveOptions') };
});

vi.mock('@/components/transfer/receive/ReceiveSimulator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/transfer/receive/ReceiveSimulator')>();
  const { memo: reactMemo } = await import('react');
  return { ...actual, ReceiveSimulator: makeMemoSpy(reactMemo, actual.ReceiveSimulator, 'ReceiveSimulator') };
});

vi.mock('@/components/BetaNotice', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/BetaNotice')>();
  const { memo: reactMemo } = await import('react');
  return { ...actual, BetaNotice: makeMemoSpy(reactMemo, actual.BetaNotice, 'BetaNotice') };
});

let scanSuccessCallback: ((data: string, corners?: ScanCorners | null) => void) | undefined;

vi.mock('@/packages/optical-scanner/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/optical-scanner/client')>();
  return {
    ...actual,
    useQrScanner: (options: Parameters<typeof actual.useQrScanner>[0]) => {
      const onScanSuccess = options?.onScanSuccess;
      scanSuccessCallback = onScanSuccess
        ? (data, corners = null) => onScanSuccess(data, { text: data, bytes: null, corners, source: 'qr-decode', durationMs: 0 })
        : undefined;
      return actual.useQrScanner(options);
    },
  };
});

import Page from './+Page';

describe('Receive page panel memoization', () => {
  beforeEach(() => {
    renderCounts.CameraPanel = 0;
    renderCounts.VideoPanel = 0;
    renderCounts.ReceiveOptions = 0;
    renderCounts.ReceiveSimulator = 0;
    renderCounts.BetaNotice = 0;
    global.URL.createObjectURL = vi.fn(() => 'mock-download-url');
    global.URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  });

  afterEach(() => {
    globalThis.mockWorkerControl.setInterceptor(null);
    vi.restoreAllMocks();
  });

  it('does not re-render CameraPanel, ReceiveOptions, ReceiveSimulator, or BetaNotice on fountainStats or lockOn updates', async () => {
    let progressCount = 0;
    globalThis.mockWorkerControl.setInterceptor((message: { type?: string }, worker: { dispatchMessage: (data: unknown) => void }) => {
      if (message.type !== 'FOUNTAIN_DROPLET') return;
      progressCount += 1;
      worker.dispatchMessage({
        type: 'PROGRESS',
        progress: progressCount * 10,
        current: progressCount,
        total: 20,
        rank: progressCount,
        dropletsReceived: progressCount,
      });
    });

    const { errorCorrectionLevel, maxVersion } = TRANSFER_DENSITY_PROFILES.balanced;
    const { stream } = await createPrismSession(new TextEncoder().encode('memo check '.repeat(40)), {
      fileName: 'memo.txt',
      mimeType: 'text/plain',
      errorCorrectionLevel,
      maxVersion,
    });

    render(
      <ToastProvider>
        <Page />
      </ToastProvider>
    );

    // First progress transitions canClear from false -> true, so CameraPanel renders once more.
    act(() => {
      scanSuccessCallback!(stream.frameText(1), [
        { x: 10, y: 10 },
        { x: 90, y: 10 },
        { x: 90, y: 90 },
        { x: 10, y: 90 },
      ]);
    });
    await waitFor(() => {
      expect(screen.getByTestId('fountain-droplets')).toHaveTextContent('1');
    });

    const countsAfterFirst = { ...renderCounts };

    // Subsequent fountainStats and lockOn updates should NOT re-render the memoized panels.
    for (let step = 2; step <= 4; step++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 70));
        scanSuccessCallback!(stream.frameText(step), [
          { x: 10 + step * 10, y: 10 },
          { x: 90 + step * 10, y: 10 },
          { x: 90 + step * 10, y: 90 },
          { x: 10 + step * 10, y: 90 },
        ]);
      });
      await waitFor(() => {
        expect(screen.getByTestId('fountain-droplets')).toHaveTextContent(String(step));
      });
    }

    expect(screen.getByTestId('fountain-droplets')).toHaveTextContent('4');
    expect(renderCounts.CameraPanel).toBe(countsAfterFirst.CameraPanel);
    expect(renderCounts.ReceiveOptions).toBe(countsAfterFirst.ReceiveOptions);
    expect(renderCounts.ReceiveSimulator).toBe(countsAfterFirst.ReceiveSimulator);
    expect(renderCounts.BetaNotice).toBe(countsAfterFirst.BetaNotice);
  });

  it('does not re-render VideoPanel on fountainStats or lockOn updates in video mode', async () => {
    let progressCount = 0;
    globalThis.mockWorkerControl.setInterceptor((message: { type?: string }, worker: { dispatchMessage: (data: unknown) => void }) => {
      if (message.type !== 'FOUNTAIN_DROPLET') return;
      progressCount += 1;
      worker.dispatchMessage({
        type: 'PROGRESS',
        progress: progressCount * 10,
        current: progressCount,
        total: 20,
        rank: progressCount,
        dropletsReceived: progressCount,
      });
    });

    const { errorCorrectionLevel, maxVersion } = TRANSFER_DENSITY_PROFILES.balanced;
    const { stream } = await createPrismSession(new TextEncoder().encode('video memo '.repeat(40)), {
      fileName: 'memo.txt',
      mimeType: 'text/plain',
      errorCorrectionLevel,
      maxVersion,
    });

    render(
      <ToastProvider>
        <Page />
      </ToastProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /^video file/i }));
    });

    act(() => {
      scanSuccessCallback!(stream.frameText(1), [
        { x: 10, y: 10 },
        { x: 90, y: 10 },
        { x: 90, y: 90 },
        { x: 10, y: 90 },
      ]);
    });
    await waitFor(() => {
      expect(screen.getByTestId('fountain-droplets')).toHaveTextContent('1');
    });

    const videoCountAfterFirst = renderCounts.VideoPanel;
    expect(videoCountAfterFirst).toBeGreaterThan(0);

    for (let step = 2; step <= 4; step++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 70));
        scanSuccessCallback!(stream.frameText(step), [
          { x: 10 + step * 10, y: 10 },
          { x: 90 + step * 10, y: 10 },
          { x: 90 + step * 10, y: 90 },
          { x: 10 + step * 10, y: 90 },
        ]);
      });
      await waitFor(() => {
        expect(screen.getByTestId('fountain-droplets')).toHaveTextContent(String(step));
      });
    }

    expect(screen.getByTestId('fountain-droplets')).toHaveTextContent('4');
    expect(renderCounts.VideoPanel).toBe(videoCountAfterFirst);
  });
});
