import React, { useId, useRef } from 'react';
import { Copy, FileImage, RefreshCw, Upload } from 'lucide-react';
import { Button } from '../ui/Button';
import { Disclosure } from '../ui/Disclosure';
import { useRestoreFocus } from '@/hooks/useRestoreFocus';
import type { ImageBatchSummary, ImageQueueProgress } from './useImageScan';

interface ImageScanPanelProps {
  /** Highlights the panel while an image is dragged over the scanner. */
  dragging: boolean;
  fileError: string | null;
  fileProcessing: boolean;
  queueProgress?: ImageQueueProgress | null;
  batchSummary?: ImageBatchSummary | null;
  /** Whether "Paste image" can read the clipboard here. */
  canPaste: boolean;
  onFiles: (files: File[]) => void;
  onPaste: () => void;
  /** Cancels an active image decode or multi-image batch. */
  onCancel?: () => void;
}

/**
 * Image mode of the scanner (#1603): choose, paste or drop one or more photos or screenshots,
 * with live queue progress, completion summary, and per-file errors.
 */
export function ImageScanPanel({
  dragging,
  fileError,
  fileProcessing,
  queueProgress,
  batchSummary,
  canPaste,
  onFiles,
  onPaste,
  onCancel,
}: ImageScanPanelProps) {
  const ids = useId();
  const fileErrorId = `${ids}-file-error`;
  const imageTitleId = `${ids}-image-title`;
  const imageHelpId = `${ids}-image-help`;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chooseImageButtonRef = useRef<HTMLButtonElement | null>(null);

  useRestoreFocus(chooseImageButtonRef, !fileProcessing);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) {
      onFiles(files);
      e.target.value = '';
    }
  };

  const progressText =
    queueProgress && queueProgress.total > 1
      ? `Processing image ${queueProgress.current} of ${queueProgress.total}...`
      : 'Processing file...';

  const hasBatchFailures = Boolean(!fileProcessing && batchSummary && batchSummary.failed.length > 0 && fileError);
  const hasErrorAlert = Boolean(hasBatchFailures || fileError);

  return (
    <section
      aria-labelledby={imageTitleId}
      aria-describedby={imageHelpId}
      className={`flex min-h-72 w-full flex-col items-center justify-center gap-3 border-2 border-dashed p-6 text-center ${
        dragging ? 'border-accent bg-accent-soft' : 'border-line bg-surface-sunken'
      }`}
    >
      <input
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        ref={fileInputRef}
        onChange={handleFileChange}
        aria-label="Upload QR code image file"
      />
      <FileImage className="size-10 text-fg-muted" aria-hidden="true" />
      <h3 id={imageTitleId} className="text-base font-semibold text-fg">
        Scan from an image
      </h3>
      <p id={imageHelpId} className="max-w-sm text-sm text-fg-muted">
        Choose one or more photos or screenshots, paste with Ctrl+V or ⌘V, or drop them anywhere on the scanner. Nothing leaves this device.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          ref={chooseImageButtonRef}
          variant="primary"
          onClick={() => fileInputRef.current?.click()}
          aria-describedby={hasErrorAlert ? fileErrorId : undefined}
        >
          <Upload className="size-4" aria-hidden="true" />
          Choose image
        </Button>
        {canPaste && (
          <Button variant="secondary" onClick={onPaste}>
            <Copy className="size-4" aria-hidden="true" />
            Paste image
          </Button>
        )}
      </div>
      {fileProcessing && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <p className="flex items-center gap-2 text-sm font-medium text-fg-soft">
            <RefreshCw className="size-4 text-accent motion-safe:animate-spin" aria-hidden="true" />
            {progressText}
          </p>
          {onCancel && (
            <Button variant="outline" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      )}
      {!fileProcessing && batchSummary && (
        <p className="w-full max-w-md rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm font-medium text-fg" data-testid="image-batch-summary">
          {batchSummary.succeeded > 0
            ? `Decoded ${batchSummary.succeeded} of ${batchSummary.total} images. Review results in Recent scans below.`
            : `Decoded 0 of ${batchSummary.total} images. No QR codes were found.`}
        </p>
      )}
      {hasBatchFailures && batchSummary ? (
        <div
          id={fileErrorId}
          role="alert"
          className="w-full max-w-md rounded-xl border border-danger-line bg-danger-soft p-3.5 text-left text-danger"
          data-testid="image-batch-failures"
        >
          <p className="text-sm font-semibold text-danger">
            Could not read {batchSummary.failed.length} of {batchSummary.total} images
          </p>
          <Disclosure
            className="mt-2"
            summary={`Failed files (${batchSummary.failed.length})`}
            summaryClassName="text-xs font-semibold text-danger"
          >
            <ul className="mt-2 max-h-60 divide-y divide-danger-line overflow-y-auto border-t border-danger-line">
              {batchSummary.failed.map((item, index) => (
                <li key={`${item.fileName}-${index}`} className="py-2 first:pt-2 last:pb-0.5">
                  <p className="text-xs font-semibold break-all text-danger">{item.fileName}</p>
                  <p className="mt-0.5 text-xs text-fg-soft">{item.reason}</p>
                </li>
              ))}
            </ul>
          </Disclosure>
        </div>
      ) : (
        fileError && (
          <p id={fileErrorId} role="alert" className="max-w-md rounded-lg bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
            {fileError}
          </p>
        )
      )}
    </section>
  );
}
