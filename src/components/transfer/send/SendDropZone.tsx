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

import React from 'react';
import { FileUp, FolderUp, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { formatFileSize } from '@/utils/transferSpeed';

/** `webkitdirectory` is not in React's input types; browsers that support it list the picked folder's files. */
const FOLDER_INPUT_PROPS: React.InputHTMLAttributes<HTMLInputElement> & { webkitdirectory: string } = { webkitdirectory: '' };

export interface SendDropZoneProps {
  /** Drag-and-drop handlers for the zone, from `useFileDrop`. */
  dropProps: React.HTMLAttributes<HTMLElement>;
  isDragging: boolean;
  inputRef: React.Ref<HTMLInputElement>;
  /** True while a stream starts or runs: the files cannot change. */
  disabled: boolean;
  /** What is chosen: one file's name or "N files"; empty for nothing. */
  selectedLabel: string;
  /** Bytes chosen, or null when nothing is. */
  selectedSize: number | null;
  /** Several files are chosen. */
  several: boolean;
  /** Selected files in volatile memory for inline inspection and removal. */
  selectedFiles?: File[];
  /** Removes a single file by index from the current selection. */
  onRemoveFile?: (index: number) => void;
  /** Clears all selected files. */
  onClearFiles?: () => void;
  /** The browser can pick a folder. */
  folderSupported: boolean;
  /** Opens the file picker when the drop zone button is activated. */
  onBrowse?: () => void;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  /** Shown under the folder button, such as the development-only simulate button. */
  children?: React.ReactNode;
}

/**
 * Step 1 of the send page: the drop zone and file picker, the folder picker where the browser has
 * one, and the inline list of chosen files with per-file removal and clear controls.
 * @returns The file choice section's body.
 */
export function SendDropZone({
  dropProps,
  isDragging,
  inputRef,
  disabled,
  selectedLabel,
  selectedSize,
  several,
  selectedFiles = [],
  onRemoveFile,
  onClearFiles,
  folderSupported,
  onBrowse,
  onChange,
  children,
}: SendDropZoneProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const folderInputRef = React.useRef<HTMLInputElement | null>(null);
  const dropZoneButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const removeButtonRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const pendingFocusRef = React.useRef<'dropzone' | number | null>(null);

  React.useEffect(() => {
    removeButtonRefs.current.length = selectedFiles.length;
    const pending = pendingFocusRef.current;
    if (pending === null) return;
    pendingFocusRef.current = null;

    if (pending === 'dropzone' || selectedFiles.length === 0) {
      dropZoneButtonRef.current?.focus();
      return;
    }

    const targetIndex = Math.min(pending, selectedFiles.length - 1);
    const targetButton = removeButtonRefs.current[targetIndex];
    if (targetButton) {
      targetButton.focus();
    } else {
      dropZoneButtonRef.current?.focus();
    }
  }, [selectedFiles]);

  const setFileInputRef = (node: HTMLInputElement | null) => {
    fileInputRef.current = node;
    if (typeof inputRef === 'function') {
      inputRef(node);
    } else if (inputRef) {
      inputRef.current = node;
    }
  };

  const handleBrowse = () => {
    if (onBrowse) {
      onBrowse();
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleRemoveFile = (index: number) => {
    if (disabled || !onRemoveFile) return;
    if (selectedFiles.length <= 1) {
      pendingFocusRef.current = 'dropzone';
    } else if (index < selectedFiles.length - 1) {
      pendingFocusRef.current = index;
    } else {
      pendingFocusRef.current = index - 1;
    }
    onRemoveFile(index);
  };

  const handleClearFiles = () => {
    if (disabled || !onClearFiles) return;
    pendingFocusRef.current = 'dropzone';
    onClearFiles();
  };

  const summaryHeading =
    selectedFiles.length > 0
      ? `${selectedFiles.length} ${selectedFiles.length === 1 ? 'file' : 'files'}`
      : selectedLabel;

  return (
    <>
      <div className="flex flex-col gap-3">
        <Button
          ref={dropZoneButtonRef}
          variant="dropzone"
          fullWidth
          disabled={disabled}
          data-dragover={isDragging || undefined}
          {...dropProps}
          onClick={handleBrowse}
          className={`min-h-24 min-w-0 gap-1.5 p-3! ${isDragging ? 'cursor-copy' : 'cursor-pointer'}`}
        >
          <FileUp className="size-6 text-fg-muted" aria-hidden="true" />
          <span className="max-w-full truncate text-xs font-medium text-fg-muted">
            {selectedSize !== null ? selectedLabel : 'Choose files or drag & drop'}
          </span>
          {selectedSize !== null && (
            <>
              {' '}
              <span className="text-xs text-fg-muted">Drop or browse to add more files</span>
            </>
          )}
        </Button>
        <input
          ref={setFileInputRef}
          type="file"
          className="hidden"
          aria-label="Choose a file to send"
          multiple
          onChange={onChange}
          disabled={disabled}
        />

        {folderSupported && (
          <>
            <Button variant="outline" onClick={() => folderInputRef.current?.click()} disabled={disabled} fullWidth>
              <FolderUp className="size-4" aria-hidden="true" />
              {selectedSize !== null ? 'Add a folder' : 'Send a folder'}
            </Button>
            <input
              ref={folderInputRef}
              type="file"
              className="hidden"
              aria-label="Choose a folder to send"
              onChange={onChange}
              disabled={disabled}
              {...FOLDER_INPUT_PROPS}
            />
          </>
        )}

        {children}
      </div>

      {selectedSize !== null && (
        selectedFiles.length > 0 ? (
          <div className="overflow-hidden rounded-xl border border-line-subtle bg-surface-sunken text-xs" data-testid="selected-files-card">
            <div className="flex items-center justify-between gap-2 border-b border-line-subtle px-3.5 py-2">
              <span className="font-semibold text-fg-soft">
                {summaryHeading} · {formatFileSize(selectedSize)}
              </span>
              {onClearFiles && (
                <Button variant="ghost" size="xs" disabled={disabled} onClick={handleClearFiles}>
                  Clear all
                </Button>
              )}
            </div>
            <ul aria-label="Selected files" className="max-h-40 divide-y divide-line-subtle overflow-y-auto">
              {selectedFiles.map((file, index) => (
                <li
                  key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                  className="flex items-center justify-between gap-3 px-3.5 py-2 transition-colors hover:bg-surface-hover"
                >
                  <span className="min-w-0 truncate text-sm text-fg-soft">{file.name}</span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-xs text-fg-muted">{formatFileSize(file.size)}</span>
                    {onRemoveFile && (
                      <Button
                        ref={(node) => {
                          removeButtonRefs.current[index] = node;
                        }}
                        variant="icon"
                        size="xs"
                        iconOnly
                        aria-label={`Remove ${file.name}`}
                        disabled={disabled}
                        onClick={() => handleRemoveFile(index)}
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-2 rounded-xl border border-line-subtle bg-surface-sunken p-4 text-xs">
            <div className="flex justify-between gap-3">
              <span className="text-fg-muted">{several ? 'Files:' : 'Name:'}</span>
              <span className="max-w-45 truncate font-semibold text-fg-soft">{selectedLabel}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-fg-muted">Size:</span>
              <span className="font-mono text-fg-soft">{formatFileSize(selectedSize)}</span>
            </div>
          </div>
        )
      )}
    </>
  );
}
