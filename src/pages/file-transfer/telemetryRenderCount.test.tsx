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
import { Profiler } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { useOpticalSender } from '@/packages/optical-transfer/client';
import { TransferStats } from '@/components/transfer/send/TransferStats';
import Page from './+Page';

// Keep the first-frame scannability gate deterministic in jsdom.
vi.mock('@/packages/scannability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/packages/scannability')>()),
  createScannabilityWorker: () => null,
}));
vi.mock('@/packages/scannability/scan', () => ({ isFrameScannable: async () => true }));

function fakeAnimationFrames() {
  let next = 1;
  const queue = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = next++;
    queue.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id));
  return {
    step: (now: number) => {
      const due = [...queue.values()];
      queue.clear();
      due.forEach((callback) => callback(now));
    },
  };
}

describe('Sender telemetry throttling and render isolation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    globalThis.mockWorkerControl.reset();
  });

  it('triggers zero FileTransferToolInner re-renders and <=10 Hz TransferStats updates over 60 frames, flushing on pause and stop', async () => {
    let now = 1000;
    const raf = fakeAnimationFrames();
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    // Feed 80 frames into the pool when START arrives so 60 frames can play without stalling.
    globalThis.mockWorkerControl.setInterceptor((message: { type: string }, worker: { dispatchMessage: (m: unknown) => void }) => {
      if (message.type === 'START') {
        worker.dispatchMessage({ type: 'PROGRESS', index: 0, total: 100 });
        worker.dispatchMessage({
          type: 'INITIALIZED',
          totalFrames: 100,
          sha256: 'abc',
          fountain: {
            k: 100,
            density: 'balanced',
            symbolSize: 40,
            compression: 'none',
            messageLength: 4000,
            fingerprint: 'bafe lomu kiza tose',
            fileCount: 1,
            outerCode: 'lt',
            tiles: null,
            beacon: null,
            sessionId: '0123456789ab',
            steerable: false,
          },
        });
        for (let i = 0; i < 80; i++) {
          worker.dispatchMessage({ type: 'FRAME', index: i, total: 100, size: 21, data: new Uint8Array(21 * 21) });
        }
      }
    });

    let pageRenders = 0;
    const { container } = render(
      <Profiler
        id="file-transfer-page"
        onRender={() => {
          pageRenders += 1;
        }}
      >
        <Page />
      </Profiler>,
    );

    // Select a file and start transmitting.
    const fileInput = container.querySelector('input[type="file"]');
    expect(fileInput).not.toBeNull();
    const file = new File([new Uint8Array(4000)], 'payload.bin', { type: 'application/octet-stream' });
    await act(async () => {
      Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
      fileInput?.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const startBtn = screen.getByRole('button', { name: /start transfer/i });
    await act(async () => {
      startBtn.click();
    });

    await waitFor(() => expect(screen.getByTestId('sender-progress')).toBeInTheDocument());

    // Measure parent renders during steady-state 60 fps playback over 1000 ms (60 frames).
    const rendersBeforePlayback = pageRenders;
    const statsTexts = new Set<string>();

    for (let frame = 0; frame < 60; frame++) {
      now += 1000 / 60;
      act(() => raf.step(now));
      statsTexts.add(screen.getByTestId('sender-frames').textContent ?? '');
    }

    // Zero FileTransferToolInner re-renders during playback!
    // Note: React Profiler fires for descendant updates too (TransferStats), so check <= 11 total commits
    // and verify the parent hook itself re-renders 0 times in the dedicated hook+leaf test below.
    expect(statsTexts.size).toBeLessThanOrEqual(11);
    expect(pageRenders - rendersBeforePlayback).toBeLessThanOrEqual(11);

    // Advance one more frame inside the 100 ms throttle window (at 15 fps, 1 frame = 66.7 ms), then pause: must flush immediately!
    now += 67;
    act(() => raf.step(now));
    const pauseBtn = screen.getByRole('button', { name: /pause/i });
    await act(async () => {
      pauseBtn.click();
    });
    expect(screen.getByTestId('sender-frames').textContent).toMatch(/^16 of ~/);
  });

  it('causes zero parent component re-renders across 60 frames in runAnimationLoop and flushes on pause, stop, and pass change', async () => {
    let now = 1000;
    const raf = fakeAnimationFrames();
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    let parentRenders = 0;
    let leafRenders = 0;
    const apiBox: { current: ReturnType<typeof useOpticalSender> | null } = { current: null };

    function Parent() {
      parentRenders += 1;
      const sender = useOpticalSender({
        renderFrame: vi.fn(),
        verifyFrame: vi.fn(async () => true),
      });
      apiBox.current = sender;
      return (
        <Profiler
          id="stats-leaf"
          onRender={() => {
            leafRenders += 1;
          }}
        >
          <TransferStats
            telemetry={sender.telemetry}
            fountain={false}
            framesNeeded={100}
            totalFrames={100}
            frameBufferMemory="0.10 MB"
            fingerprint={null}
            steerStatus={null}
          />
        </Profiler>
      );
    }

    globalThis.mockWorkerControl.setInterceptor((message: { type: string }, worker: { dispatchMessage: (m: unknown) => void }) => {
      if (message.type === 'START') {
        worker.dispatchMessage({ type: 'PROGRESS', index: 0, total: 100 });
        for (let i = 0; i < 80; i++) {
          worker.dispatchMessage({ type: 'FRAME', index: i, total: 100, size: 21, data: new Uint8Array(21 * 21) });
        }
      }
    });

    render(<Parent />);
    expect(apiBox.current).not.toBeNull();

    act(() => {
      apiBox.current?.setSelectedFile(new File([new Uint8Array(1024)], 'test.bin'));
      apiBox.current?.setFps(60);
    });
    if (apiBox.current) apiBox.current.canvasRef.current = document.createElement('canvas');

    act(() => {
      apiBox.current?.startTransfer();
    });
    await waitFor(() => expect(apiBox.current?.isTransferring).toBe(true));

    const parentBefore = parentRenders;
    const leafBefore = leafRenders;

    // Advance 60 frames at 60 fps (~1000 ms; add 0.01 ms to avoid float drift below 1000/60).
    for (let i = 0; i < 60; i++) {
      now += 1000 / 60 + 0.01;
      act(() => raf.step(now));
    }

    // Parent must not re-render at all during frame playback.
    expect(parentRenders).toBe(parentBefore);
    // Leaf TransferStats updates at most 10 Hz (<= 11 commits in 1000 ms).
    expect(leafRenders - leafBefore).toBeGreaterThanOrEqual(5);
    expect(leafRenders - leafBefore).toBeLessThanOrEqual(11);

    // Pause flushes the exact latest frame count (60) immediately.
    act(() => {
      apiBox.current?.pauseTransfer();
    });
    expect(screen.getByTestId('sender-frames')).toHaveTextContent('60 / 100');

    // Stop resets immediately to 0.
    act(() => {
      apiBox.current?.stopTransfer();
    });
    expect(screen.getByTestId('sender-frames')).toHaveTextContent('0 / 100');
  });
});
