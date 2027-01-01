import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Repeat, Upload, Volume2, VolumeX } from 'lucide-react';
import { useQrScanner, type CameraScanResult } from '@/packages/optical-scanner/client';
import { Button } from './ui/Button';
import { ScannerCameraControls } from './ScannerCameraControls';
import { SegmentedControl } from './ui/SegmentedControl';
import { ScanResultSheet } from './scanner/ScanResultSheet';
import { describeScanAsync, scanHeadline, type ScanDescription } from './scanner/describeScan';
import { clearScanHistory, currentScanHistory, rememberScan } from './scanner/scanHistory';
import { useCameraPermission } from './scanner/useCameraPermission';
import { prefersReducedMotion, useScanFeedback } from './scanner/useScanFeedback';
import { canReadClipboardImages, useImageScan, type ImageBatchSummary } from './scanner/useImageScan';
import { ImageScanPanel } from './scanner/ImageScanPanel';
import { ScanHistoryList } from './scanner/ScanHistoryList';
import { WebcamViewfinder } from './scanner/WebcamViewfinder';
import { useRestoreFocus } from '@/hooks/useRestoreFocus';

export { clearScanHistory, escapeCsvField, formatScanHistoryCsv } from './scanner/scanHistory';

/** How long the reticle stays locked on the found code before the result sheet opens. */
const LOCK_MS = 450;

/**
 * QRScannerProps definition.
 */
export interface QRScannerProps {
  /** Opens a result in the generator. Without it the result sheet offers no edit action. */
  onEdit?: (scan: ScanDescription) => void;
  /** Label of the edit action on the result sheet. */
  editLabel?: string;
  /** Called with the text of every code found, from the camera or an image. */
  onScanSuccess?: (data: string) => void;
  /**
   * Opens the camera as soon as the scanner shows (default true, for a scanner opened by a
   * click). The standalone page passes false and waits for "Start camera".
   */
  autoStartCamera?: boolean;
}

/**
 * The scanner surface (#1101, #1102): a camera viewfinder whose reticle locks onto the code,
 * image input by file, paste and drop, a result sheet with the safety check and actions, and
 * this tab's recent results. Everything is decoded in the browser.
 * @param props - Component properties.
 * @param props.onEdit - Opens a result in the generator.
 * @param props.editLabel - Label of the edit action.
 * @param props.onScanSuccess - Called with every decoded text.
 * @param props.autoStartCamera - Open the camera on mount.
 * @returns The scanner.
 */
