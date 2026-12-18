// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useOpticalSender } from '../client';
import { senderOptions } from './fixtures';

describe('wallet-compatible sending (#1149)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    globalThis.mockWorkerControl.reset();
  });

  /** Runs the sender's animation frames with the clock a whole frame ahead each time. */
  function driveFrames(count: number): () => Promise<void> {
    const callbacks: Array<(time: number) => void> = [];
    let now = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => callbacks.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    return async () => {
      for (let i = 0; i < count; i++) {
        const callback = callbacks.shift();
        if (!callback) return;
        now += 1000;
        await act(async () => callback(now));
      }
    };
  }

  it('routes wallet-compatible playback through worker-slice with wallet: true, handshake gate, and runAnimationLoop', async () => {
    const file = Uint8Array.from({ length: 700 }, (_, i) => (i * 37 + 11) & 0xff);
    const posted: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    globalThis.mockWorkerControl.setInterceptor((message: { type: string; payload?: Record<string, unknown> }, worker: { dispatchMessage: (m: unknown) => void }) => {
      posted.push(message);
      if (message.type === 'START') {
        worker.dispatchMessage({ type: 'PROGRESS', index: 0, total: 5 });
        for (let index = 0; index < 12; index++) {
          worker.dispatchMessage({ type: 'FRAME', index, total: 5, size: 53, data: new Uint8Array(53 * 53) });
        }
      }
    });

    const run = driveFrames(10);
    const options = senderOptions();
    const { result } = renderHook(() => useOpticalSender(options));
    act(() => {
      result.current.setSelectedFile(new File([file], 'seed.bin', { type: 'application/octet-stream' }));
      result.current.setWalletCompat(true);
    });
    result.current.canvasRef.current = document.createElement('canvas');

    act(() => result.current.startTransfer());
    await waitFor(() => expect(result.current.isTransferring).toBe(true));
    expect(options.verifyFrame).toHaveBeenCalledTimes(1);
    expect(result.current.fountainInfo).toBeNull();

    const start = posted.find((m) => m.type === 'START');
    expect(start?.payload).toMatchObject({ wallet: true, density: 'balanced', private: false });

    await run();

    expect(options.renderFrame).toHaveBeenCalledTimes(10);
    expect(result.current.totalFrames).toBe(5);
    expect(result.current.currentPass).toBeGreaterThan(1);
    await waitFor(() => expect(posted.filter((m) => m.type === 'ACK').length).toBeGreaterThanOrEqual(10));
  });

  it('sends one file at a time', async () => {
    const { result } = renderHook(() => useOpticalSender(senderOptions()));
    act(() => {
      result.current.setSelectedFiles([new File(['a'], 'a.txt'), new File(['b'], 'b.txt')]);
      result.current.setWalletCompat(true);
    });
    act(() => result.current.startTransfer());
    expect(result.current.handshakeError).toMatch(/one file at a time/);
    expect(result.current.handshakeErrorKind).toBe('start');
    expect(result.current.isTransferring).toBe(false);
    expect(result.current.isVerifyingHandshake).toBe(false);
  });

  it('clears wallet-compatible mode when selecting multiple files so transfer starts normally', async () => {
    const starts: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    globalThis.mockWorkerControl.setInterceptor((message: { type: string; payload?: Record<string, unknown> }) => {
      if (message.type === 'START') starts.push(message);
    });
    const { result } = renderHook(() => useOpticalSender(senderOptions()));
    act(() => {
      result.current.setSelectedFile(new File(['a'], 'a.txt'));
      result.current.setWalletCompat(true);
    });
    expect(result.current.walletCompat).toBe(true);

    act(() => {
      result.current.setSelectedFiles([new File(['a'], 'a.txt'), new File(['b'], 'b.txt')]);
    });
    expect(result.current.walletCompat).toBe(false);

    act(() => result.current.startTransfer());
    await waitFor(() => expect(starts).toHaveLength(1));
    expect(result.current.handshakeError).toBeNull();
    expect(starts[0]?.payload?.wallet).toBeUndefined();
    expect(starts[0]?.payload?.files).toHaveLength(2);
  });

  it('never sends a private transfer as BC-UR', async () => {
    const starts: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    globalThis.mockWorkerControl.setInterceptor((message: { type: string; payload?: Record<string, unknown> }) => {
      if (message.type === 'START') starts.push(message);
    });
    const { result } = renderHook(() => useOpticalSender(senderOptions()));
    act(() => {
      result.current.setSelectedFile(new File(['secret'], 'secret.txt', { type: 'text/plain' }));
      result.current.setIsPrivate(true);
      result.current.setWalletCompat(true);
    });
    act(() => result.current.startTransfer());
    await waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]?.payload?.wallet).toBeUndefined();
    expect(starts[0]?.payload?.private).toBe(true);
  });

  it('surfaces worker MAX_BCUR_FRAGMENTS error without painting (#1302)', async () => {
    globalThis.mockWorkerControl.setInterceptor((message: { type: string }, worker: { dispatchMessage: (m: unknown) => void }) => {
      if (message.type === 'START') {
        worker.dispatchMessage({
          type: 'ERROR',
          message: 'This file is too large for wallet-compatible mode at this density. Choose a faster density, or turn wallet-compatible mode off.',
        });
      }
    });
    const options = senderOptions();
    const { result } = renderHook(() => useOpticalSender(options));
    act(() => {
      result.current.setSelectedFile(new File([new Uint8Array(1024)], 'big.bin', { type: 'application/octet-stream' }));
      result.current.setDensity('reliable');
      result.current.setWalletCompat(true);
    });
    act(() => result.current.startTransfer());
    await waitFor(() => expect(result.current.handshakeError).toMatch(/too large for wallet-compatible mode/));
    expect(result.current.handshakeErrorKind).toBe('start');
    expect(result.current.isTransferring).toBe(false);
    expect(options.renderFrame).not.toHaveBeenCalled();
  });

  it('refuses to start when the first frame would not scan', async () => {
    globalThis.mockWorkerControl.setInterceptor((message: { type: string }, worker: { dispatchMessage: (m: unknown) => void }) => {
      if (message.type === 'START') {
        worker.dispatchMessage({ type: 'PROGRESS', index: 0, total: 3 });
        worker.dispatchMessage({ type: 'FRAME', index: 0, total: 3, size: 53, data: new Uint8Array(53 * 53) });
      }
    });
    const { result } = renderHook(() => useOpticalSender(senderOptions({ verifyFrame: vi.fn(async () => false) })));
    act(() => {
      result.current.setSelectedFile(new File(['x'.repeat(300)], 'x.txt'));
      result.current.setWalletCompat(true);
    });
    act(() => result.current.startTransfer());
    await waitFor(() => expect(result.current.handshakeError).toMatch(/Transfer QR frame/));
    expect(result.current.handshakeErrorKind).toBe('paused');
    expect(result.current.isTransferring).toBe(false);
  });
});
