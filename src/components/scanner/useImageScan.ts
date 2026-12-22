import { useEffect, useRef, useState } from 'react';
import type { useQrScanner } from '@/packages/optical-scanner/client';
import { isErrorLike } from '../../utils/errorLike';

export interface ImageQueueProgress {
  /** 1-based index of the file currently being decoded. */
  current: number;
  /** Total number of files in the active batch. */
  total: number;
}

export interface ImageBatchFailure {
  fileName: string;
  reason: string;
}

export interface ImageBatchSummary {
  total: number;
  succeeded: number;
  failed: ImageBatchFailure[];
}

interface UseImageScanOptions {
  /** The scan session's image decoder. */
  scanFile: ReturnType<typeof useQrScanner>['scanFile'];
  /** Called with the text of a code found in a single image (opens result sheet). */
  onFound: (text: string) => void;
  /** Called with each code found during a multi-image batch (records without opening sheet). */
  onBatchFound?: (text: string) => void;
  /** Called when a multi-image batch finishes decoding all files. */
  onBatchComplete?: (summary: ImageBatchSummary) => void;
  /** Called as any image scan starts, so a camera result still waiting cannot cover it (#1296). */
  onStart: () => void;
  /** Called when an image arrives by paste or drop, so image mode shows its errors. */
  onShowImageMode: () => void;
  /** Called when decoding an image begins (for the live announcement). */
  onReading: (current?: number, total?: number) => void;
  /** Called when an in-flight image decode or batch is cancelled by the user. */
  onCancel?: () => void;
}

/** Formats a summary alert listing per-file failures without aborting the batch. */
function formatBatchFailureAlert(total: number, failed: readonly ImageBatchFailure[]): string {
  const details = failed.map((item) => `${item.fileName}: ${item.reason}`).join('; ');
  return `Could not read ${failed.length} of ${total} images (${details}).`;
}

/**
 * Image input for the scanner (#1603): chosen files, pasted and dropped images, and the clipboard
 * button. Supports single images and sequential multi-image queues under one batch operation ID.
 * Each new batch retires the scan still running, so it cannot overwrite this one (#1588).
 * @returns The image scan state and its entry points.
 */
