/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useOpticalReceiver } from '../client';
import { PrismStream } from '../protocol';
import { crc32, crc32c } from '@/packages/core/checksum';
import { decodeBase45, encodeBase45 } from '../lib/prism/base45';
import { encodeDataFrame } from '../lib/prism/frame';
import { createPrismBundleSession } from '../lib/prism/session';
import { createPrng } from '../lib/fountain/soliton';
import { keyQrText, parseKeyCode } from '../lib/prism/words';
import { TRANSFER_DENSITY_PROFILES, createPrismSession } from '../index';
import { STALL_HINT, STALL_HINT_SECONDS } from '../lib/multicode/layerHint';
import { receiverOptions } from './fixtures';
import { decodeFrame } from '../protocol';

/** The feedback code's text, as the receiver hands it to the QR encoder (#1146). */
const encoded = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock('@/packages/qr-matrix/encoder', () => ({
  loadQrEncoder: async () => ({
    create: (text: string) => {
      encoded.texts.push(text);
      return { version: 2, modules: { size: 25, data: new Uint8Array(25 * 25) } };
    },
  }),
}));

const balanced = TRANSFER_DENSITY_PROFILES.balanced;
const text = (value: string) => new TextEncoder().encode(value);

async function streamFor(content: string, fileName = 'note.txt', mimeType = 'text/plain') {
  const { stream } = await createPrismSession(text(content), {
    fileName,
    mimeType,
    errorCorrectionLevel: balanced.errorCorrectionLevel,
    maxVersion: balanced.maxVersion,
  });
  return stream;
}

