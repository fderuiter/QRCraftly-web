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

import { memo, type Ref } from 'react';
import { Upload } from 'lucide-react';
import type { useFileDrop } from '@/hooks/useFileDrop';
import { Button } from '@/components/ui/Button';
import { formatFileSize } from '@/utils/transferSpeed';
import { ClearProgressButton } from './ClearProgressButton';

export interface VideoPanelProps {
  videoFile: File | null;
  /** The drop zone, the click, Enter or Space to browse, and the file input, from `useFileDrop`. */
  drop: ReturnType<typeof useFileDrop>;
  /** Something was received or loaded, so Clear is offered. */
  canClear: boolean;
  onClear: () => void;
  /** Optional ref forwarded to the dropzone button for focus restoration. */
  dropzoneRef?: Ref<HTMLButtonElement>;
}

/**
 * Video mode's controls: the drop zone, the file picker and clear.
 * @returns The video controls.
 */
export const VideoPanel = memo(function VideoPanel({ videoFile, drop, canClear, onClear, dropzoneRef }: VideoPanelProps) {
  const { isDragging, dropProps, browseProps, inputProps, inputRef } = drop;
  return (
    <div className="space-y-3">
      <Button
        ref={dropzoneRef}
        variant="dropzone"
        fullWidth
        data-dragover={isDragging || undefined}
        {...dropProps}
        onClick={browseProps.onClick}
        className={`min-w-0 p-4! ${isDragging ? 'cursor-copy' : 'cursor-pointer'}`}
        data-testid="sidebar-dropzone"
      >
        <Upload className="mb-1 size-6 text-accent" aria-hidden="true" />
        <span className="max-w-full truncate text-xs font-semibold text-fg-soft">
          {videoFile ? videoFile.name : 'Drop video file here or click to browse'}
        </span>
        <span className="text-xs text-fg-muted">
          {videoFile ? formatFileSize(videoFile.size) : 'MP4, WebM, MOV, etc.'}
        </span>
      </Button>
      <input
        {...inputProps}
        ref={inputRef}
        className="hidden"
        aria-label="Choose a video file"
        data-testid="video-file-input"
      />

      {(videoFile || canClear) && (
        <div className="flex gap-2">
          {videoFile && (
            <Button
              variant="outline"
              fullWidth
              onClick={() => inputRef.current?.click()}
            >
              <Upload className="size-4" aria-hidden="true" />
              Replace Video
            </Button>
          )}
          {canClear && <ClearProgressButton onClear={onClear} />}
        </div>
      )}
    </div>
  );
});
