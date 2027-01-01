// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QRScanner, clearScanHistory, formatScanHistoryCsv, escapeCsvField } from './QRScanner';
import { Modal } from './ui/Modal';
import { describeScan } from './scanner/describeScan';
import * as downloadManager from '@/utils/downloadManager';
import { useQrScanner, type UseQrScannerOptions } from '@/packages/optical-scanner/client';
import { playChime } from '@/utils/feedback';
import { fakeQrRead } from '../../tests/utils/fakeQrRead';
import { axe } from '../../tests/utils/axe';

vi.mock('@/utils/feedback', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/feedback')>();
  return {
    ...actual,
    playChime: vi.fn(),
  };
});

// The real hook and Camera Session run against a fake camera; the spy only records the options
// so a test can deliver a decoded code.
vi.mock('@/packages/optical-scanner/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/packages/optical-scanner/client')>();
  return { ...actual, useQrScanner: vi.fn(actual.useQrScanner) };
});

const qrRead = vi.hoisted(() => vi.fn());
vi.mock('@/packages/qr-decode', () => ({ loadQrReader: () => Promise.resolve({ read: qrRead }) }));

/** A camera track that records whether it was stopped. */
interface FakeTrack {
  readyState: 'live' | 'ended';
  stop: () => void;
}

describe('QRScanner Component', () => {
  const mockOnScanSuccess = vi.fn();
  let originalImage: typeof Image;
  let originalMediaDevices: MediaDevices | undefined;
  let tracks: FakeTrack[];
  let getUserMedia: ReturnType<typeof vi.fn<(constraints?: MediaStreamConstraints) => Promise<MediaStream>>>;

  /** Each successful request opens one new live track. */
  const openTrack = async (): Promise<MediaStream> => {
    const track: FakeTrack = {
      readyState: 'live',
      stop: () => {
        track.readyState = 'ended';
      },
    };
    tracks.push(track);
    const stream: Pick<MediaStream, 'getTracks'> = { getTracks: () => [track as unknown as MediaStreamTrack] };
    return stream as MediaStream;
  };
  const liveTracks = () => tracks.filter((track) => track.readyState === 'live').length;
  const deny = (name: string) => getUserMedia.mockRejectedValue(new DOMException('Camera refused', name));

  /** Delivers a decoded code the way the scanner engine does. */
  const decode = async (data: string) => {
    const options: UseQrScannerOptions | undefined = vi.mocked(useQrScanner).mock.lastCall?.[0];
    await act(async () => {
      options?.onScanSuccess?.(data, { text: data, bytes: null, corners: null, source: 'qr-decode', durationMs: 0 });
    });
  };

  /** Lets pending camera requests settle. */
  const settle = () => act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  beforeEach(() => {
    clearScanHistory();
    vi.spyOn(downloadManager, 'triggerFileDownload').mockImplementation(() => {});
    if (globalThis.mockWorkerControl) {
      globalThis.mockWorkerControl.reset();
    }
    originalImage = global.Image;
    global.Image = class {
      onload: any = null;
      onerror: any = null;
      _src: string = '';
      width = 100;
      height = 100;
      set src(val: string) {
        this._src = val;
        setTimeout(() => {
          if (this.onload) this.onload();
        }, 10);
      }
      get src() {
        return this._src;
      }
    } as any;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue({
        data: new Uint8ClampedArray(4),
        width: 100,
        height: 100,
      }),
    } as any);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});

    tracks = [];
    getUserMedia = vi.fn(openTrack);
    originalMediaDevices = navigator.mediaDevices;
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true, writable: true });
  });

  afterEach(() => {
    if (globalThis.mockWorkerControl) {
      globalThis.mockWorkerControl.reset();
    }
    global.Image = originalImage;
    Object.defineProperty(navigator, 'mediaDevices', { value: originalMediaDevices, configurable: true, writable: true });
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('renders webcam view by default and opens the rear camera', async () => {
    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    expect(screen.getByRole('radio', { name: 'Camera' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Image' })).toHaveAttribute('aria-checked', 'false');
    await settle();
    expect(getUserMedia).toHaveBeenCalledWith({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30, max: 30 },
      },
      audio: false,
    });
    expect(liveTracks()).toBe(1);
  });

  it('exposes the selected input mode with aria-checked when switching to file upload', async () => {
    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
    expect(screen.getByRole('radio', { name: 'Image' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Camera' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('radiogroup', { name: 'Scanner input' })).toBeInTheDocument();
    // The file input is not nested inside the dropzone button.
    const input = screen.getByLabelText('Upload QR code image file');
    expect(input.closest('button')).toBeNull();
  });

  it('keeps the video mounted while camera permission is pending, then shows the stream', async () => {
    let grant: () => void = () => {};
    getUserMedia.mockImplementationOnce(
      () => new Promise<MediaStream>((resolve) => {
        grant = () => resolve(openTrack());
      })
    );

    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
    const video = screen.getByLabelText('Webcam feed') as HTMLVideoElement;
    expect(await screen.findByText('Starting the camera…')).toBeInTheDocument();

    await act(async () => {
      grant();
    });
    await settle();

    expect(screen.getByLabelText('Webcam feed')).toBe(video);
    expect(screen.queryByText('Starting the camera…')).not.toBeInTheDocument();
    expect(video.srcObject).not.toBeNull();
    expect(liveTracks()).toBe(1);
  });

  describe('one owner for the camera (#1097)', () => {
    it('opens exactly one camera under StrictMode and none after unmount', async () => {
      const { unmount } = render(
        <React.StrictMode>
          <QRScanner onScanSuccess={mockOnScanSuccess} />
        </React.StrictMode>
      );
      await settle();
      expect(liveTracks()).toBe(1);
      expect((screen.getByLabelText('Webcam feed') as HTMLVideoElement).srcObject).not.toBeNull();

      unmount();
      await settle();
      expect(liveTracks()).toBe(0);
    });

    it('leaves no camera running after 20 quick mount and unmount cycles', async () => {
      for (let i = 0; i < 20; i++) {
        const { unmount } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
        // Every other cycle unmounts before the browser answers the camera request.
        if (i % 2 === 0) await settle();
        unmount();
      }
      await settle();
      expect(tracks.length).toBeGreaterThanOrEqual(10);
      expect(liveTracks()).toBe(0);
    });

    it('does not ask for the camera again on a re-render', async () => {
      const { rerender } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      rerender(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(liveTracks()).toBe(1);
    });

    it('releases the camera when a result shows and reopens it from Scan another', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      expect(liveTracks()).toBe(1);

      await decode('https://example.com/qr1');
      expect(mockOnScanSuccess).toHaveBeenCalledWith('https://example.com/qr1');
      expect(liveTracks()).toBe(0);
      expect(screen.getByRole('heading', { name: 'QR code found' })).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Scan another' }));
      });
      await settle();
      expect(liveTracks()).toBe(1);
      expect((screen.getByLabelText('Webcam feed') as HTMLVideoElement).srcObject).not.toBeNull();
    });

    it('releases the camera when switching to file upload', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      expect(liveTracks()).toBe(1);

      await act(async () => {
        fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      });
      expect(liveTracks()).toBe(0);
    });
  });

  it('leads with the image fallback when camera permission is denied, and retries', async () => {
    deny('NotAllowedError');
    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    expect(await screen.findByText('Camera Access Denied')).toBeInTheDocument();
    // Troubleshooting card should have specific instructions
    expect(screen.getByText(/Open iOS Settings|Open Android Settings|Open macOS System Settings|Open Windows Settings|Click the padlock/)).toBeInTheDocument();

    // The image fallback leads (#1055): it is the first action, before the permission help.
    const switchBtn = screen.getByRole('button', { name: 'Scan from an image instead' });
    const retry = screen.getByRole('button', { name: /retry permission/i });
    expect(switchBtn.compareDocumentPosition(retry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await axe(switchBtn.closest('div.absolute') as HTMLElement)).toHaveNoViolations();

    // Granting on retry replaces the card with the camera.
    getUserMedia.mockImplementation(openTrack);
    await act(async () => {
      fireEvent.click(retry);
    });
    await settle();
    expect(screen.queryByText('Camera Access Denied')).not.toBeInTheDocument();
    expect(liveTracks()).toBe(1);
  });

  it('switches to file upload from the denied card', async () => {
    deny('NotAllowedError');
    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Scan from an image instead' }));
    expect(screen.getByRole('heading', { name: 'Scan from an image' })).toBeInTheDocument();
  });

  describe('camera permission state (Permissions API)', () => {
    type Listener = () => void;
    type FakeStatus = { state: PermissionState } & Pick<PermissionStatus, 'addEventListener' | 'removeEventListener'>;
    const originalPermissions = Object.getOwnPropertyDescriptor(navigator, 'permissions');
    const originalLocation = Object.getOwnPropertyDescriptor(window, 'location');

    /** A PermissionStatus whose state the test can change, firing its 'change' event. */
    const fakeStatus = (state: PermissionState) => {
      const listeners = new Set<Listener>();
      const status: FakeStatus = {
        state,
        addEventListener: vi.fn((_type: string, listener: Listener) => listeners.add(listener)),
        removeEventListener: vi.fn((_type: string, listener: Listener) => listeners.delete(listener)),
      };
      const change = (next: PermissionState) => {
        status.state = next;
        listeners.forEach((listener) => listener());
      };
      return { status, change, listeners };
    };

    const setPermissions = (value: Partial<Permissions> | undefined) => {
      Object.defineProperty(navigator, 'permissions', { value, configurable: true, writable: true });
    };

    /** Stops the page reload from running in jsdom, and counts the calls. */
    const stubReload = () => {
      const reload = vi.fn();
      Object.defineProperty(window, 'location', { value: { ...window.location, reload }, configurable: true, writable: true });
      return reload;
    };

    afterEach(() => {
      if (originalPermissions) Object.defineProperty(navigator, 'permissions', originalPermissions);
      else Reflect.deleteProperty(navigator, 'permissions');
      if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
    });

    it('says the camera is blocked for this site and offers a reload when the browser denies it', async () => {
      const { status } = fakeStatus('denied');
      setPermissions({ query: vi.fn().mockResolvedValue(status) });
      deny('NotAllowedError');
      const reload = stubReload();
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

      expect(await screen.findByText('Camera blocked for this site')).toBeInTheDocument();
      expect(screen.queryByText('Camera Access Denied')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(/Camera blocked for this site.*padlock or site settings icon/);
      expect(screen.queryByRole('button', { name: /retry permission/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Start camera' })).not.toBeInTheDocument();
      // The image fallback still comes first.
      const switchBtn = screen.getByRole('button', { name: 'Scan from an image instead' });
      const reloadBtn = screen.getByRole('button', { name: 'Reload page' });
      expect(switchBtn.compareDocumentPosition(reloadBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      fireEvent.click(reloadBtn);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(await axe(switchBtn.closest('div.absolute') as HTMLElement)).toHaveNoViolations();
    });

    it('keeps Retry Permission when the browser will still prompt', async () => {
      setPermissions({ query: vi.fn().mockResolvedValue(fakeStatus('prompt').status) });
      deny('NotAllowedError');
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

      expect(await screen.findByText('Camera Access Denied')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry permission/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument();
    });

    it('keeps Retry Permission when the Permissions API is missing', async () => {
      setPermissions(undefined);
      deny('NotAllowedError');
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

      expect(await screen.findByText('Camera Access Denied')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry permission/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument();
    });

    it('keeps Retry Permission when query throws for the camera name (Firefox, Safari)', async () => {
      setPermissions({
        query: vi.fn(() => {
          throw new TypeError("'camera' is not a valid value for enumeration PermissionName");
        }),
      });
      deny('NotAllowedError');
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

      expect(await screen.findByText('Camera Access Denied')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry permission/i })).toBeInTheDocument();
    });

    it('keeps Retry Permission when the query is rejected', async () => {
      setPermissions({ query: vi.fn().mockRejectedValue(new TypeError('unsupported')) });
      deny('NotAllowedError');
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

      expect(await screen.findByText('Camera Access Denied')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry permission/i })).toBeInTheDocument();
    });

    it('offers Start camera once the camera is allowed in the browser settings', async () => {
      const { status, change } = fakeStatus('denied');
      setPermissions({ query: vi.fn().mockResolvedValue(status) });
      deny('NotAllowedError');
      stubReload();
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      expect(await screen.findByText('Camera blocked for this site')).toBeInTheDocument();

      getUserMedia.mockImplementation(openTrack);
      await act(async () => {
        change('granted');
      });
      expect(screen.queryByRole('button', { name: 'Reload page' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Start camera' }));
      await settle();
      expect(liveTracks()).toBe(1);
      expect(screen.queryByRole('button', { name: 'Start camera' })).not.toBeInTheDocument();
    });

    it('removes its permission listener on unmount', async () => {
      const { status, listeners } = fakeStatus('prompt');
      setPermissions({ query: vi.fn().mockResolvedValue(status) });
      const { unmount } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      expect(listeners.size).toBe(1);

      unmount();
      expect(status.removeEventListener).toHaveBeenCalledTimes(1);
      expect(listeners.size).toBe(0);
    });
  });

  it('explains a missing camera without offering a permission retry', async () => {
    deny('NotFoundError');
    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    expect(await screen.findByText('No Camera Found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan from an image instead' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry permission/i })).not.toBeInTheDocument();
  });

  it('explains a browser without a camera API', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true, writable: true });
    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    expect(await screen.findByText('No Camera Found')).toBeInTheDocument();
  });

  it('explains a camera in use by another app and retries it (#1100)', async () => {
    deny('NotReadableError');
    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    expect(await screen.findByText('Camera In Use')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry permission/i })).not.toBeInTheDocument();
    getUserMedia.mockImplementation(openTrack);
    fireEvent.click(screen.getByRole('button', { name: 'Try the camera again' }));
    await settle();
    expect(screen.queryByText('Camera In Use')).not.toBeInTheDocument();
    expect(liveTracks()).toBe(1);
  });

  describe('camera controls (#1100)', () => {
    /** Opens a camera that reports the given Image Capture capabilities and settings. */
    const capableCamera = (capabilities: Record<string, unknown>, settings: Record<string, unknown> = {}) => {
      const applied: Array<Record<string, unknown>> = [];
      getUserMedia.mockImplementation(async () => {
        const stream = await openTrack();
        const [track] = stream.getTracks();
        Object.assign(track, {
          getCapabilities: () => capabilities,
          getSettings: () => settings,
          applyConstraints: async ({ advanced }: { advanced: Array<Record<string, unknown>> }) => {
            applied.push(...advanced);
            Object.assign(settings, ...advanced);
          },
        });
        return stream;
      });
      return applied;
    };
    const withCameras = (labels: string[]) => {
      const devices = labels.map((label, index) => ({ kind: 'videoinput', deviceId: `cam-${index}`, label }));
      Object.defineProperty(navigator, 'mediaDevices', {
        value: { getUserMedia, enumerateDevices: async () => devices },
        configurable: true,
        writable: true,
      });
    };

    it('shows no controls for a camera without torch, zoom or a second camera', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      expect(screen.queryByRole('button', { name: /torch/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('slider', { name: 'Zoom' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Camera')).not.toBeInTheDocument();
    });

    it('offers the torch and zoom only when the camera supports them, accessibly', async () => {
      const applied = capableCamera({ torch: true, zoom: { min: 1, max: 4, step: 0.5 } }, { zoom: 1, deviceId: 'cam-0' });
      withCameras(['Back Camera', 'Front Camera']);
      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      await settle();

      const torch = await screen.findByRole('button', { name: /torch/i });
      expect(torch).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(torch);
      await settle();
      expect(applied).toContainEqual({ torch: true });
      expect(screen.getByRole('button', { name: /torch/i })).toHaveAttribute('aria-pressed', 'true');

      fireEvent.change(screen.getByRole('slider', { name: 'Zoom' }), { target: { value: '2.5' } });
      await settle();
      expect(applied).toContainEqual({ zoom: 2.5 });

      expect(screen.getByLabelText('Camera')).toHaveValue('cam-0');
      expect(await axe(container)).toHaveNoViolations();
    });

    it('switches cameras without leaving the old one running', async () => {
      capableCamera({}, { deviceId: 'cam-0' });
      withCameras(['Back Camera', 'Front Camera']);
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      await settle();

      fireEvent.change(await screen.findByLabelText('Camera'), { target: { value: 'cam-1' } });
      await settle();
      expect(getUserMedia).toHaveBeenLastCalledWith(
        expect.objectContaining({ video: expect.objectContaining({ deviceId: { exact: 'cam-1' } }) })
      );
      expect(liveTracks()).toBe(1);
      expect(tracks).toHaveLength(2);
    });

    it('mirrors the preview of a user-facing camera only', async () => {
      capableCamera({}, { facingMode: 'user' });
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      expect(screen.getByLabelText('Webcam feed')).toHaveClass('-scale-x-100');
    });
  });

  it('allows switching to file upload mode via the tab and processes images', async () => {
    // Intercept scanner worker and mock successful response
    globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
      setTimeout(() => {
        worker.dispatchMessage({
          status: 'pass',
          sequenceId: msg.sequenceId,
          decodedData: 'https://qrcraftly.com',
          buffer: msg.buffer || new ArrayBuffer(0),
        });
      }, 0);
    });

    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    const fileTab = screen.getByRole('radio', { name: 'Image' });
    fireEvent.click(fileTab);

    expect(screen.getByRole('heading', { name: 'Scan from an image' })).toBeInTheDocument();

    // Mock a successful read
    qrRead.mockReturnValue([fakeQrRead('https://qrcraftly.com')]);

    // Mock FileReader and Image loading
    const mockFile = new File(['dummy content'], 'test.png', { type: 'image/png' });
    const fileInput = screen.getByLabelText(/upload qr code image file/i);

    // Trigger file change
    fireEvent.change(fileInput, { target: { files: [mockFile] } });

    await waitFor(() => {
      expect(mockOnScanSuccess).toHaveBeenCalledWith('https://qrcraftly.com');
    });
  });

  it('handles image decoding failures cleanly and displays an error message', async () => {
    // Intercept scanner worker and mock fail response
    globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
      setTimeout(() => {
        worker.dispatchMessage({
          status: 'fail',
          sequenceId: msg.sequenceId,
          buffer: msg.buffer || new ArrayBuffer(0),
        });
      }, 0);
    });

    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    const fileTab = screen.getByRole('radio', { name: 'Image' });
    fireEvent.click(fileTab);

    // Mock the reader finding no code
    qrRead.mockReturnValue([]);

    const mockFile = new File(['dummy content'], 'test.png', { type: 'image/png' });
    const fileInput = screen.getByLabelText(/upload qr code image file/i);

    fireEvent.change(fileInput, { target: { files: [mockFile] } });

    await waitFor(() => {
      expect(screen.getByText(/no qr code detected in this image/i)).toBeInTheDocument();
    });
  });

  it('resets the file input value immediately, allows consecutive uploads of the same file, displays spinner, and updates error states', async () => {
    // Set up a worker interceptor to sequentially simulate successful, failed, and successful uploads
    let uploadIndex = 0;
    globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
      setTimeout(() => {
        // One worker request per uploaded file.
        uploadIndex++;
        if (uploadIndex === 1) {
          worker.dispatchMessage({
            status: 'pass',
            sequenceId: msg.sequenceId,
            decodedData: 'scan 1',
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        } else if (uploadIndex === 2) {
          worker.dispatchMessage({
            status: 'fail',
            sequenceId: msg.sequenceId,
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        } else {
          worker.dispatchMessage({
            status: 'pass',
            sequenceId: msg.sequenceId,
            decodedData: 'scan 2',
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        }
      }, 0);
    });

    render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

    const fileTab = screen.getByRole('radio', { name: 'Image' });
    fireEvent.click(fileTab);

    // The first upload reads, the second finds nothing and the third reads again.
    let next: string | null = 'scan 1';
    qrRead.mockImplementation(() => (next ? [fakeQrRead(next)] : []));

    const mockFile = new File(['dummy content'], 'test.png', { type: 'image/png' });
    let fileInput = screen.getByLabelText(/upload qr code image file/i) as HTMLInputElement;

    // First upload
    fireEvent.change(fileInput, { target: { files: [mockFile] } });

    // 1. Selecting any file immediately resets the native value of the hidden file input element.
    expect(fileInput.value).toBe('');

    // Ensure the processing loader spinner is visible initially
    expect(screen.getByText(/processing file\.\.\./i)).toBeInTheDocument();

    await waitFor(() => {
      expect(mockOnScanSuccess).toHaveBeenCalledWith('scan 1');
    });
    // The result sheet replaces the image input until "Scan another".
    fireEvent.click(screen.getByRole('button', { name: 'Scan another' }));
    fileInput = screen.getByLabelText(/upload qr code image file/i) as HTMLInputElement;

    // Second consecutive upload of the exact same file
    next = null;
    fireEvent.change(fileInput, { target: { files: [mockFile] } });

    // 2. Clear native value immediately again
    expect(fileInput.value).toBe('');

    // 3. The loading state spinner appears on the second consecutive upload of the same file.
    expect(screen.getByText(/processing file\.\.\./i)).toBeInTheDocument();

    // 4. The error notification container updates correctly if the second upload fails again.
    await waitFor(() => {
      expect(screen.getByText(/no qr code detected in this image/i)).toBeInTheDocument();
    });

    // Third consecutive upload of the exact same file
    next = 'scan 2';
    fireEvent.change(fileInput, { target: { files: [mockFile] } });
    expect(fileInput.value).toBe('');
    expect(screen.getByText(/processing file\.\.\./i)).toBeInTheDocument();

    await waitFor(() => {
      expect(mockOnScanSuccess).toHaveBeenCalledWith('scan 2');
    });

    // Reset the reader mock
    qrRead.mockReset();
  });

  describe('image files only (#1098)', () => {
    it('accepts images only and turns away a dropped video', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));

      expect(screen.getByLabelText('Upload QR code image file')).toHaveAttribute('accept', 'image/*');
      const video = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
      fireEvent.drop(screen.getByRole('heading', { name: 'Scan from an image' }), { dataTransfer: { files: [video] } });

      expect(screen.getByText('Please drop an image file.')).toBeInTheDocument();
      expect(screen.queryByText(/processing file/i)).not.toBeInTheDocument();
      expect(mockOnScanSuccess).not.toHaveBeenCalled();
    });

    it('lets a second file replace the first without an error', async () => {
      const answered: string[] = [];
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        // The first file takes longer than the second. A file cancelled before it was posted is
        // never sent at all.
        const name = msg.file?.name === 'a.png' ? 'first' : 'second';
        setTimeout(() => {
          answered.push(name);
          worker.dispatchMessage({ status: 'pass', sequenceId: msg.sequenceId, decodedData: name });
        }, name === 'first' ? 60 : 10);
      });

      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      const fileInput = screen.getByLabelText('Upload QR code image file');

      fireEvent.change(fileInput, { target: { files: [new File(['a'], 'a.png', { type: 'image/png' })] } });
      fireEvent.change(fileInput, { target: { files: [new File(['b'], 'b.png', { type: 'image/png' })] } });

      await waitFor(() => expect(answered).toContain('second'));
      // Give a first answer, if the first file was posted, time to arrive and be ignored.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
      });
      expect(mockOnScanSuccess).toHaveBeenCalledTimes(1);
      expect(mockOnScanSuccess).toHaveBeenCalledWith('second');
      expect(screen.queryByText(/already being processed/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/processing file/i)).not.toBeInTheDocument();
    });
  });

  describe('file scanning around the camera', () => {
    it('allows file-upload component to mount and process files after scanner unmounts', async () => {
      globalThis.mockWorkerControl.setInterceptor((msg: any, worker: any) => {
        setTimeout(() => {
          worker.dispatchMessage({
            status: 'pass',
            sequenceId: msg.sequenceId,
            decodedData: 'https://post-unmount-scan.com',
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        }, 0);
      });

      // 1. Mount and unmount QRScanner
      const { unmount } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await act(async () => {
        unmount();
      });

      // 2. Mount QRScanner in file mode and verify file processing works
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      const fileTab = screen.getByRole('radio', { name: 'Image' });
      fireEvent.click(fileTab);

      qrRead.mockReturnValue([fakeQrRead('https://post-unmount-scan.com')]);
      const mockFile = new File(['dummy content'], 'test.png', { type: 'image/png' });
      const fileInput = screen.getByLabelText(/upload qr code image file/i);

      fireEvent.change(fileInput, { target: { files: [mockFile] } });

      await waitFor(() => {
        expect(mockOnScanSuccess).toHaveBeenCalledWith('https://post-unmount-scan.com');
      });
    });

    it('immediately aborts active file processing when switching modes from file to webcam', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);

      const fileTab = screen.getByRole('radio', { name: 'Image' });
      fireEvent.click(fileTab);

      qrRead.mockReturnValue([fakeQrRead('stale result')]);

      const mockFile = new File(['dummy file'], 'test.png', { type: 'image/png' });
      const fileInput = screen.getByLabelText(/upload qr code image file/i);

      fireEvent.change(fileInput, { target: { files: [mockFile] } });

      // Switch to webcam mode mid-processing
      const webcamTab = screen.getByRole('radio', { name: 'Camera' });
      fireEvent.click(webcamTab);

      // Give the abandoned scan time to finish (it would land well within this), then verify the
      // scan success callback was not invoked with the stale result.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
      expect(mockOnScanSuccess).not.toHaveBeenCalledWith('stale result');
    });
  });

  describe('result sheet, image input and announcements (#1101, #1102)', () => {
    /** Makes the next image scans decode to `data`. */
    const decodeImagesAs = (data: string) => {
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        setTimeout(() => {
          worker.dispatchMessage({ status: 'pass', sequenceId: msg.sequenceId, decodedData: data, buffer: msg.buffer || new ArrayBuffer(0) });
        }, 0);
      });
      qrRead.mockReturnValue([fakeQrRead(data)]);
    };

    it('shows a link host, a safety verdict and the actions, and announces the result', async () => {
      const onEdit = vi.fn();
      const { container } = render(<QRScanner onEdit={onEdit} />);
      await settle();
      await decode('https://example.com/menu');

      expect(screen.getByTestId('scan-result-host')).toHaveTextContent('example.com');
      expect(screen.getByText(/No warning signs found in the address/)).toBeInTheDocument();
      const open = screen.getByRole('link', { name: 'Open link' });
      expect(open).toHaveAttribute('href', 'https://example.com/menu');
      expect(open).toHaveAttribute('target', '_blank');
      expect(open).toHaveAttribute('rel', 'noopener noreferrer');
      expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
      expect(screen.getAllByRole('status').some((node) => node.textContent === 'QR code found: URL, example.com')).toBe(true);
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'QR code found' }));

      fireEvent.click(screen.getByRole('button', { name: 'Edit in generator' }));
      expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ text: 'https://example.com/menu' }));
      expect(await axe(container)).toHaveNoViolations();
    });

    it('blocks a javascript: payload and offers Copy only', async () => {
      const { container } = render(<QRScanner onEdit={vi.fn()} />);
      await settle();
      await decode('javascript:alert(1)');

      expect(screen.getByRole('heading', { name: 'Blocked QR code' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(/script or data address/);
      expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Open link' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit in generator' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    });

    it('reveals a lookalike host and warns about an unencrypted link', async () => {
      render(<QRScanner />);
      await settle();
      await decode('http://xn--pple-43d.com/login');

      expect(screen.getByTestId('scan-result-host')).toHaveTextContent('аpple.com');
      expect(screen.getByText(/mixes letters from different alphabets/)).toBeInTheDocument();
      expect(screen.getByText(/not encrypted/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit in generator' })).not.toBeInTheDocument();
    });

    it('lists cautions and notes for a disguised link, never calling it safe', async () => {
      const { container } = render(<QRScanner />);
      await settle();
      await decode('https://paypal.com@bit.ly:8443/x');

      expect(screen.getByRole('list', { name: 'Cautions' })).toHaveTextContent(/Everything before the @/);
      expect(screen.getByRole('list', { name: 'Notes' })).toHaveTextContent(/shortened link/);
      expect(screen.queryByText(/No warning signs/)).not.toBeInTheDocument();
      expect(screen.getByTestId('scan-result').textContent?.toLowerCase()).not.toMatch(/\bsafe\b/);
      expect(await axe(container)).toHaveNoViolations();
    });

    it('warns about an open Wi-Fi network', async () => {
      render(<QRScanner />);
      await settle();
      await decode('WIFI:T:nopass;S:Lobby;;');
      expect(await screen.findByRole('list', { name: 'Cautions about this code' })).toHaveTextContent(/no password/);
    });

    it('hides a Wi-Fi password until asked, and shares without it by default', async () => {
      const share = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'share', { value: share, configurable: true });
      const { container } = render(<QRScanner />);
      await settle();
      await decode('WIFI:T:WPA;S:Cafe;P:hunter2;;');
      expect(screen.getByTestId('scan-result').textContent).not.toContain('hunter2');
      fireEvent.click(screen.getByRole('button', { name: 'Share' }));
      expect(share).toHaveBeenLastCalledWith({ text: expect.not.stringContaining('hunter2') });
      expect(await axe(container)).toHaveNoViolations();

      fireEvent.click(screen.getByRole('button', { name: 'Show the secret' }));
      expect(screen.getByTestId('scan-result').textContent).toContain('hunter2');
      fireEvent.click(screen.getByRole('checkbox', { name: 'Include the secret when sharing' }));
      fireEvent.click(screen.getByRole('button', { name: 'Share' }));
      expect(share).toHaveBeenLastCalledWith({ text: 'WIFI:T:WPA;S:Cafe;P:hunter2;;' });
      Reflect.deleteProperty(navigator, 'share');
    });

    it('summarises a WiFi code and copies its text', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      render(<QRScanner />);
      await settle();
      await decode('WIFI:T:WPA;S:Cafe guest;P:secret;;');

      expect(screen.getByText('Network').nextSibling).toHaveTextContent('Cafe guest');
      expect(screen.getByText('WPA/WPA2/WPA3')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      });
      expect(writeText).toHaveBeenCalledWith('WIFI:T:WPA;S:Cafe guest;P:secret;;');
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    });

    it('summarises a WPA3 SAE WiFi code showing WPA3 only (SAE)', async () => {
      render(<QRScanner />);
      await settle();
      await decode('WIFI:T:SAE;S:WPA3Net;P:saepassword;;');

      expect(screen.getByText('Network').nextSibling).toHaveTextContent('WPA3Net');
      expect(screen.getByText('WPA3 only (SAE)')).toBeInTheDocument();
    });

    it('keeps recent results for this tab and reopens them', async () => {
      const { unmount } = render(<QRScanner />);
      await settle();
      await decode('https://example.com/one');
      unmount();

      render(<QRScanner />);
      await settle();
      expect(screen.getByText('Recent scans in this tab (1)')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'URL, example.com' }));
      expect(screen.getByTestId('scan-result-host')).toHaveTextContent('example.com');
    });

    it('locks onto the code corners and freezes the frame before the result opens', async () => {
      render(<QRScanner />);
      await settle();
      const options: UseQrScannerOptions | undefined = vi.mocked(useQrScanner).mock.lastCall?.[0];
      const corners = [
        { x: 10, y: 10 },
        { x: 90, y: 10 },
        { x: 90, y: 90 },
        { x: 10, y: 90 },
      ] as const;
      await act(async () => {
        options?.onScanSuccess?.('LOCKED', { text: 'LOCKED', bytes: null, corners: [...corners], source: 'native', durationMs: 0 });
      });
      expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
      expect(screen.queryByRole('heading', { name: 'QR code found' })).not.toBeInTheDocument();
      expect(await screen.findByRole('heading', { name: 'QR code found' })).toBeInTheDocument();
    });

    /** Delivers a camera result with corners, which opens the result sheet after the lock animation. */
    const decodeWithCorners = async (data: string) => {
      const options: UseQrScannerOptions | undefined = vi.mocked(useQrScanner).mock.lastCall?.[0];
      const corners = [
        { x: 10, y: 10 },
        { x: 90, y: 10 },
        { x: 90, y: 90 },
        { x: 10, y: 90 },
      ] as const;
      await act(async () => {
        options?.onScanSuccess?.(data, { text: data, bytes: null, corners: [...corners], source: 'native', durationMs: 0 });
      });
    };
    const wait = (ms: number) => act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });

    it('drops a pending camera result when switching to Image mode (#1296)', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      await decodeWithCorners('CAMERA');
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      await wait(1000);
      expect(screen.queryByRole('heading', { name: 'QR code found' })).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Image' })).toHaveAttribute('aria-checked', 'true');
      expect(mockOnScanSuccess).not.toHaveBeenCalled();
    });

    it('keeps a pasted image result over a pending camera result (#1296)', async () => {
      decodeImagesAs('PASTED');
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      await decodeWithCorners('CAMERA');
      const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', { value: { files: [new File(['png'], 'shot.png', { type: 'image/png' })] } });
      await act(async () => {
        document.dispatchEvent(event);
      });
      await waitFor(() => expect(mockOnScanSuccess).toHaveBeenCalledWith('PASTED'));
      await wait(1000);
      expect(mockOnScanSuccess).toHaveBeenCalledTimes(1);
      expect(mockOnScanSuccess).not.toHaveBeenCalledWith('CAMERA');
    });

    it('explains a camera that stops mid-scan and starts it again (#1297)', async () => {
      const ends: Array<() => void> = [];
      getUserMedia.mockImplementation(async () => {
        const stream = await openTrack();
        const track = stream.getTracks()[0] as unknown as FakeTrack & Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
        const events = new EventTarget();
        track.addEventListener = events.addEventListener.bind(events);
        track.removeEventListener = events.removeEventListener.bind(events);
        ends.push(() => {
          track.readyState = 'ended';
          events.dispatchEvent(new Event('ended'));
        });
        return stream;
      });
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      expect(liveTracks()).toBe(1);

      await act(async () => ends[0]());
      expect(await screen.findByText('Camera Stopped')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try the camera again' }));
      await settle();
      expect(screen.queryByText('Camera Stopped')).not.toBeInTheDocument();
      expect(liveTracks()).toBe(1);
    });

    it('waits for a click before asking for the camera when auto start is off', async () => {
      render(<QRScanner autoStartCamera={false} />);
      await settle();
      expect(getUserMedia).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Start camera' }));
      });
      await settle();
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    });

    it('scans a pasted screenshot', async () => {
      decodeImagesAs('PASTED');
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      const image = new File(['png'], 'screenshot.png', { type: 'image/png' });
      const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', { value: { files: [image] } });
      await act(async () => {
        document.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
      await waitFor(() => expect(mockOnScanSuccess).toHaveBeenCalledWith('PASTED'));
      expect(liveTracks()).toBe(0);
    });

    it('reads an image from the clipboard button', async () => {
      decodeImagesAs('CLIPBOARD');
      const blob = new Blob(['png'], { type: 'image/png' });
      const read = vi.fn().mockResolvedValue([{ types: ['image/png'], getType: vi.fn().mockResolvedValue(blob) }]);
      Object.defineProperty(navigator, 'clipboard', { value: { read }, configurable: true });
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Paste image' }));
      });
      await waitFor(() => expect(mockOnScanSuccess).toHaveBeenCalledWith('CLIPBOARD'));
    });

    it('explains an empty clipboard as an alert', async () => {
      const read = vi.fn().mockResolvedValue([{ types: ['text/plain'], getType: vi.fn() }]);
      Object.defineProperty(navigator, 'clipboard', { value: { read }, configurable: true });
      render(<QRScanner />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Paste image' }));
      });
      expect(screen.getByRole('alert')).toHaveTextContent('The clipboard has no image');
    });

    /** Image decodes wait until the test releases them, as a large image does. */
    const holdImageDecodes = (data: string) => {
      const pending: Array<() => void> = [];
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        pending.push(() => worker.dispatchMessage({ status: 'pass', sequenceId: msg.sequenceId, decodedData: data, buffer: msg.buffer || new ArrayBuffer(0) }));
      });
      qrRead.mockReturnValue([fakeQrRead(data)]);
      return {
        started: () => pending.length > 0,
        release: () => act(async () => {
          pending.splice(0).forEach((send) => send());
          await new Promise((resolve) => setTimeout(resolve, 50));
        }),
      };
    };

    it('keeps the error for a dropped non-image when an earlier scan finishes later (#1588)', async () => {
      const decodes = holdImageDecodes('EARLIER');
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      const scanner = screen.getByTestId('qr-scanner');
      await act(async () => {
        fireEvent.drop(scanner, { dataTransfer: { files: [new File(['png'], 'code.png', { type: 'image/png' })] } });
      });
      await waitFor(() => expect(decodes.started()).toBe(true));
      expect(screen.getByText('Processing file...')).toBeInTheDocument();

      fireEvent.drop(scanner, { dataTransfer: { files: [new File(['text'], 'notes.txt', { type: 'text/plain' })] } });
      expect(screen.queryByText('Processing file...')).not.toBeInTheDocument();
      await decodes.release();

      expect(screen.getByRole('alert')).toHaveTextContent('Please drop an image file.');
      expect(screen.queryByRole('heading', { name: 'QR code found' })).not.toBeInTheDocument();
      expect(mockOnScanSuccess).not.toHaveBeenCalled();
    });

    it('leaves no earlier result behind when the clipboard has no image (#1588)', async () => {
      const decodes = holdImageDecodes('EARLIER');
      const read = vi.fn().mockResolvedValue([{ types: ['text/plain'], getType: vi.fn() }]);
      Object.defineProperty(navigator, 'clipboard', { value: { read }, configurable: true });
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      await act(async () => {
        fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files: [new File(['png'], 'code.png', { type: 'image/png' })] } });
      });
      await waitFor(() => expect(decodes.started()).toBe(true));

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Paste image' }));
      });
      await decodes.release();

      expect(screen.getByRole('alert')).toHaveTextContent('The clipboard has no image');
      expect(screen.queryByRole('heading', { name: 'QR code found' })).not.toBeInTheDocument();
      expect(mockOnScanSuccess).not.toHaveBeenCalled();
    });

    it('drops a clipboard image that arrives after switching to the camera (#1704)', async () => {
      decodeImagesAs('LATE CLIPBOARD');
      let finishRead: (items: unknown[]) => void = () => undefined;
      const read = vi.fn(() => new Promise<unknown[]>((resolve) => { finishRead = resolve; }));
      Object.defineProperty(navigator, 'clipboard', { value: { read }, configurable: true });
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Paste image' }));
      });
      expect(read).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('radio', { name: 'Camera' }));

      await act(async () => {
        finishRead([{ types: ['image/png'], getType: vi.fn().mockResolvedValue(new Blob(['png'], { type: 'image/png' })) }]);
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      expect(mockOnScanSuccess).not.toHaveBeenCalled();
      expect(screen.getByRole('radio', { name: 'Camera' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.queryByRole('heading', { name: 'QR code found' })).not.toBeInTheDocument();
    });

    it('starts each scan in the history with a fresh Copy button (#1588)', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const { unmount } = render(<QRScanner />);
      await settle();
      await decode('https://example.com/one');
      unmount();

      render(<QRScanner />);
      await settle();
      await decode('https://example.org/two');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      });
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'URL, example.com' }));
      expect(screen.getByTestId('scan-result-host')).toHaveTextContent('example.com');
      expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      });
      expect(writeText).toHaveBeenLastCalledWith('https://example.com/one');
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    });

    it('drops a copy failure when the next scan opens (#1588)', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('denied'));
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const { unmount } = render(<QRScanner />);
      await settle();
      await decode('https://example.com/one');
      unmount();

      render(<QRScanner />);
      await settle();
      await decode('https://example.org/two');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      });
      expect(screen.getByText(/did not allow copying/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'URL, example.com' }));
      expect(screen.queryByText(/did not allow copying/)).not.toBeInTheDocument();
    });

    it('accepts an image dropped anywhere on the scanner, even over the camera', async () => {
      decodeImagesAs('DROPPED');
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      const image = new File(['png'], 'code.png', { type: 'image/png' });
      const scanner = screen.getByTestId('qr-scanner');
      fireEvent.dragOver(scanner, { dataTransfer: { files: [image], types: ['Files'] } });
      expect(screen.getByText('Drop the image to scan it')).toBeInTheDocument();
      await act(async () => {
        fireEvent.drop(scanner, { dataTransfer: { files: [image], types: ['Files'] } });
      });
      await waitFor(() => expect(mockOnScanSuccess).toHaveBeenCalledWith('DROPPED'));
    });

    it('keeps the image error outside the Choose image button and links it, with no axe violations', async () => {
      const { container } = render(<QRScanner />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      expect(await axe(container)).toHaveNoViolations();

      const video = new File(['mp4'], 'clip.mp4', { type: 'video/mp4' });
      fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files: [video] } });
      const error = screen.getByRole('alert');
      expect(error).toHaveTextContent('Please drop an image file.');
      const choose = screen.getByRole('button', { name: 'Choose image' });
      expect(choose).not.toContainElement(error);
      expect(choose).toHaveAttribute('aria-describedby', error.id);
      expect(screen.getByRole('region', { name: 'Scan from an image' })).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    });

    it('has no axe violations while the camera streams or is denied', async () => {
      const { container, unmount } = render(<QRScanner />);
      await settle();
      expect(await axe(container)).toHaveNoViolations();
      unmount();

      deny('NotAllowedError');
      const denied = render(<QRScanner />);
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent('Camera Access Denied');
      expect(await axe(denied.container)).toHaveNoViolations();
    });
  });

  describe('audio feedback and toggle control', () => {
    beforeEach(() => {
      vi.mocked(playChime).mockClear();
    });

    it('renders scan sound toggle button starting unpressed in camera mode', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      const button = screen.getByRole('button', { name: 'Scan sound' });
      expect(button).toBeInTheDocument();
      expect(button).toHaveAttribute('aria-pressed', 'false');
    });

    it('hides scan sound toggle button in image mode', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      expect(screen.getByRole('button', { name: 'Scan sound' })).toBeInTheDocument();

      const imageTab = screen.getByRole('radio', { name: 'Image' });
      await act(async () => {
        fireEvent.click(imageTab);
      });
      expect(screen.queryByRole('button', { name: 'Scan sound' })).not.toBeInTheDocument();
    });

    it('toggles sound state on click without writing to localStorage', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();
      const toggleBtn = screen.getByRole('button', { name: 'Scan sound' });
      expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');

      await act(async () => {
        fireEvent.click(toggleBtn);
      });
      expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');
      expect(window.localStorage.getItem('qrcraftly:scanner-sound')).toBeNull();

      await act(async () => {
        fireEvent.click(toggleBtn);
      });
      expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
      expect(window.localStorage.getItem('qrcraftly:scanner-sound')).toBeNull();
    });

    it('does not invoke playChime on camera scan success when sound is off', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      await decode('https://example.com/no-audio-test');
      expect(playChime).not.toHaveBeenCalled();
      expect(mockOnScanSuccess).toHaveBeenCalledWith('https://example.com/no-audio-test');
    });

    it('invokes playChime on camera scan success when sound is toggled on', async () => {
      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      const toggleBtn = screen.getByRole('button', { name: 'Scan sound' });
      await act(async () => {
        fireEvent.click(toggleBtn);
      });
      expect(await axe(container)).toHaveNoViolations();

      await decode('https://example.com/audio-test');
      expect(playChime).toHaveBeenCalledTimes(1);
      expect(mockOnScanSuccess).toHaveBeenCalledWith('https://example.com/audio-test');
    });

    it('does not invoke playChime on image mode scan reads', async () => {
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        setTimeout(() => {
          worker.dispatchMessage({
            status: 'pass',
            sequenceId: msg.sequenceId,
            decodedData: 'https://example.com/image-read',
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        }, 0);
      });
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      const toggleBtn = screen.getByRole('button', { name: 'Scan sound' });
      await act(async () => {
        fireEvent.click(toggleBtn);
      });

      const imageTab = screen.getByRole('radio', { name: 'Image' });
      await act(async () => {
        fireEvent.click(imageTab);
      });

      qrRead.mockReturnValue([fakeQrRead('https://example.com/image-read')]);
      const mockFile = new File(['mock content'], 'qr.png', { type: 'image/png' });
      const fileInput = screen.getByLabelText(/upload qr code image file/i);
      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [mockFile] } });
      });

      await waitFor(() => {
        expect(mockOnScanSuccess).toHaveBeenCalledWith('https://example.com/image-read');
      });
      expect(playChime).not.toHaveBeenCalled();
    });
  });

  describe('Scan History CSV Export', () => {
    it('escapes CSV fields with quotes, commas, and newlines', () => {
      expect(escapeCsvField('hello')).toBe('hello');
      expect(escapeCsvField('hello, world')).toBe('"hello, world"');
      expect(escapeCsvField('hello "world"')).toBe('"hello ""world"""');
      expect(escapeCsvField('hello\nworld')).toBe('"hello\nworld"');
      expect(escapeCsvField('hello\rworld')).toBe('"hello\rworld"');
    });

    it('neutralises CSV formula injection characters (=, +, -, @, \\t, \\r)', () => {
      // Testing each of the six leading formula characters explicitly
      // 1. Equals sign (=)
      expect(escapeCsvField('=')).toBe("'=");
      expect(escapeCsvField("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
      expect(escapeCsvField('=HYPERLINK("https://evil.example","Click")')).toBe('"' + "'=HYPERLINK(" + '""' + 'https://evil.example' + '""' + ',' + '""' + 'Click' + '""' + ')' + '"');

      // 2. Plus sign (+)
      expect(escapeCsvField('+')).toBe("'+");
      expect(escapeCsvField('+100')).toBe("'+100");

      // 3. Minus sign (-)
      expect(escapeCsvField('-')).toBe("'-");
      expect(escapeCsvField('-50')).toBe("'-50");

      // 4. At sign (@)
      expect(escapeCsvField('@')).toBe("'@");
      expect(escapeCsvField('@SUM(A1:A10)')).toBe("'@SUM(A1:A10)");

      // 5. Tab character (\t)
      expect(escapeCsvField('\t')).toBe("'\t");
      expect(escapeCsvField('\tTAB_PREFIX')).toBe("'\tTAB_PREFIX");

      // 6. Carriage return character (\r)
      expect(escapeCsvField('\r')).toBe("\"'\r\"");
      expect(escapeCsvField('\rCARRIAGE_RETURN_PREFIX')).toBe("\"'\rCARRIAGE_RETURN_PREFIX\"");
    });

    it('formats scan history descriptions into RFC 4180 CSV text with CRLF line endings', () => {
      const scan1 = describeScan('https://example.com');
      const scan2 = describeScan('Hello, "world"');
      const csv = formatScanHistoryCsv([scan1, scan2]);

      expect(csv).toContain('\r\n');
      const lines = csv.split('\r\n');
      expect(lines.length).toBe(3);
      expect(lines[0]).toBe('type,typeLabel,text');
      expect(lines[1]).toContain('URL,URL,https://example.com');
      expect(lines[2]).toContain('TEXT,Text,"Hello, ""world"""');
    });

    it('returns standard headers when history is empty', () => {
      expect(formatScanHistoryCsv([])).toBe('type,typeLabel,text');
    });

    it('renders Export CSV button and triggers download on click', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      await decode('https://example.com/test-scan');

      const exportBtn = screen.getByRole('button', { name: 'Export CSV' });
      expect(exportBtn).toHaveAccessibleName('Export CSV');
      expect(exportBtn).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(exportBtn);
      });

      expect(downloadManager.triggerFileDownload).toHaveBeenCalledTimes(1);
      const [bytes, filename, mimeType] = vi.mocked(downloadManager.triggerFileDownload).mock.calls[0];
      expect(filename).toBe('qrcraftly-scan-history.csv');
      expect(mimeType).toBe('text/csv');

      const decodedText = new TextDecoder('utf-8').decode(bytes);
      expect(decodedText).toContain('type,typeLabel,text');
      expect(decodedText).toContain('https://example.com/test-scan');
    });

    it('restores focus to the active scanner input control when Scan another is activated', async () => {
      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      await decode('https://example.com/camera-scan');
      expect(screen.getByRole('heading', { name: 'QR code found' })).toHaveFocus();

      const scanAnotherBtn = screen.getByRole('button', { name: /scan another/i });
      scanAnotherBtn.focus();
      fireEvent.click(scanAnotherBtn);
      expect(screen.getByRole('radio', { name: 'Camera' })).toHaveFocus();

      // Switch to Image mode, scan, and confirm Scan another focuses the Image control.
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      await decode('https://example.com/image-scan');
      const scanAnotherImageBtn = screen.getByRole('button', { name: /scan another/i });
      scanAnotherImageBtn.focus();
      fireEvent.click(scanAnotherImageBtn);
      expect(screen.getByRole('radio', { name: 'Image' })).toHaveFocus();
    });
  });

  describe('Continuous scan mode, multi-image queue, 500-item history, and structured actions', () => {
    it('keeps the camera running in continuous mode, logs multiple codes, and pauses when Review is clicked', async () => {
      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      const toggle = screen.getByRole('button', { name: 'Continuous scan' });
      expect(toggle).toHaveAttribute('aria-pressed', 'false');

      await act(async () => {
        fireEvent.click(toggle);
      });
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
      expect(window.localStorage.length).toBe(0);

      await decode('https://example.com/item-1');
      await decode('https://example.org/item-2');

      expect(liveTracks()).toBe(1);
      expect(screen.queryByRole('heading', { name: 'QR code found' })).not.toBeInTheDocument();
      const statusBar = screen.getByTestId('continuous-scan-bar');
      expect(statusBar).toHaveTextContent('2 scanned');
      expect(statusBar).toHaveTextContent('URL, example.org');
      expect(screen.getByText('Recent scans in this tab (2)')).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Review' }));
      });
      expect(screen.getByRole('heading', { name: 'QR code found' })).toBeInTheDocument();
      expect(screen.getByTestId('scan-result-host')).toHaveTextContent('example.org');
      expect(liveTracks()).toBe(0);
    });

    it('retains up to 500 unique items in volatile history and clears them with Clear history', async () => {
      const { rememberScan, HISTORY_LIMIT } = await import('./scanner/scanHistory');
      expect(HISTORY_LIMIT).toBe(500);
      for (let i = 1; i <= 505; i++) {
        rememberScan(describeScan(`https://example.com/code-${i}`));
      }

      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      expect(screen.getByText('Recent scans in this tab (500)')).toBeInTheDocument();
      expect(screen.getByTestId('scan-history-list')).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      const clearBtn = screen.getByRole('button', { name: 'Clear history' });
      await act(async () => {
        fireEvent.click(clearBtn);
      });
      expect(screen.queryByText(/Recent scans in this tab/)).not.toBeInTheDocument();
    });

    it('decodes multiple dropped images sequentially without opening ScanResultSheet and reports failed files', async () => {
      let callCount = 0;
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        callCount += 1;
        const current = callCount;
        setTimeout(() => {
          if (current === 2) {
            worker.dispatchMessage({
              status: 'fail',
              sequenceId: msg.sequenceId,
              error: 'No QR code found',
              buffer: msg.buffer || new ArrayBuffer(0),
            });
          } else {
            worker.dispatchMessage({
              status: 'pass',
              sequenceId: msg.sequenceId,
              decodedData: `https://example.com/batch-${current}`,
              buffer: msg.buffer || new ArrayBuffer(0),
            });
          }
        }, 0);
      });

      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));

      const input = screen.getByLabelText('Upload QR code image file');
      expect(input).toHaveAttribute('multiple');

      const files = [
        new File(['png'], 'first.png', { type: 'image/png' }),
        new File(['png'], 'unreadable.png', { type: 'image/png' }),
        new File(['png'], 'third.png', { type: 'image/png' }),
      ];

      await act(async () => {
        fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files } });
      });

      await waitFor(() => {
        expect(screen.getByTestId('image-batch-summary')).toHaveTextContent('Decoded 2 of 3 images');
      });
      expect(screen.queryByRole('heading', { name: 'QR code found' })).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('unreadable.png');
      expect(screen.getByText('Recent scans in this tab (2)')).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    });

    it('renders structured actions in ScanResultSheet for vCard, Calendar, Wi-Fi, Phone, SMS, and Email', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      // 1. MECard contact -> Download .vcf + Call + Send Email
      await decode('MECARD:N:Lovelace,Ada;TEL:+15551234567;EMAIL:ada@example.com;;');
      const vcfBtn = await screen.findByRole('button', { name: 'Download .vcf' });
      expect(screen.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:+15551234567');
      expect(screen.getByRole('link', { name: 'Send Email' })).toHaveAttribute('href', 'mailto:ada@example.com');
      fireEvent.click(vcfBtn);
      const vcfCall = vi.mocked(downloadManager.triggerFileDownload).mock.calls.at(-1);
      expect(vcfCall?.[1]).toBe('Ada-Lovelace.vcf');
      expect(vcfCall?.[2]).toBe('text/vcard;charset=utf-8');
      expect(new TextDecoder('utf-8').decode(vcfCall?.[0])).toContain('BEGIN:VCARD');
      expect(await axe(container)).toHaveNoViolations();

      // 2. Calendar event -> Download .ics
      fireEvent.click(screen.getByRole('button', { name: 'Scan another' }));
      await settle();
      await decode('BEGIN:VEVENT\nSUMMARY:Launch Party\nDTSTART:20261003T100000Z\nEND:VEVENT');
      fireEvent.click(await screen.findByRole('button', { name: 'Download .ics' }));
      const icsCall = vi.mocked(downloadManager.triggerFileDownload).mock.calls.at(-1);
      expect(icsCall?.[1]).toBe('Launch-Party.ics');
      expect(icsCall?.[2]).toBe('text/calendar;charset=utf-8');
      expect(new TextDecoder('utf-8').decode(icsCall?.[0])).toContain('BEGIN:VCALENDAR');

      // 3. Wi-Fi -> Copy password & Copy network name
      fireEvent.click(screen.getByRole('button', { name: 'Scan another' }));
      await settle();
      await decode('WIFI:T:WPA;S:GuestNet;P:topsecret;;');
      const copyPasswordBtn = await screen.findByRole('button', { name: 'Copy password' });
      await act(async () => {
        fireEvent.click(copyPasswordBtn);
      });
      expect(writeText).toHaveBeenLastCalledWith('topsecret');
      expect(screen.getByRole('button', { name: 'Password copied' })).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy network name' }));
      });
      expect(writeText).toHaveBeenLastCalledWith('GuestNet');
      expect(screen.getByRole('button', { name: 'Network name copied' })).toBeInTheDocument();

      // 4. SMS -> Send SMS
      fireEvent.click(screen.getByRole('button', { name: 'Scan another' }));
      await settle();
      await decode('SMSTO:+15559990000:Hello');
      expect(await screen.findByRole('link', { name: 'Send SMS' })).toHaveAttribute('href', 'sms:+15559990000?body=Hello');
      expect(await axe(container)).toHaveNoViolations();
    });

    it('shows zero-success copy without mentioning Recent scans and renders failed files inside a collapsible Disclosure', async () => {
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        setTimeout(() => {
          worker.dispatchMessage({
            status: 'fail',
            sequenceId: msg.sequenceId,
            error: 'No QR code detected in this image.',
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        }, 0);
      });

      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));

      const files = Array.from({ length: 6 }, (_, index) => new File(['png'], `unreadable-${index + 1}.png`, { type: 'image/png' }));
      await act(async () => {
        fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files } });
      });

      await waitFor(() => {
        expect(screen.getByTestId('image-batch-summary')).toHaveTextContent('Decoded 0 of 6 images. No QR codes were found.');
      });
      expect(screen.getByTestId('image-batch-summary')).not.toHaveTextContent(/Recent scans/i);
      expect(screen.queryByText(/Recent scans in this tab/)).not.toBeInTheDocument();

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Could not read 6 of 6 images');
      const summary = screen.getByText('Failed files (6)');
      const details = summary.closest('details');
      expect(details).not.toBeNull();
      expect(details?.open).toBe(false);

      fireEvent.click(summary);
      for (let index = 1; index <= 6; index++) {
        expect(screen.getByText(`unreadable-${index}.png`)).toBeInTheDocument();
      }
      expect(await axe(container)).toHaveNoViolations();
    });

    it('cancels an active multi-image batch, keeps already decoded scans, and announces cancellation', async () => {
      let callCount = 0;
      let releaseSecond: (() => void) | null = null;
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        callCount += 1;
        const current = callCount;
        if (current === 1) {
          setTimeout(() => {
            worker.dispatchMessage({
              status: 'pass',
              sequenceId: msg.sequenceId,
              decodedData: 'https://example.com/kept-before-cancel',
              buffer: msg.buffer || new ArrayBuffer(0),
            });
          }, 0);
          return;
        }
        releaseSecond = () => {
          worker.dispatchMessage({
            status: 'pass',
            sequenceId: msg.sequenceId,
            decodedData: 'https://example.com/should-not-record',
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        };
      });

      render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));

      const files = [
        new File(['png'], 'first.png', { type: 'image/png' }),
        new File(['png'], 'second.png', { type: 'image/png' }),
        new File(['png'], 'third.png', { type: 'image/png' }),
      ];

      fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files } });

      await waitFor(() => {
        expect(screen.getByText('Processing image 2 of 3...')).toBeInTheDocument();
      });

      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      fireEvent.click(cancelButton);

      expect(screen.queryByText(/Processing image/)).not.toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Image scan cancelled.');
      expect(screen.getByText('Recent scans in this tab (1)')).toBeInTheDocument();

      // Even if the in-flight worker responds later, it must not be recorded and no 3rd file is decoded.
      await act(async () => {
        releaseSecond?.();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(callCount).toBe(2);
      expect(mockOnScanSuccess).toHaveBeenCalledTimes(1);
      expect(mockOnScanSuccess).toHaveBeenCalledWith('https://example.com/kept-before-cancel');
    });

    it('renders CheckboxField for secret sharing in ScanResultSheet when navigator.share is available', async () => {
      const originalShare = Object.getOwnPropertyDescriptor(navigator, 'share');
      const share = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });

      try {
        const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
        await settle();

        await decode('WIFI:T:WPA;S:GuestNet;P:topsecret;;');
        const checkbox = await screen.findByRole('checkbox', { name: 'Include the secret when sharing' });
        expect(checkbox).not.toBeChecked();
        expect(checkbox).toHaveClass('size-5');
        const label = checkbox.closest('label');
        expect(label).not.toBeNull();
        expect(label).toHaveClass('min-h-6');

        fireEvent.click(screen.getByRole('button', { name: 'Share' }));
        expect(share).toHaveBeenLastCalledWith({ text: expect.not.stringContaining('topsecret') });

        fireEvent.click(checkbox);
        expect(checkbox).toBeChecked();
        fireEvent.click(screen.getByRole('button', { name: 'Share' }));
        expect(share).toHaveBeenLastCalledWith({ text: expect.stringContaining('topsecret') });

        expect(await axe(container)).toHaveNoViolations();
      } finally {
        if (originalShare) Object.defineProperty(navigator, 'share', originalShare);
        else Reflect.deleteProperty(navigator, 'share');
      }
    });
  });

  describe('Focus restoration on Clear history and Cancel', () => {
    it('restores focus to the active Camera or Image radio when Clear history is activated in scanner view', async () => {
      const { rememberScan } = await import('./scanner/scanHistory');
      rememberScan(describeScan('https://example.com/camera-history'));

      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      const clearBtnCamera = screen.getByRole('button', { name: 'Clear history' });
      clearBtnCamera.focus();
      expect(clearBtnCamera).toHaveFocus();

      await act(async () => {
        fireEvent.click(clearBtnCamera);
      });

      expect(screen.queryByText(/Recent scans in this tab/)).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Camera' })).toHaveFocus();
      expect(await axe(container)).toHaveNoViolations();

      // Switch to Image mode, populate history again, and confirm Clear history focuses the Image radio.
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      await decode('https://example.com/image-history');
      fireEvent.click(screen.getByRole('button', { name: /scan another/i }));

      const clearBtnImage = screen.getByRole('button', { name: 'Clear history' });
      clearBtnImage.focus();
      expect(clearBtnImage).toHaveFocus();

      await act(async () => {
        fireEvent.click(clearBtnImage);
      });

      expect(screen.queryByText(/Recent scans in this tab/)).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Image' })).toHaveFocus();
      expect(await axe(container)).toHaveNoViolations();
    });

    it('restores focus to #scan-result-title when Clear history is activated while ScanResultSheet is open', async () => {
      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      await settle();

      await decode('https://example.com/result-open');
      const resultHeading = screen.getByRole('heading', { name: 'QR code found' });
      expect(resultHeading).toHaveAttribute('id', 'scan-result-title');
      expect(resultHeading).toHaveFocus();

      const clearBtn = screen.getByRole('button', { name: 'Clear history' });
      clearBtn.focus();
      expect(clearBtn).toHaveFocus();

      await act(async () => {
        fireEvent.click(clearBtn);
      });

      expect(screen.queryByText(/Recent scans in this tab/)).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'QR code found' })).toHaveFocus();
      expect(await axe(container)).toHaveNoViolations();
    });

    it('restores focus to Choose image when Cancel is activated or a batch finishes while Cancel holds focus', async () => {
      let callCount = 0;
      let releaseSecond: (() => void) | null = null;
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        callCount += 1;
        const current = callCount;
        if (current === 1) {
          setTimeout(() => {
            worker.dispatchMessage({
              status: 'pass',
              sequenceId: msg.sequenceId,
              decodedData: 'https://example.com/batch-focus-1',
              buffer: msg.buffer || new ArrayBuffer(0),
            });
          }, 0);
          return;
        }
        releaseSecond = () => {
          worker.dispatchMessage({
            status: 'pass',
            sequenceId: msg.sequenceId,
            decodedData: `https://example.com/batch-focus-${current}`,
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        };
      });

      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));

      const batchFiles = [
        new File(['png'], 'first.png', { type: 'image/png' }),
        new File(['png'], 'second.png', { type: 'image/png' }),
      ];

      // 1. Focus Cancel and activate it during an active image batch.
      fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files: batchFiles } });

      await waitFor(() => {
        expect(screen.getByText('Processing image 2 of 2...')).toBeInTheDocument();
      });

      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      cancelButton.focus();
      expect(cancelButton).toHaveFocus();

      fireEvent.click(cancelButton);

      expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Choose image' })).toHaveFocus();
      expect(await axe(container)).toHaveNoViolations();

      // 2. Start another batch, focus Cancel, and let the final image finish decoding.
      callCount = 0;
      releaseSecond = null;
      fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files: batchFiles } });

      await waitFor(() => {
        expect(screen.getByText('Processing image 2 of 2...')).toBeInTheDocument();
      });

      const cancelDuringFinish = screen.getByRole('button', { name: 'Cancel' });
      cancelDuringFinish.focus();
      expect(cancelDuringFinish).toHaveFocus();

      await act(async () => {
        releaseSecond?.();
      });

      await waitFor(() => {
        expect(screen.getByTestId('image-batch-summary')).toHaveTextContent('Decoded 2 of 2 images');
      });
      expect(screen.getByRole('button', { name: 'Choose image' })).toHaveFocus();
      expect(await axe(container)).toHaveNoViolations();
    });

    it('preserves ScanResultSheet auto-focus when a single-image scan completes', async () => {
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        setTimeout(() => {
          worker.dispatchMessage({
            status: 'pass',
            sequenceId: msg.sequenceId,
            decodedData: 'https://example.com/single-image-focus',
            buffer: msg.buffer || new ArrayBuffer(0),
          });
        }, 0);
      });

      const { container } = render(<QRScanner onScanSuccess={mockOnScanSuccess} />);
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));

      const file = new File(['png'], 'single.png', { type: 'image/png' });
      await act(async () => {
        fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files: [file] } });
      });

      const heading = await screen.findByRole('heading', { name: 'QR code found' });
      expect(heading).toHaveFocus();
      expect(await axe(container)).toHaveNoViolations();
    });

    it('keeps focus inside the open Modal dialog when Clear history and Cancel are activated', async () => {
      let callCount = 0;
      globalThis.mockWorkerControl.setInterceptor((msg, worker) => {
        callCount += 1;
        if (callCount === 1) {
          setTimeout(() => {
            worker.dispatchMessage({
              status: 'pass',
              sequenceId: msg.sequenceId,
              decodedData: 'https://example.com/modal-batch-1',
              buffer: msg.buffer || new ArrayBuffer(0),
            });
          }, 0);
        }
      });

      render(
        <Modal isOpen onClose={vi.fn()} title="Scan a QR code" size="lg" closeLabel="Close scanner">
          <QRScanner onScanSuccess={mockOnScanSuccess} />
        </Modal>
      );
      await settle();

      const dialog = screen.getByRole('dialog');
      expect(dialog).toBeInTheDocument();

      // 1. Cancel an active image batch inside the modal -> focus lands on Choose image inside dialog.
      fireEvent.click(screen.getByRole('radio', { name: 'Image' }));
      const files = [
        new File(['png'], 'first.png', { type: 'image/png' }),
        new File(['png'], 'second.png', { type: 'image/png' }),
      ];
      fireEvent.drop(screen.getByTestId('qr-scanner'), { dataTransfer: { files } });

      await waitFor(() => {
        expect(screen.getByText('Processing image 2 of 2...')).toBeInTheDocument();
      });

      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      cancelButton.focus();
      expect(cancelButton).toHaveFocus();
      fireEvent.click(cancelButton);

      const chooseImageButton = screen.getByRole('button', { name: 'Choose image' });
      expect(chooseImageButton).toHaveFocus();
      expect(dialog.contains(document.activeElement)).toBe(true);

      // 2. Clear history in scanner view inside the modal -> focus lands on Image radio inside dialog.
      const clearScannerBtn = screen.getByRole('button', { name: 'Clear history' });
      clearScannerBtn.focus();
      expect(clearScannerBtn).toHaveFocus();
      await act(async () => {
        fireEvent.click(clearScannerBtn);
      });

      expect(screen.getByRole('radio', { name: 'Image' })).toHaveFocus();
      expect(dialog.contains(document.activeElement)).toBe(true);

      // 3. Clear history while ScanResultSheet is open inside the modal -> focus lands on #scan-result-title inside dialog.
      await decode('https://example.com/modal-result');
      const clearResultBtn = screen.getByRole('button', { name: 'Clear history' });
      clearResultBtn.focus();
      expect(clearResultBtn).toHaveFocus();
      await act(async () => {
        fireEvent.click(clearResultBtn);
      });

      expect(screen.getByRole('heading', { name: 'QR code found' })).toHaveFocus();
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(await axe(dialog)).toHaveNoViolations();
    });
  });
});
