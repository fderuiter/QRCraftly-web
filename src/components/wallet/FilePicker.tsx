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

import { useId, useRef, useState } from 'react';
import { FileKey2 } from 'lucide-react';
import { MAX_WALLET_FILE_BYTES } from '@/packages/wallet-pass';
import { Button } from '../ui/Button';
import { Alert } from '../ui/Alert';
import { useLatestSelection } from '@/hooks/useLatestSelection';

/**
 * Default maximum size of a single wallet file, in bytes (256 KiB).
 * @publicApi
 */
export { MAX_WALLET_FILE_BYTES };

/**
 * Default maximum number of wallet files picked at once.
 * @publicApi
 */
export const MAX_WALLET_FILES = 10;

/** A file read into memory: its name and bytes. */
export interface PickedFile {
  name: string;
  bytes: Uint8Array;
}

interface FilePickerProps {
  label: string;
  hint: string;
  accept: string;
  multiple?: boolean;
  maxFileBytes?: number;
  maxFiles?: number;
  files: PickedFile[];
  onPick: (files: PickedFile[]) => void;
}

class FileTooLargeError extends Error {
  readonly fileName: string;

  constructor(fileName: string) {
    super(fileName);
    this.name = 'FileTooLargeError';
    this.fileName = fileName;
  }
}

const formatMaxBytes = (bytes: number): string => (bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} bytes`);

const formatSizeError = (fileName: string, maxFileBytes: number): string =>
  `${fileName ? `"${fileName}"` : 'That file'} is larger than ${formatMaxBytes(maxFileBytes)}, so it was not read. Choose a smaller file.`;

/** Reads every chosen file into memory, all or nothing, verifying each buffer against `maxFileBytes`. */
const readAll = (chosen: File[], maxFileBytes: number): Promise<PickedFile[]> =>
  Promise.all(
    chosen.map(async (file) => {
      const buffer = await file.arrayBuffer();
      if (buffer.byteLength > maxFileBytes) throw new FileTooLargeError(file.name);
      return { name: file.name, bytes: new Uint8Array(buffer) };
    })
  );

/**
 * A labelled "Choose file" button over a hidden file input, listing what was chosen. Only the
 * newest pick is handed on, and only once every file in it has been read, so names and bytes
 * always belong to the same pick (#1705). A pick that cannot be read or exceeds the size or count
 * limits keeps the files chosen before.
 * @param props - Component properties.
 * @param props.label - Visible label, also referenced by the button's accessible name.
 * @param props.hint - Help text under the label.
 * @param props.accept - File types the picker offers.
 * @param props.multiple - Whether several files can be chosen at once.
 * @param props.maxFileBytes - Maximum allowed size per file, in bytes.
 * @param props.maxFiles - Maximum number of files accepted in one pick.
 * @param props.files - The files chosen so far.
 * @param props.onPick - Receives a complete, current pick.
 * @returns The picker.
 */
export function FilePicker({
  label,
  hint,
  accept,
  multiple,
  maxFileBytes = MAX_WALLET_FILE_BYTES,
  maxFiles = MAX_WALLET_FILES,
  files,
  onPick,
}: FilePickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const selection = useLatestSelection();
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const buttonTextId = `${id}-button-text`;
  const summaryId = `${id}-summary`;
  return (
    <div className="space-y-1">
      <p id={labelId} className="text-sm font-medium text-fg-soft">
        {label}
      </p>
      <p id={hintId} className="text-xs text-fg-muted">
        {hint}
      </p>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-labelledby={`${buttonTextId} ${labelId}`}
          aria-describedby={hintId}
          onClick={() => input.current?.click()}
        >
          <FileKey2 className="size-4" aria-hidden="true" />
          <span id={buttonTextId}>Choose {multiple ? 'files' : 'file'}</span>
        </Button>
        <span id={summaryId} className="truncate text-xs text-fg-muted">
          {files.length ? files.map((file) => file.name).join(', ') : 'None chosen'}
        </span>
      </div>
      <input
        ref={input}
        type="file"
        aria-label={label}
        aria-hidden="true"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        tabIndex={-1}
        onChange={async (event) => {
          const chosen = Array.from(event.target.files ?? []);
          event.target.value = '';
          const isCurrent = selection.begin();
          if (chosen.length > maxFiles) {
            setError(`Choose at most ${maxFiles} ${maxFiles === 1 ? 'file' : 'files'} at once.`);
            return;
          }
          const oversized = chosen.find((file) => file.size > maxFileBytes);
          if (oversized) {
            setError(formatSizeError(oversized.name, maxFileBytes));
            return;
          }
          let picked: PickedFile[];
          try {
            picked = await readAll(chosen, maxFileBytes);
          } catch (err) {
            if (!isCurrent()) return;
            if (err instanceof FileTooLargeError) {
              setError(formatSizeError(err.fileName, maxFileBytes));
            } else {
              setError(`That file could not be read. Choose the ${multiple ? 'files' : 'file'} again.`);
            }
            return;
          }
          if (!isCurrent()) return;
          setError(null);
          onPick(picked);
        }}
      />
      {error && <Alert variant="error">{error}</Alert>}
    </div>
  );
}