describe('useOpticalReceiver', () => {

  beforeEach(() => {
    vi.clearAllMocks();
    global.URL.createObjectURL = vi.fn(() => 'mock-download-url');
    global.URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should initialize with standard defaults', () => {
    const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));

    expect(result.current.manifest).toBeNull();
    expect(result.current.fountainStats).toBeNull();
    expect(result.current.receiverError).toBeNull();
    expect(result.current.isScanning).toBe(false);
  });

  it('ignores every code that is not part of a transfer without waking the worker', async () => {
    const posted: string[] = [];
    globalThis.mockWorkerControl.setInterceptor((message: { type: string }) => posted.push(message.type));
    try {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));
      for (const other of ['https://example.com', 'javascript:alert(1)', 'H|test.txt|6|text/plain|abc', 'F|0|2|Zm9v', 'lowercase text']) {
        await act(async () => {
          result.current.handleFrame(other);
        });
      }
      expect(posted).not.toContain('FOUNTAIN_DROPLET');
      expect(result.current.fountainStats).toBeNull();
      expect(result.current.receiverError).toBeNull();
    } finally {
      globalThis.mockWorkerControl.setInterceptor(null);
    }
  });

  it('shows the file name, size and type from the first manifest frame', async () => {
    const stream = await streamFor('hello prism '.repeat(40), 'hello.txt');
    const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));

    await act(async () => {
      result.current.handleFrame(stream.frameText(0));
    });

    await waitFor(() => expect(result.current.manifest).not.toBeNull());
    expect(result.current.manifest).toMatchObject({ files: [{ name: 'hello.txt', mimeType: 'text/plain', size: 480 }], totalSize: 480 });
    expect(result.current.manifest?.fingerprint).toBe(stream.fingerprint);
    expect(result.current.receiverSuccess).toBe(false);
  });

  it('should compile, verify SHA-256, and reassemble files via background worker', async () => {
    const addToast = vi.fn();
    const options = receiverOptions({ addToast });
    const stream = await streamFor('Prism frames carry bytes. '.repeat(30));
    const { result } = renderHook(() => useOpticalReceiver(options));

    for (let i = 5; i < stream.k * 4 + 40 && !result.current.receiverSuccess; i++) {
      await act(async () => {
        result.current.handleFrame(stream.frameText(i));
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    }
    await waitFor(() => expect(result.current.receiverSuccess).toBe(true));

    expect(options.saveFile).toHaveBeenCalledWith(expect.any(Uint8Array), 'note.txt', 'text/plain');
    expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
  });

  it('should abort download and emit toast error when the file SHA-256 does not match the manifest', async () => {
    const addToast = vi.fn();
    const options = receiverOptions({ addToast });
    const message = text('forged content');
    const stream = new PrismStream(message, {
      version: 1,
      files: [{ name: 'f.txt', size: message.length, mimeType: 'text/plain', sha256: '00'.repeat(32) }],
      compression: 'none',
      transferLength: message.length,
      symbolSize: 16,
      transferCrc32: crc32(message),
      salt: new Uint8Array(0),
      encryption: 0,
      layout: 0,
      unpackedLength: 0,
      unpackedSha256: new Uint8Array(0),
      entryCount: 0,
    });
    const { result } = renderHook(() => useOpticalReceiver(options));

    for (let i = 0; i < stream.k * 3 + 40 && !result.current.receiverError; i++) {
      await act(async () => {
        result.current.handleFrame(stream.frameText(i));
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    }
    await waitFor(() => expect(result.current.receiverError).toContain('Integrity validation failed'));

    expect(result.current.receiverSuccess).toBe(false);
    expect(options.saveFile).not.toHaveBeenCalled();
  });

  it('keeps accepting frames after an error and clears it once decoding progresses', async () => {
    const stream = await streamFor('recover '.repeat(20));
    const posted: string[] = [];
    let first = true;
    globalThis.mockWorkerControl.setInterceptor((message: { type: string }, worker: { dispatchMessage: (m: unknown) => void }) => {
      posted.push(message.type);
      if (message.type !== 'FOUNTAIN_DROPLET') return;
      worker.dispatchMessage(
        first
          ? { type: 'ERROR', error: 'Something went wrong' }
          : { type: 'PROGRESS', progress: 10, current: 1, total: 10, rank: 1, dropletsReceived: 1 }
      );
      first = false;
    });
    try {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));

      await act(async () => {
        result.current.handleFrame(stream.frameText(1));
      });
      await waitFor(() => expect(result.current.receiverError).toBe('Something went wrong'));

      await act(async () => {
        result.current.handleFrame(stream.frameText(2));
      });
      await waitFor(() => expect(result.current.receiverError).toBeNull());
      expect(posted.filter(type => type === 'FOUNTAIN_DROPLET')).toHaveLength(2);
    } finally {
      globalThis.mockWorkerControl.setInterceptor(null);
    }
  });

  it('tells the person when a stream uses a newer format version', async () => {
    const bytes = decodeBase45(encodeDataFrame({ sessionId: Uint8Array.from([1, 2, 3, 4, 5, 6]), firstSymbol: 1, symbols: [Uint8Array.from([9])] })) ?? new Uint8Array();
    bytes[0] = (bytes[0] & 0xf0) | 9;
    new DataView(bytes.buffer).setUint32(bytes.length - 4, crc32c(bytes.subarray(0, bytes.length - 4)));
    const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));

    await act(async () => {
      result.current.handleFrame(encodeBase45(bytes));
    });

    await waitFor(() => expect(result.current.receiverError).toMatch(/newer version/));
  });

  it('batches multiple droplets decoded in the same frame into one FOUNTAIN_DROPLETS message', async () => {
    const stream = await streamFor('batched droplets '.repeat(25));
    const messages: Array<{ type: string; droplets?: string[]; droplet?: string }> = [];
    globalThis.mockWorkerControl.setInterceptor((message: { type: string; droplets?: string[]; droplet?: string }) => {
      messages.push(message);
    });
    try {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));
      const frameTexts = [stream.frameText(0), stream.frameText(1), stream.frameText(2), stream.frameText(3)];

      await act(async () => {
        for (const textFrame of frameTexts) {
          result.current.handleFrame(textFrame);
        }
      });

      await waitFor(() => expect(messages.filter((m) => m.type === 'FOUNTAIN_DROPLETS')).toHaveLength(1));
      const batchMessages = messages.filter((m) => m.type === 'FOUNTAIN_DROPLETS');
      expect(batchMessages[0].droplets).toEqual(frameTexts);
      expect(messages.filter((m) => m.type === 'FOUNTAIN_DROPLET')).toHaveLength(0);
    } finally {
      globalThis.mockWorkerControl.setInterceptor(null);
    }
  });

  describe('Dual-Mode Receiver & Object URL Management', () => {
    it('should initialize in camera mode by default and allow mode toggling', () => {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));

      expect(result.current.receiverMode).toBe('camera');
      expect(result.current.videoFile).toBeNull();
      expect(result.current.videoObjectUrl).toBeNull();

      act(() => {
        result.current.setReceiverMode('file');
      });

      expect(result.current.receiverMode).toBe('file');

      act(() => {
        result.current.setReceiverMode('camera');
      });

      expect(result.current.receiverMode).toBe('camera');
    });

    it('should load a valid video file, generate Object URL, and set scanning to true', () => {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions({ initialMode: 'file' })));
      const file = new File(['dummy video content'], 'test.mp4', { type: 'video/mp4' });

      act(() => {
        const success = result.current.handleFileUpload(file);
        expect(success).toBe(true);
      });

      expect(result.current.videoFile).toBe(file);
      expect(result.current.videoObjectUrl).toBe('mock-download-url');
      expect(result.current.fileValidationError).toBeNull();
      expect(result.current.isScanning).toBe(true);
      expect(global.URL.createObjectURL).toHaveBeenCalledWith(file);
    });

    it('rejects a video over the upload limit (#1154)', () => {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions({ initialMode: 'file' })));
      const file = new File(['x'], 'huge.mp4', { type: 'video/mp4' });
      Object.defineProperty(file, 'size', { value: 501 * 1024 * 1024 });

      act(() => {
        expect(result.current.handleFileUpload(file)).toBe(false);
      });

      expect(result.current.fileValidationError).toBe('This video is too large to scan. The limit is 500 MB.');
      expect(global.URL.createObjectURL).not.toHaveBeenCalled();
    });

    it('should reject invalid file types, set fileValidationError, and block Object URL creation', () => {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions({ initialMode: 'file' })));
      const file = new File(['plain text'], 'document.txt', { type: 'text/plain' });

      act(() => {
        const success = result.current.handleFileUpload(file);
        expect(success).toBe(false);
      });

      expect(result.current.videoFile).toBeNull();
      expect(result.current.videoObjectUrl).toBeNull();
      expect(result.current.fileValidationError).toBe('Invalid file type. Please upload a supported video file (e.g. MP4, WebM).');
      expect(result.current.isScanning).toBe(false);
      expect(global.URL.createObjectURL).not.toHaveBeenCalled();
    });

    it('should revoke Object URL when replacing an uploaded video file', () => {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions({ initialMode: 'file' })));
      const file1 = new File(['vid1'], 'video1.mp4', { type: 'video/mp4' });
      const file2 = new File(['vid2'], 'video2.webm', { type: 'video/webm' });

      act(() => {
        result.current.handleFileUpload(file1);
      });

      expect(result.current.videoObjectUrl).toBe('mock-download-url');

      act(() => {
        result.current.handleFileUpload(file2);
      });

      expect(global.URL.revokeObjectURL).toHaveBeenCalledWith('mock-download-url');
      expect(result.current.videoFile).toBe(file2);
    });

    it('should revoke Object URL when toggling mode from file to camera', () => {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions({ initialMode: 'file' })));
      const file = new File(['vid'], 'video.mp4', { type: 'video/mp4' });

      act(() => {
        result.current.handleFileUpload(file);
      });

      expect(result.current.videoObjectUrl).toBe('mock-download-url');

      act(() => {
        result.current.setReceiverMode('camera');
      });

      expect(global.URL.revokeObjectURL).toHaveBeenCalledWith('mock-download-url');
      expect(result.current.videoFile).toBeNull();
      expect(result.current.videoObjectUrl).toBeNull();
    });

    it('should revoke Object URL when hook unmounts', () => {
      const { result, unmount } = renderHook(() => useOpticalReceiver(receiverOptions({ initialMode: 'file' })));
      const file = new File(['vid'], 'video.mp4', { type: 'video/mp4' });

      act(() => {
        result.current.handleFileUpload(file);
      });

      unmount();

      expect(global.URL.revokeObjectURL).toHaveBeenCalledWith('mock-download-url');
    });

    it('should revoke Object URL when handleClear is called', () => {
      const { result } = renderHook(() => useOpticalReceiver(receiverOptions({ initialMode: 'file' })));
      const file = new File(['vid'], 'video.mp4', { type: 'video/mp4' });

      act(() => {
        result.current.handleFileUpload(file);
      });

      act(() => {
        result.current.handleClear();
      });

      expect(global.URL.revokeObjectURL).toHaveBeenCalledWith('mock-download-url');
      expect(result.current.videoFile).toBeNull();
      expect(result.current.videoObjectUrl).toBeNull();
      expect(result.current.fileValidationError).toBeNull();
    });
  });

  describe('camera session', () => {
    let originalMediaDevices: MediaDevices | undefined;
    let track: { stop: ReturnType<typeof vi.fn> };
    let getUserMedia: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      originalMediaDevices = navigator.mediaDevices;
      track = { stop: vi.fn() };
      getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }));
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true, writable: true });
    });

    afterEach(() => {
      Object.defineProperty(navigator, 'mediaDevices', { value: originalMediaDevices, configurable: true, writable: true });
    });

    /** Renders the receiver with a video element to show the camera in. */
    function renderReceiver(addToast = vi.fn()) {
      const rendered = renderHook(() => useOpticalReceiver(receiverOptions({ addToast })));
      const video = document.createElement('video');
      video.play = vi.fn(async () => {});
      rendered.result.current.videoRef.current = video;
      return { ...rendered, video, addToast };
    }

    it('opens the camera when a camera session starts and releases it when it stops', async () => {
      const { result, video, addToast } = renderReceiver();

      await act(async () => {
        await result.current.startCameraSession();
      });
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(result.current.isScanning).toBe(true);
      expect(video.srcObject).not.toBeNull();
      expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Camera scanner activated.' }));

      act(() => {
        result.current.stopCameraSession();
      });
      expect(track.stop).toHaveBeenCalled();
      expect(video.srcObject).toBeNull();
      expect(result.current.isScanning).toBe(false);
    });

    it('does not start scanning when the camera is refused, and reports why', async () => {
      getUserMedia.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));
      const { result, addToast } = renderReceiver();

      await act(async () => {
        await result.current.startCameraSession();
      });
      expect(result.current.isScanning).toBe(false);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(result.current.cameraError?.name).toBe('NotAllowedError');
      expect(addToast).not.toHaveBeenCalledWith(expect.objectContaining({ message: 'Camera scanner activated.' }));
    });

    it('reads several codes per frame with its own workers at 60 frames a second when chosen (#1142)', async () => {
      const { result } = renderReceiver();
      const spawned = globalThis.mockWorkerControl.getInstances().length;
      act(() => result.current.setMultiCode(true));
      await act(async () => {
        await result.current.startCameraSession();
      });
      expect(getUserMedia.mock.calls[0][0].video).toMatchObject({ frameRate: { ideal: 60 } });
      // The decoder pool's workers (two at least) start with the camera, besides the reassembly worker.
      expect(globalThis.mockWorkerControl.getInstances().length - spawned).toBeGreaterThanOrEqual(3);

      // Switching back while the camera streams re-opens it at the usual rate.
      await act(async () => {
        result.current.setMultiCode(false);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(getUserMedia).toHaveBeenCalledTimes(2);
      expect(getUserMedia.mock.calls[1][0].video).toMatchObject({ frameRate: { ideal: 30, max: 30 } });
    });

    it('suggests a lower speed when a multi-code transfer makes no progress for five seconds (#1143)', async () => {
      const { result } = renderReceiver();
      act(() => result.current.setMultiCode(true));
      await act(async () => {
        await result.current.startCameraSession();
      });
      const stream = await streamFor('stalled transfer '.repeat(40));
      let now = 1000;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      await act(async () => {
        result.current.handleFrame(stream.frameText(0));
      });
      await waitFor(() => expect(result.current.manifest).not.toBeNull());
      expect(result.current.layerHint).toBeNull();

      now += STALL_HINT_SECONDS * 1000;
      await waitFor(() => expect(result.current.layerHint).toBe(STALL_HINT), { timeout: 2500 });

      act(() => result.current.handleClear());
      expect(result.current.layerHint).toBeNull();
    });

    it('shows a feedback code for the sender only while the person lets it steer (#1146)', async () => {
      const { result } = renderReceiver();
      act(() => result.current.setMultiCode(true));
      await act(async () => {
        await result.current.startCameraSession();
      });
      const stream = await streamFor('feedback for the sender '.repeat(40));
      await act(async () => {
        result.current.handleFrame(stream.frameText(0));
      });
      await waitFor(() => expect(result.current.manifest).not.toBeNull());
      expect(result.current.feedbackActive).toBe(false);

      encoded.texts = [];
      act(() => result.current.setSteerSender(true));
      expect(result.current.feedbackActive).toBe(true);
      result.current.feedbackCanvasRef.current = document.createElement('canvas');
      await waitFor(() => expect(encoded.texts.length).toBeGreaterThan(0));
      const decoded = decodeFrame(encoded.texts[encoded.texts.length - 1]);
      expect(decoded.ok && decoded.frame).toMatchObject({ type: 'feedback', sessionId: result.current.manifest?.sessionId, densestLayer: 'none', done: false });

      act(() => result.current.setSteerSender(false));
      expect(result.current.feedbackActive).toBe(false);
    });

    it('releases the camera on unmount', async () => {
      const { result, unmount } = renderReceiver();
      await act(async () => {
        await result.current.startCameraSession();
      });
      unmount();
      expect(track.stop).toHaveBeenCalled();
    });
  });
});