export function useImageScan({
  scanFile,
  onFound,
  onBatchFound,
  onBatchComplete,
  onStart,
  onShowImageMode,
  onReading,
  onCancel,
}: UseImageScanOptions) {
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileProcessing, setFileProcessing] = useState(false);
  const [queueProgress, setQueueProgress] = useState<ImageQueueProgress | null>(null);
  const [batchSummary, setBatchSummary] = useState<ImageBatchSummary | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  // Each image input (file pick, drop, paste, clipboard button) is one operation. It owns the
  // clipboard read, the item lookup and the decode (or sequential batch). Starting another input,
  // reset or unmount retires it (#1704): clipboard promises cannot be cancelled, so every later step checks it.
  const operationRef = useRef(0);

  /**
   * Retires the current input operation and aborts its decode.
   * @returns The new operation's id.
   */
  const retire = () => {
    operationRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    return operationRef.current;
  };
  const isCurrent = (operation: number) => operationRef.current === operation;

  // Retire the image operation when the scanner closes.
  useEffect(
    () => () => {
      operationRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
    },
    []
  );

  /** Decodes a single image for an operation that is still current. */
  const decode = async (file: File, operation: number) => {
    const controller = new AbortController();
    controllerRef.current = controller;

    setFileError(null);
    setBatchSummary(null);
    setQueueProgress({ current: 1, total: 1 });
    setFileProcessing(true);
    onReading(1, 1);

    try {
      const scanned = await scanFile(file, { signal: controller.signal });
      if (controller.signal.aborted || !isCurrent(operation)) return;
      if (scanned.status === 'pass' && scanned.data) {
        onFound(scanned.data);
      } else if (scanned.error) {
        setFileError(scanned.error);
      }
    } catch (err) {
      const isAbort = isErrorLike(err) && err.name === 'AbortError';
      if (!controller.signal.aborted && !isAbort && isCurrent(operation)) {
        setFileError((isErrorLike(err) && err.message) || 'Failed to parse file.');
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setFileProcessing(false);
        setQueueProgress(null);
      }
    }
  };

  /** Decodes multiple images sequentially under a single batch operation ID. */
  const decodeBatch = async (files: readonly File[], operation: number) => {
    setFileError(null);
    setBatchSummary(null);
    setFileProcessing(true);

    let succeeded = 0;
    const failed: ImageBatchFailure[] = [];
    const total = files.length;

    try {
      for (let i = 0; i < total; i++) {
        if (!isCurrent(operation)) return;
        const file = files[i];
        const current = i + 1;
        setQueueProgress({ current, total });
        onReading(current, total);

        if (file.type && !file.type.startsWith('image/')) {
          failed.push({ fileName: file.name, reason: 'Not an image file.' });
          continue;
        }

        const controller = new AbortController();
        controllerRef.current = controller;

        try {
          const scanned = await scanFile(file, { signal: controller.signal });
          if (controller.signal.aborted || !isCurrent(operation)) return;
          if (scanned.status === 'pass' && scanned.data) {
            succeeded += 1;
            (onBatchFound ?? onFound)(scanned.data);
          } else {
            failed.push({ fileName: file.name, reason: scanned.error || 'No QR code found.' });
          }
        } catch (err) {
          const isAbort = isErrorLike(err) && err.name === 'AbortError';
          if (controller.signal.aborted || isAbort || !isCurrent(operation)) return;
          failed.push({
            fileName: file.name,
            reason: (isErrorLike(err) && err.message) || 'Failed to parse file.',
          });
        } finally {
          if (controllerRef.current === controller) {
            controllerRef.current = null;
          }
        }
      }

      if (!isCurrent(operation)) return;
      const summary: ImageBatchSummary = { total, succeeded, failed };
      setBatchSummary(summary);
      if (failed.length > 0) {
        setFileError(formatBatchFailureAlert(total, failed));
      }
      onBatchComplete?.(summary);
    } finally {
      if (isCurrent(operation)) {
        setFileProcessing(false);
        setQueueProgress(null);
      }
    }
  };

  // Client-side QR decoding using the unified deep module scanFile method.
  const processFile = async (file: File) => {
    onStart();
    await decode(file, retire());
  };

  const processFiles = async (files: readonly File[]) => {
    if (files.length === 0) return;
    onStart();
    const operation = retire();
    if (files.length === 1) {
      await decode(files[0], operation);
      return;
    }
    await decodeBatch(files, operation);
  };

  /** Retires any running scan and shows image mode for an image that arrived by paste or drop. */
  const beginIncoming = () => {
    onStart();
    const operation = retire();
    setFileProcessing(false);
    setQueueProgress(null);
    setBatchSummary(null);
    onShowImageMode();
    return operation;
  };

  /** Scans an image that arrived by paste or drop. */
  const scanImage = (file: File | undefined) => {
    const operation = beginIncoming();
    if (!file || !file.type.startsWith('image/')) {
      setFileError('Please drop an image file.');
      return;
    }
    void decode(file, operation);
  };

  /** Scans one or more images that arrived by drag-and-drop. */
  const scanImages = (files: readonly File[]) => {
    if (files.length <= 1) {
      scanImage(files[0]);
      return;
    }
    const operation = beginIncoming();
    void decodeBatch(files, operation);
  };

  const scanImageRef = useRef(scanImage);
  useEffect(() => {
    scanImageRef.current = scanImage;
  });

  // Ctrl/Cmd+V anywhere on the page pastes a screenshot while the scanner is open.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const image = [...(event.clipboardData?.files ?? [])].find((file) => file.type.startsWith('image/'));
      if (!image) return;
      event.preventDefault();
      scanImageRef.current(image);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  const pasteFromClipboard = async () => {
    const operation = beginIncoming();
    setFileError(null);
    try {
      const items = await navigator.clipboard.read();
      if (!isCurrent(operation)) return;
      for (const item of items) {
        const type = item.types.find((candidate) => candidate.startsWith('image/'));
        if (type) {
          const blob = await item.getType(type);
          if (!isCurrent(operation)) return;
          onStart();
          void decode(new File([blob], 'pasted-image', { type }), operation);
          return;
        }
      }
      setFileError('The clipboard has no image. Copy a screenshot of a QR code, then try again.');
    } catch {
      if (!isCurrent(operation)) return;
      setFileError('The browser did not allow reading the clipboard. Press Ctrl+V or ⌘V to paste instead.');
    }
  };

  /** Cancels an in-flight image decode or batch, keeping any scans already recorded. */
  const cancel = () => {
    retire();
    setFileProcessing(false);
    setQueueProgress(null);
    onCancel?.();
  };

  /** Stops any image scan and clears its message (switching input, scanning another). */
  const reset = () => {
    retire();
    setFileError(null);
    setFileProcessing(false);
    setQueueProgress(null);
    setBatchSummary(null);
  };

  return {
    fileError,
    setFileError,
    fileProcessing,
    queueProgress,
    batchSummary,
    processFile,
    processFiles,
    scanImage,
    scanImages,
    pasteFromClipboard,
    cancel,
    reset,
  };
}

/** Whether the async clipboard can read images here (`navigator.clipboard.read`). */
export const canReadClipboardImages = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function';
