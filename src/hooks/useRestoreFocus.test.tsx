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

import { useRef, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRestoreFocus } from './useRestoreFocus';

function SwapHarness({ initialActive = false, useResolver = false }: { initialActive?: boolean; useResolver?: boolean }) {
  const [active, setActive] = useState(initialActive);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const replacementRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useRestoreFocus(
    useResolver ? () => replacementRef.current : replacementRef,
    active,
    { fromRef: fileInputRef }
  );
  useRestoreFocus(triggerRef, !active, { fromRef: fileInputRef });

  return (
    <div>
      <button type="button">Outside control</button>
      <input ref={fileInputRef} type="file" aria-label="Hidden file picker" />
      {!active ? (
        <button key="upload" ref={triggerRef} type="button" onClick={() => setActive(true)}>
          Upload
        </button>
      ) : (
        <button key="remove" ref={replacementRef} type="button" onClick={() => setActive(false)}>
          Remove
        </button>
      )}
    </div>
  );
}

describe('useRestoreFocus', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not steal focus on initial mount', () => {
    render(<SwapHarness initialActive={true} />);
    expect(document.activeElement).toBe(document.body);
  });

  it('moves focus to the replacement button when the active button unmounts', () => {
    render(<SwapHarness />);
    const uploadButton = screen.getByRole('button', { name: 'Upload' });
    uploadButton.focus();
    expect(uploadButton).toHaveFocus();

    fireEvent.click(uploadButton);
    const removeButton = screen.getByRole('button', { name: 'Remove' });
    expect(removeButton).toHaveFocus();

    fireEvent.click(removeButton);
    expect(screen.getByRole('button', { name: 'Upload' })).toHaveFocus();
  });

  it('supports target resolver functions', () => {
    render(<SwapHarness useResolver />);
    const uploadButton = screen.getByRole('button', { name: 'Upload' });
    uploadButton.focus();

    fireEvent.click(uploadButton);
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();
  });

  it('transfers focus when activeElement is the hidden fromRef input', () => {
    render(<SwapHarness />);
    const fileInput = screen.getByLabelText('Hidden file picker');
    fileInput.focus();
    expect(fileInput).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();
  });

  it('does not steal focus when the user already moved focus to another control', () => {
    render(<SwapHarness />);
    const outside = screen.getByRole('button', { name: 'Outside control' });
    outside.focus();
    expect(outside).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(outside).toHaveFocus();
  });

  it('retries via requestAnimationFrame only if focus dropped to document.body', () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return 42;
    });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

    const { unmount } = render(<SwapHarness />);
    const uploadButton = screen.getByRole('button', { name: 'Upload' });
    uploadButton.focus();

    fireEvent.click(uploadButton);
    const removeButton = screen.getByRole('button', { name: 'Remove' });
    expect(removeButton).toHaveFocus();
    expect(rafCallbacks).toHaveLength(1);

    // Simulate a browser dropping focus back to document.body before paint.
    removeButton.blur();
    expect(document.activeElement).toBe(document.body);
    rafCallbacks[0](0);
    expect(removeButton).toHaveFocus();

    // If the user moved focus to another element before the frame fires, do not steal it.
    const outside = screen.getByRole('button', { name: 'Outside control' });
    outside.focus();
    rafCallbacks[0](16);
    expect(outside).toHaveFocus();

    unmount();
    expect(cancelSpy).toHaveBeenCalledWith(42);
  });
});