describe('useOpticalReceiver: private transfers, several files and stream switching', () => {
  beforeEach(() => {
    global.URL.createObjectURL = vi.fn(() => 'mock-download-url');
    global.URL.revokeObjectURL = vi.fn();
  });

  async function feedAll(result: { current: ReturnType<typeof useOpticalReceiver> }, stream: { frameText(i: number): string; k: number }, count = 0) {
    for (let i = count; i < stream.k * 4 + 40 && !result.current.receiverSuccess; i++) {
      await act(async () => {
        result.current.handleFrame(stream.frameText(i));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  it('asks for the key code of a private transfer, takes the typed code, and opens the file', async () => {
    const { stream, keyCode } = await createPrismSession(text('private words '.repeat(30)), {
      fileName: 'plan.txt',
      mimeType: 'text/plain',
      errorCorrectionLevel: balanced.errorCorrectionLevel,
      maxVersion: balanced.maxVersion,
      private: true,
    });
    const options = receiverOptions({ autoDownload: true });
    const { result } = renderHook(() => useOpticalReceiver(options));
    await feedAll(result, stream);
    await waitFor(() => expect(result.current.needsKey).toBe(true));
    expect(result.current.manifest).toMatchObject({ encrypted: true, files: [] });
    expect(result.current.receiverSuccess).toBe(false);

    await act(async () => {
      result.current.submitKeyCode('not a key');
    });
    await waitFor(() => expect(result.current.keyAccepted).toBe(false));

    await act(async () => {
      result.current.submitKeyCode(keyCode ?? '');
    });
    await waitFor(() => expect(result.current.receiverSuccess).toBe(true));
    expect(result.current.needsKey).toBe(false);
    expect(options.saveFile).toHaveBeenCalledWith(expect.any(Uint8Array), 'plan.txt', 'text/plain');
  });

  it('lets a key QR in front of the camera unlock the transfer', async () => {
    const { stream, keyCode } = await createPrismSession(text('key qr '.repeat(30)), {
      fileName: 'qr.txt',
      mimeType: 'text/plain',
      errorCorrectionLevel: balanced.errorCorrectionLevel,
      maxVersion: balanced.maxVersion,
      private: true,
    });
    const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));
    await feedAll(result, stream);
    await waitFor(() => expect(result.current.needsKey).toBe(true));
    await act(async () => {
      result.current.handleFrame(keyQrText(parseKeyCode(keyCode ?? '') ?? new Uint8Array()));
    });
    await waitFor(() => expect(result.current.receiverSuccess).toBe(true));
  });

  it('hands over several files together and saves none of them on its own', async () => {
    const { stream } = await createPrismBundleSession(
      [
        { path: 'a/one.txt', mimeType: 'text/plain', data: text('one '.repeat(50)) },
        { path: 'two.bin', mimeType: 'application/octet-stream', data: new Uint8Array([1, 2, 3, 4, 5]) },
      ],
      { fileName: '', mimeType: '', errorCorrectionLevel: balanced.errorCorrectionLevel, maxVersion: balanced.maxVersion }
    );
    const options = receiverOptions({ autoDownload: true });
    const { result } = renderHook(() => useOpticalReceiver(options));
    await feedAll(result, stream);
    await waitFor(() => expect(result.current.bundle).not.toBeNull());
    expect(result.current.bundle?.map((file) => file.name)).toEqual(['a/one.txt', 'two.bin']);
    expect(result.current.bundle?.[1].data).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
    expect(result.current.receiverSuccess).toBe(true);
    expect(options.saveFile).not.toHaveBeenCalled();
  });

  it('offers to switch to another stream and only switches when the person agrees', async () => {
    const make = async (name: string, seed: number) =>
      (
        await createPrismSession(Uint8Array.from({ length: 2500 }, ((prng) => () => Math.floor(prng() * 256))(createPrng(seed))), {
          fileName: name,
          mimeType: 'application/octet-stream',
          errorCorrectionLevel: balanced.errorCorrectionLevel,
          maxVersion: balanced.maxVersion,
        })
      ).stream;
    const a = await make('a.bin', 3);
    const b = await make('b.bin', 5);
    const { result } = renderHook(() => useOpticalReceiver(receiverOptions()));
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        result.current.handleFrame(a.frameText(i));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    for (let i = 0; i < 24; i++) {
      await act(async () => {
        result.current.handleFrame(b.frameText(i));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    await waitFor(() => expect(result.current.switchOffer).not.toBeNull());
    expect(result.current.switchOffer?.files[0].name).toBe('b.bin');
    expect(result.current.manifest?.files[0].name).toBe('a.bin');

    await act(async () => {
      result.current.answerSwitch(false);
    });
    expect(result.current.switchOffer).toBeNull();
    expect(result.current.manifest?.files[0].name).toBe('a.bin');
  });
});
