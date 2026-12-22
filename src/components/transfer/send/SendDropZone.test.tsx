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

// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TILE_CANVAS_CHROME_REM } from '@/packages/optical-transfer';
import { axe } from '../../../../tests/utils/axe';
import { DevSimulateButton } from './DevSimulateButton';
import { SendDropZone, type SendDropZoneProps } from './SendDropZone';
import { SendPreview } from './SendPreview';
import { SendStatus } from './SendStatus';

const base: SendDropZoneProps = {
  dropProps: {},
  isDragging: false,
  inputRef: { current: null },
  disabled: false,
  selectedLabel: '',
  selectedSize: null,
  several: false,
  folderSupported: false,
  onChange: vi.fn(),
};

describe('SendDropZone', () => {
  it('asks for files until some are chosen, then names them', async () => {
    const { container, rerender } = render(<SendDropZone {...base} />);
    expect(screen.getByRole('button', { name: 'Choose files or drag & drop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send a folder' })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    rerender(<SendDropZone {...base} selectedLabel="2 files" selectedSize={2048} several folderSupported />);
    expect(screen.getByRole('button', { name: '2 files Drop or browse to add more files' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a folder' })).toBeInTheDocument();
    expect(screen.getByText('Files:')).toBeInTheDocument();
    expect(screen.getAllByText('2 files')).toHaveLength(2);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('keeps the hidden file input outside the dropzone button', () => {
    render(<SendDropZone {...base} />);
    const input = screen.getByLabelText('Choose a file to send');
    expect(input.closest('button')).toBeNull();
  });

  it('is reachable via Tab and opens the file picker on Enter, Space, and click', async () => {
    const user = userEvent.setup();
    render(<SendDropZone {...base} />);
    const button = screen.getByRole('button', { name: 'Choose files or drag & drop' });
    const input = screen.getByLabelText('Choose a file to send');
    const click = vi.spyOn(input, 'click');

    await user.tab();
    expect(button).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalledTimes(1);

    await user.keyboard(' ');
    expect(click).toHaveBeenCalledTimes(2);

    await user.click(button);
    expect(click).toHaveBeenCalledTimes(3);
  });

  it('calls onBrowse when provided', async () => {
    const user = userEvent.setup();
    const onBrowse = vi.fn();
    render(<SendDropZone {...base} onBrowse={onBrowse} />);
    const button = screen.getByRole('button', { name: 'Choose files or drag & drop' });

    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onBrowse).toHaveBeenCalledTimes(1);
  });

  it('marks the dropzone with data-dragover while dragging', () => {
    const { rerender } = render(<SendDropZone {...base} isDragging={false} />);
    const button = screen.getByRole('button', { name: 'Choose files or drag & drop' });
    expect(button).not.toHaveAttribute('data-dragover');

    rerender(<SendDropZone {...base} isDragging />);
    expect(button).toHaveAttribute('data-dragover', 'true');
  });

  it('offers a folder where the browser can pick one, and locks while a stream runs', async () => {
    const user = userEvent.setup();
    render(<SendDropZone {...base} folderSupported disabled />);
    const dropzoneButton = screen.getByRole('button', { name: 'Choose files or drag & drop' });
    const fileInput = screen.getByLabelText('Choose a file to send');
    const click = vi.spyOn(fileInput, 'click');

    expect(dropzoneButton).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send a folder' })).toBeDisabled();
    expect(fileInput).toBeDisabled();
    expect(screen.getByLabelText('Choose a folder to send')).toHaveAttribute('webkitdirectory');

    await user.tab();
    expect(dropzoneButton).not.toHaveFocus();
    await user.click(dropzoneButton);
    expect(click).not.toHaveBeenCalled();
  });

  it('opens the folder picker from its button', () => {
    render(<SendDropZone {...base} folderSupported />);
    const folder = screen.getByLabelText('Choose a folder to send');
    const click = vi.spyOn(folder, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Send a folder' }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('lists selected files inline with sizes, per-file removal, Clear all, and keyboard focus preservation', async () => {
    const user = userEvent.setup();
    const initialFiles = [
      new File(['a'.repeat(2200)], 'alpha.txt', { type: 'text/plain' }),
      new File(['b'.repeat(4700)], 'beta.txt', { type: 'text/plain' }),
      new File(['c'.repeat(7100)], 'gamma.txt', { type: 'text/plain' }),
    ];

    function StatefulDropZone({ disabled = false }: { disabled?: boolean }) {
      const [files, setFiles] = React.useState<File[]>(initialFiles);
      const totalSize = files.reduce((sum, file) => sum + file.size, 0);
      const label = files.length > 1 ? `${files.length} files` : (files[0]?.name ?? '');
      return (
        <SendDropZone
          {...base}
          disabled={disabled}
          selectedFiles={files}
          selectedLabel={label}
          selectedSize={files.length > 0 ? totalSize : null}
          several={files.length > 1}
          onRemoveFile={(index) => setFiles((prev) => prev.filter((_, i) => i !== index))}
          onClearFiles={() => setFiles([])}
        />
      );
    }

    const { container } = render(<StatefulDropZone />);
    expect(screen.getByRole('list', { name: 'Selected files' })).toBeInTheDocument();
    expect(screen.getByText('alpha.txt')).toBeInTheDocument();
    expect(screen.getByText('beta.txt')).toBeInTheDocument();
    expect(screen.getByText('gamma.txt')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    // Remove first file -> focus moves to the next file's Remove button (beta.txt).
    const removeAlpha = screen.getByRole('button', { name: 'Remove alpha.txt' });
    removeAlpha.focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByText('alpha.txt')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove beta.txt' })).toHaveFocus();

    // Remove last file (gamma.txt) -> focus moves to the previous file's Remove button (beta.txt).
    const removeGamma = screen.getByRole('button', { name: 'Remove gamma.txt' });
    removeGamma.focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByText('gamma.txt')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove beta.txt' })).toHaveFocus();

    // Remove final file (beta.txt) -> list empties and focus moves to the drop zone button.
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('list', { name: 'Selected files' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose files or drag & drop' })).toHaveFocus();
  });

  it('clears all files and restores focus to the drop zone button', async () => {
    const user = userEvent.setup();
    const initialFiles = [
      new File(['a'], 'alpha.txt', { type: 'text/plain' }),
      new File(['b'], 'beta.txt', { type: 'text/plain' }),
    ];

    function StatefulDropZone() {
      const [files, setFiles] = React.useState<File[]>(initialFiles);
      const totalSize = files.reduce((sum, file) => sum + file.size, 0);
      return (
        <SendDropZone
          {...base}
          selectedFiles={files}
          selectedLabel={files.length > 1 ? `${files.length} files` : (files[0]?.name ?? '')}
          selectedSize={files.length > 0 ? totalSize : null}
          several={files.length > 1}
          onRemoveFile={(index) => setFiles((prev) => prev.filter((_, i) => i !== index))}
          onClearFiles={() => setFiles([])}
        />
      );
    }

    render(<StatefulDropZone />);
    const clearAll = screen.getByRole('button', { name: 'Clear all' });
    clearAll.focus();
    await user.keyboard('{Enter}');

    expect(screen.queryByRole('list', { name: 'Selected files' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose files or drag & drop' })).toHaveFocus();
  });

  it('disables per-file removal and Clear all while locked', () => {
    const onRemoveFile = vi.fn();
    const onClearFiles = vi.fn();
    const files = [new File(['a'], 'alpha.txt', { type: 'text/plain' })];
    render(
      <SendDropZone
        {...base}
        disabled
        selectedFiles={files}
        selectedLabel="alpha.txt"
        selectedSize={1}
        onRemoveFile={onRemoveFile}
        onClearFiles={onClearFiles}
      />,
    );

    const removeBtn = screen.getByRole('button', { name: 'Remove alpha.txt' });
    const clearBtn = screen.getByRole('button', { name: 'Clear all' });
    expect(removeBtn).toBeDisabled();
    expect(clearBtn).toBeDisabled();
    fireEvent.click(removeBtn);
    fireEvent.click(clearBtn);
    expect(onRemoveFile).not.toHaveBeenCalled();
    expect(onClearFiles).not.toHaveBeenCalled();
  });
});

describe('DevSimulateButton', () => {
  it('shows only in development builds', () => {
    render(<DevSimulateButton onSimulate={vi.fn()} disabled={false} />);
    expect(screen.queryAllByRole('button', { name: /Simulate 50MB/ })).toHaveLength(import.meta.env.DEV ? 1 : 0);
  });
});

describe('SendPreview and SendStatus', () => {
  it('sweeps the canvas only while the stream plays', () => {
    const { container, rerender } = render(<SendPreview canvasRef={{ current: null }} hidden={false} tiled={false} playing />);
    expect(container.querySelector('.motion-safe\\:animate-scan-sweep')).not.toBeNull();
    rerender(<SendPreview canvasRef={{ current: null }} hidden tiled playing={false} />);
    expect(container.querySelector('.motion-safe\\:animate-scan-sweep')).toBeNull();
    expect(container.firstElementChild).toHaveClass('hidden');
  });

  it('shows the Ready placeholder and keeps the canvas mounted but hidden until active', () => {
    const { rerender } = render(
      <SendPreview
        canvasRef={{ current: null }}
        hidden={false}
        active={false}
        tiled={false}
        playing={false}
        readyContent={<p>Ready to send report.pdf (48 KB)</p>}
      />,
    );
    expect(screen.getByTestId('send-ready-placeholder')).toHaveTextContent('Ready to send report.pdf (48 KB)');
    const canvas = screen.getByRole('img', { name: 'Transfer QR code' });
    expect(canvas).toHaveClass('hidden');

    rerender(
      <SendPreview
        canvasRef={{ current: null }}
        hidden={false}
        active
        tiled={false}
        playing
        readyContent={<p>Ready to send report.pdf (48 KB)</p>}
      />,
    );
    expect(screen.queryByTestId('send-ready-placeholder')).not.toBeInTheDocument();
    expect(canvas).not.toHaveClass('hidden');
    expect(canvas.parentElement).toHaveStyle({ maxWidth: `calc(100dvh - ${TILE_CANVAS_CHROME_REM + 1}rem)` });

    rerender(
      <SendPreview
        canvasRef={{ current: null }}
        hidden={false}
        active
        tiled
        playing
        readyContent={<p>Ready to send report.pdf (48 KB)</p>}
      />,
    );
    expect(canvas.parentElement).toHaveStyle({ maxWidth: `calc(100dvh - ${TILE_CANVAS_CHROME_REM}rem)` });
  });

  it('keeps the live region present and announces a pause', () => {
    const { rerender } = render(<SendStatus showNotice={false} paused={false} />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    rerender(<SendStatus showNotice paused />);
    expect(screen.getByTestId('photosensitivity-notice')).toBeInTheDocument();
  });
});
