import React, { useId, useRef } from 'react';
import { Copy, FileImage, RefreshCw, Upload } from 'lucide-react';
import { Button } from '../ui/Button';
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
}: ImageScanPanelProps) {
  const ids = useId();
  const fileErrorId = `${ids}-file-error`;
  const imageTitleId = `${ids}-image-title`;
  const imageHelpId = `${ids}-image-help`;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  return (
    <section
      aria-labelledby={imageTitleId}
      aria-describedby={imageHelpId}
      className={`flex size-full flex-col items-center justify-center gap-3 border-2 border-dashed p-6 text-center ${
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
        <Button variant="primary" onClick={() => fileInputRef.current?.click()} aria-describedby={fileError ? fileErrorId : undefined}>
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
        <p className="flex items-center gap-2 text-sm font-medium text-fg-soft">
          <RefreshCw className="size-4 text-accent motion-safe:animate-spin" aria-hidden="true" />
          {progressText}
        </p>
      )}
      {!fileProcessing && batchSummary && (
        <p className="max-w-sm rounded-lg border border-line bg-surface px-3 py-2 text-sm font-medium text-fg" data-testid="image-batch-summary">
          Decoded {batchSummary.succeeded} of {batchSummary.total} images. Review results in Recent scans below.
        </p>
      )}
      {fileError && (
        <p id={fileErrorId} role="alert" className="max-w-md rounded-lg bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">
          {fileError}
        </p>
      )}
    </section>
  );
}
