// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useOpticalReceiver } from '../client';
import { receiverOptions } from './fixtures';

type ScanOptions = { onScanSuccess?: (data: string, result: unknown) => void };
let scanOptions: ScanOptions | undefined;

vi.mock('@/packages/optical-scanner/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/optical-scanner/client')>();
  return {
    ...actual,
    useQrScanner: (options: ScanOptions) => {
      scanOptions = options;
      return {
        state: { status: 'idle' },
        start: vi.fn(),
        stop: vi.fn(),
        startScanning: vi.fn(),
        stopScanning: vi.fn(),
      };
    },
  };
});

const corners = [
  { x: 1, y: 1 },
  { x: 9, y: 1 },
  { x: 9, y: 9 },
  { x: 1, y: 9 },
];

describe('lock-on corners (#1062)', () => {
  afterEach(() => vi.useRealTimers());

  it('reports the corners of the code just read and drops them when none follows', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));
    expect(result.current.lockOn).toBeNull();

    act(() => scanOptions?.onScanSuccess?.('not a transfer frame', { text: 'x', bytes: null, corners, source: 'qr-decode', durationMs: 1 }));
    expect(result.current.lockOn).toEqual(corners);

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.lockOn).toBeNull();
  });

  it('skips updates when all four corners move less than 2 pixels while keeping the 400 ms clear timer alive', () => {
    vi.useFakeTimers();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));

    act(() => scanOptions?.onScanSuccess?.('x', { text: 'x', bytes: null, corners, source: 'qr-decode', durationMs: 1 }));
    const initial = result.current.lockOn;
    expect(initial).toEqual(corners);

    // Sub-2px jitter at 200 ms intervals keeps the brackets alive past 400 ms without replacing state.
    const jittered = corners.map((p) => ({ x: p.x + 1, y: p.y + 1 }));
    now += 250;
    act(() => {
      vi.advanceTimersByTime(250);
      scanOptions?.onScanSuccess?.('x', { text: 'x', bytes: null, corners: jittered, source: 'qr-decode', durationMs: 1 });
    });
    expect(result.current.lockOn).toBe(initial);

    now += 250;
    act(() => {
      vi.advanceTimersByTime(250);
    });
    // 500 ms after first scan, but only 250 ms after jittered scan: still locked on.
    expect(result.current.lockOn).toBe(initial);

    // 400 ms after the last scan: clears.
    now += 200;
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.lockOn).toBeNull();
  });

  it('coalesces rapidly moving lock-on corners to at most ~16.7 Hz', () => {
    vi.useFakeTimers();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));

    act(() => scanOptions?.onScanSuccess?.('x', { text: 'x', bytes: null, corners, source: 'qr-decode', durationMs: 1 }));
    const first = result.current.lockOn;

    // 16 ms later with large movement: skipped due to 60 ms rate limit.
    const movedFast = corners.map((p) => ({ x: p.x + 20, y: p.y + 20 }));
    now += 16;
    act(() => {
      vi.advanceTimersByTime(16);
      scanOptions?.onScanSuccess?.('x', { text: 'x', bytes: null, corners: movedFast, source: 'qr-decode', durationMs: 1 });
    });
    expect(result.current.lockOn).toBe(first);

    // 60 ms after the first update: accepted.
    const movedLater = corners.map((p) => ({ x: p.x + 40, y: p.y + 40 }));
    now += 50;
    act(() => {
      vi.advanceTimersByTime(50);
      scanOptions?.onScanSuccess?.('x', { text: 'x', bytes: null, corners: movedLater, source: 'qr-decode', durationMs: 1 });
    });
    expect(result.current.lockOn).toEqual(movedLater);
  });
});
