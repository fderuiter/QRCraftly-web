/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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

import React, { useCallback, useRef } from 'react';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { RangeInput } from '../ui/RangeInput';
import { SegmentedControl } from '../ui/SegmentedControl';
import { type QRConfig, QRErrorCorrectionLevel, type MosaicMode } from '@/packages/core/types';
import { Grid3x3, LayoutGrid, Upload, X } from 'lucide-react';
import { useFileDrop } from '../../hooks/useFileDrop';
import { useImageUpload } from '../../hooks/useImageUpload';
import { useRestoreFocus } from '../../hooks/useRestoreFocus';
import { IMAGE_UPLOAD_LIMITS } from '@/packages/core/security';
import { combineIds } from '../../utils/a11y';
import { DEFAULT_MOSAIC_OPTIONS } from '@/packages/qr-matrix/mosaic';

/**
 * Props for the MosaicControls component.
 */
interface MosaicControlsProps {
  /** The current QR code configuration. */
  config: QRConfig;
  /** Callback to update the configuration. */
  onChange: (updates: Partial<QRConfig>) => void;
}

const ACCEPT_FORMATS = IMAGE_UPLOAD_LIMITS.SUPPORTED_IMAGE_FORMATS.join(',');

const MOSAIC_MODES: { id: MosaicMode; label: string; hint: string; icon: typeof Grid3x3 }[] = [
  { id: 'halftone', label: 'Halftone', hint: 'More image detail', icon: Grid3x3 },
  { id: 'tiles', label: 'Tiles', hint: 'Bolder, scans further', icon: LayoutGrid },
];

/**
 * Controls for Mosaic QR (ADR 0019): tiles an uploaded design into the QR modules while
 * every module keeps its dark or light value. The image is processed on this device only.
 * @param props - The component props.
 * @param props.config - The current configuration.
 * @param props.onChange - Callback to update configuration.
 * @returns The MosaicControls component.
 */
export const MosaicControls: React.FC<MosaicControlsProps> = ({ config, onChange }) => {
  const uploadButtonRef = useRef<HTMLButtonElement>(null);
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const { error, handleFile, setError } = useImageUpload();
  const mode = config.mosaicMode ?? DEFAULT_MOSAIC_OPTIONS.mode;
  const contrast = config.mosaicContrast ?? DEFAULT_MOSAIC_OPTIONS.contrast;
  const hasImage = Boolean(config.mosaicImageUrl);

  const onMosaicFiles = useCallback(
    (files: File[]) => {
      // High error correction leaves the most room for the logo and for print damage.
      handleFile(files[0], (dataUrl) => onChange({ mosaicImageUrl: dataUrl, errorCorrectionLevel: QRErrorCorrectionLevel.H }));
    },
    [handleFile, onChange]
  );

  const { isDragging, inputRef: fileInputRef, dropProps, inputProps } = useFileDrop({
    accept: ACCEPT_FORMATS,
    onFiles: onMosaicFiles,
  });

  useRestoreFocus(removeButtonRef, hasImage, { fromRef: fileInputRef });
  useRestoreFocus(uploadButtonRef, !hasImage, { fromRef: fileInputRef });

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h4 className="text-sm font-semibold text-fg-soft">Mosaic</h4>
        {config.mosaicImageUrl && (
          <Button
            ref={removeButtonRef}
            variant="error"
            size="xs"
            onClick={() => { onChange({ mosaicImageUrl: null }); setError(null); }}
            aria-label="Remove mosaic image"
          >
            <X className="size-3.5" aria-hidden="true" /> Remove
          </Button>
        )}
      </div>

      {!config.mosaicImageUrl ? (
        <Button
          ref={uploadButtonRef}
          id="mosaic-upload-button"
          variant="dropzone"
          data-dragover={isDragging || undefined}
          onClick={() => fileInputRef.current?.click()}
          {...dropProps}
          aria-describedby={combineIds('mosaic-upload-help', error && 'mosaic-upload-error')}
        >
          <Upload className="mb-2 size-5" aria-hidden="true" />
          <span className="text-sm font-medium">Upload mosaic design</span>
          <span id="mosaic-upload-help" className="mt-1 text-xs text-fg-muted">
            Tiles your image into the code. It stays on this device.
          </span>
          {error && <span id="mosaic-upload-error" role="alert" className="mt-2 text-xs text-danger">{error}</span>}
        </Button>
      ) : (
        <div
          {...dropProps}
          data-dragover={isDragging || undefined}
          className="rounded-xl transition-colors data-dragover:ring-2 data-dragover:ring-accent"
        >
          <Card variant="control" className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center gap-4">
                <img src={config.mosaicImageUrl} alt="Mosaic design" width={48} height={48} className="size-12 rounded-md border border-line object-cover shadow-sm" />
                <p className="flex-1 text-xs text-fg-muted">
                  Error correction is set to High. Check the scan badge before you print.
                </p>
              </div>
              {error && <p id="mosaic-upload-error" role="alert" className="text-xs text-danger">{error}</p>}
            </div>

            <div>
              <span id="mosaic-layout-label" className="mb-2 block text-xs font-medium text-fg-muted">
                Mosaic Layout
              </span>
              <SegmentedControl<MosaicMode>
                appearance="tiles"
                kind="radiogroup"
                labelledBy="mosaic-layout-label"
                className="grid-cols-2"
                value={mode}
                onChange={(mosaicMode) => onChange({ mosaicMode })}
                options={MOSAIC_MODES.map((option) => ({
                  value: option.id,
                  label: (
                    <>
                      <option.icon className="size-4" aria-hidden="true" />
                      <span className="font-medium">{option.label}</span>
                      <span className="text-xs">{option.hint}</span>
                    </>
                  ),
                }))}
              />
            </div>

            <RangeInput
              id="mosaic-contrast"
              label="Scan Contrast"
              min={0}
              max={1}
              step={0.05}
              value={contrast}
              onChange={(val) => onChange({ mosaicContrast: val })}
              formatValue={(val) => `${Math.round(val * 100)}%`}
            />
          </Card>
        </div>
      )}
      <input
        id="mosaic-file-input"
        ref={fileInputRef}
        {...inputProps}
        className="hidden"
        aria-label="Upload mosaic design"
      />
    </div>
  );
};