export const QRScanner: React.FC<QRScannerProps> = ({
  onEdit,
  editLabel,
  onScanSuccess,
  autoStartCamera = true,
}) => {
  const [mode, setMode] = useState<'webcam' | 'file'>('webcam');
  const [cameraWanted, setCameraWanted] = useState(autoStartCamera);
  const [continuousMode, setContinuousMode] = useState(false);
  const [latestContinuousScan, setLatestContinuousScan] = useState<ScanDescription | null>(null);
  const [continuousCount, setContinuousCount] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<ScanDescription | null>(null);
  const [lock, setLock] = useState<CameraScanResult['corners']>(null);
  const [history, setHistory] = useState<ScanDescription[]>(currentScanHistory);
  const [announcement, setAnnouncement] = useState('');
  const permission = useCameraPermission();
  const { soundOn, toggleSound, announceFound, downloadHistory } = useScanFeedback();

  const lockTimerRef = useRef<number | null>(null);
  const foundRef = useRef(false);
  const scanRequestIdRef = useRef(0);
  const continuousModeRef = useRef(continuousMode);
  const mountedRef = useRef(true);
  const scannerRootRef = useRef<HTMLDivElement>(null);
  const scannerInputRef = useRef<HTMLDivElement>(null);
  const onScanSuccessRef = useRef(onScanSuccess);

  const resolveScannerFocusTarget = () =>
    result === null
      ? (scannerInputRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]') ?? null)
      : (scannerRootRef.current?.querySelector<HTMLElement>('#scan-result-title') ?? null);

  useRestoreFocus(resolveScannerFocusTarget, result === null);
  useRestoreFocus(resolveScannerFocusTarget, history.length === 0);
  useEffect(() => {
    onScanSuccessRef.current = onScanSuccess;
  });
  useEffect(() => {
    continuousModeRef.current = continuousMode;
  }, [continuousMode]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const showResult = useCallback((text: string) => {
    const requestId = ++scanRequestIdRef.current;
    void describeScanAsync(text).then((scan) => {
      if (!mountedRef.current || requestId !== scanRequestIdRef.current) return;
      setLock(null);
      setResult(scan);
      setHistory(rememberScan(scan));
      setAnnouncement(`QR code found: ${scanHeadline(scan)}`);
      onScanSuccessRef.current?.(text);
    });
  }, []);

  const recordContinuousScan = useCallback((text: string) => {
    void describeScanAsync(text).then((scan) => {
      if (!mountedRef.current) return;
      setHistory(rememberScan(scan));
      setLatestContinuousScan(scan);
      setContinuousCount((count) => count + 1);
      setAnnouncement(`QR code found: ${scanHeadline(scan)}`);
      onScanSuccessRef.current?.(text);
    });
  }, []);

  const recordBatchScan = useCallback((text: string) => {
    void describeScanAsync(text).then((scan) => {
      if (!mountedRef.current) return;
      setHistory(rememberScan(scan));
      onScanSuccessRef.current?.(text);
    });
  }, []);

  /** Drops a camera result that is still waiting to open, so it cannot cover image mode (#1296). */
  const cancelPendingLock = useCallback(() => {
    if (lockTimerRef.current === null) return;
    window.clearTimeout(lockTimerRef.current);
    lockTimerRef.current = null;
    setLock(null);
  }, []);

  // The scan session owns the camera stream, the video element's source and the frame loop.
  const {
    state: camera,
    start,
    stop,
    videoRef,
    scanFile,
    cameras,
    switchCamera,
    setTorch,
    setZoom,
    status: frameStatus,
  } = useQrScanner({
    onScanSuccess: (data, found) => {
      if (continuousModeRef.current) {
        announceFound();
        if (found?.corners && !prefersReducedMotion()) {
          cancelPendingLock();
          setLock(found.corners);
          lockTimerRef.current = window.setTimeout(() => {
            lockTimerRef.current = null;
            setLock(null);
          }, LOCK_MS);
        }
        recordContinuousScan(data);
        return;
      }
      if (foundRef.current) return;
      foundRef.current = true;
      announceFound();
      if (!found?.corners) {
        showResult(data);
        return;
      }
      // Freeze the frame and lock the reticle onto the code before the result opens.
      videoRef.current?.pause();
      setLock(found.corners);
      lockTimerRef.current = window.setTimeout(() => {
        lockTimerRef.current = null;
        showResult(data);
      }, prefersReducedMotion() ? 0 : LOCK_MS);
    },
  });

  const handleBatchComplete = useCallback((summary: ImageBatchSummary) => {
    const failedPart = summary.failed.length > 0 ? `, ${summary.failed.length} failed` : '';
    setAnnouncement(`Finished scanning ${summary.total} images: ${summary.succeeded} QR codes found${failedPart}.`);
  }, []);

  const handleBatchCancel = useCallback(() => {
    setAnnouncement('Image scan cancelled.');
  }, []);

  const image = useImageScan({
    scanFile,
    onFound: showResult,
    onBatchFound: recordBatchScan,
    onBatchComplete: handleBatchComplete,
    onStart: cancelPendingLock,
    onShowImageMode: () => {
      setMode('file');
      setResult(null);
    },
    onReading: (current, total) => {
      if (total && total > 1 && current) {
        setAnnouncement(`Reading image ${current} of ${total}…`);
      } else {
        setAnnouncement('Reading the image…');
      }
    },
    onCancel: handleBatchCancel,
  });

  const cameraRunning = mode === 'webcam' && cameraWanted && result === null;

  // Run the camera while it is wanted and no result is showing. start() and stop() are
  // idempotent, so this is safe when React runs the effect twice (StrictMode).
  useEffect(() => {
    if (!cameraRunning) {
      stop();
      return undefined;
    }
    foundRef.current = false;
    void start();
    return () => stop();
  }, [cameraRunning, start, stop]);

  // Cancel a pending lock when the scanner closes.
  useEffect(() => {
    return () => {
      if (lockTimerRef.current !== null) window.clearTimeout(lockTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (camera.status === 'streaming') setAnnouncement('Camera on. Point it at a QR code.');
  }, [camera.status]);

  const toggleContinuousMode = () => {
    cancelPendingLock();
    const next = !continuousMode;
    continuousModeRef.current = next;
    setContinuousMode(next);
    if (next) {
      foundRef.current = false;
      setAnnouncement('Continuous scan on. Camera will stay running after each code.');
    } else {
      setLatestContinuousScan(null);
      setContinuousCount(0);
      setAnnouncement('Continuous scan off.');
    }
  };

  const switchMode = (next: 'webcam' | 'file') => {
    cancelPendingLock();
    image.reset();
    setMode(next);
    setResult(null);
    if (next === 'webcam') setCameraWanted(true);
  };

  const scanAnother = () => {
    setResult(null);
    setLock(null);
    image.setFileError(null);
    setAnnouncement('');
  };

  const handleClearHistory = () => {
    clearScanHistory();
    setHistory([]);
    setLatestContinuousScan(null);
    setContinuousCount(0);
    setAnnouncement('Scan history cleared.');
  };

  // Drop one or more images anywhere on the scanner.
  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer?.types?.includes?.('Files') && !e.dataTransfer?.files?.length) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
      setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const files = Array.from(e.dataTransfer.files ?? []);
      if (files.length > 0) image.scanImages(files);
    },
  };

  const streamingCamera = camera.status === 'streaming' ? camera.camera : null;
  const canPaste = canReadClipboardImages();
  const pasteImage = () => void image.pasteFromClipboard();

  let statusLine = 'Point at a QR code';
  if (lock) statusLine = 'Got it';
  else if (camera.status === 'requesting') statusLine = 'Starting the camera…';
  else if (frameStatus === 'pass') statusLine = 'Hold steady';

  return (
    <div
      ref={scannerRootRef}
      className="relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface"
      {...dropHandlers}
      data-testid="qr-scanner"
    >
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {result ? (
        <ScanResultSheet scan={result} onEdit={onEdit} editLabel={editLabel} onScanAnother={scanAnother} />
      ) : (
        <>
          <div ref={scannerInputRef} className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle bg-surface-sunken p-3">
            <SegmentedControl<'webcam' | 'file'>
              label="Scanner input"
              value={mode}
              onChange={switchMode}
              options={[
                {
                  value: 'webcam',
                  label: (
                    <>
                      <Camera className="size-4" aria-hidden="true" />
                      Camera
                    </>
                  ),
                },
                {
                  value: 'file',
                  label: (
                    <>
                      <Upload className="size-4" aria-hidden="true" />
                      Image
                    </>
                  ),
                },
              ]}
            />
            {mode === 'webcam' && (
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  pressed={continuousMode}
                  onClick={toggleContinuousMode}
                  title={continuousMode ? 'Turn off continuous scan' : 'Keep camera running for multiple scans'}
                >
                  <Repeat className="size-4" aria-hidden="true" />
                  Continuous scan
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  pressed={soundOn}
                  onClick={toggleSound}
                  aria-label="Scan sound"
                  title={soundOn ? 'Mute scan sound' : 'Unmute scan sound'}
                >
                  {soundOn ? (
                    <Volume2 className="size-4" aria-hidden="true" />
                  ) : (
                    <VolumeX className="size-4" aria-hidden="true" />
                  )}
                </Button>
              </div>
            )}
          </div>
          <div className={mode === 'webcam' ? 'relative h-[60vh] max-h-160 min-h-72 w-full' : 'relative min-h-72 w-full'}>
            {mode === 'webcam' ? (
              <WebcamViewfinder
                camera={camera}
                videoRef={videoRef}
                cameraWanted={cameraWanted}
                lock={lock}
                statusLine={statusLine}
                permission={permission}
                canPaste={canPaste}
                onStartCamera={() => setCameraWanted(true)}
                onScanImage={() => switchMode('file')}
                onPaste={pasteImage}
                onRetry={() => void start()}
                onZoom={(value) => void setZoom(value)}
              />
            ) : (
              <ImageScanPanel
                dragging={dragging}
                fileError={image.fileError}
                fileProcessing={image.fileProcessing}
                queueProgress={image.queueProgress}
                batchSummary={image.batchSummary}
                canPaste={canPaste}
                onFiles={(files) => void image.processFiles(files)}
                onPaste={pasteImage}
                onCancel={image.cancel}
              />
            )}
          </div>
          {mode === 'webcam' && continuousMode && latestContinuousScan && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle bg-surface-sunken px-4 py-2.5 text-sm"
              data-testid="continuous-scan-bar"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">
                  {continuousCount} scanned
                </span>
                <span className="truncate font-medium text-fg">{scanHeadline(latestContinuousScan)}</span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  cancelPendingLock();
                  setResult(latestContinuousScan);
                }}
              >
                Review
              </Button>
            </div>
          )}
          {mode === 'webcam' && streamingCamera && (
            <ScannerCameraControls
              camera={streamingCamera}
              cameras={cameras}
              onSwitchCamera={(deviceId) => void switchCamera(deviceId)}
              onTorch={(on) => void setTorch(on)}
              onZoom={(value) => void setZoom(value)}
            />
          )}
        </>
      )}
      <ScanHistoryList
        history={history}
        onOpen={setResult}
        onExport={() => downloadHistory(history)}
        onClear={handleClearHistory}
      />
      {dragging && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-accent-soft/90 text-base font-semibold text-accent">
          Drop the image to scan it
        </div>
      )}
    </div>
  );
};
