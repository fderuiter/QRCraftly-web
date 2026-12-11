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
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from '../../../../tests/utils/axe';
import { VideoPanel, type VideoPanelProps } from './VideoPanel';

/** A drop zone with no file dragged over it. */
const drop = () =>
  ({ isDragging: false, dropProps: {}, browseProps: { role: 'button', tabIndex: 0 }, inputProps: { type: 'file' }, inputRef: createRef<HTMLInputElement>() }) as unknown as VideoPanelProps['drop'];

describe('VideoPanel', () => {
  it('shows only the dropzone while idle, then file info, Replace Video, and Clear once a video is loaded', async () => {
    const onClear = vi.fn();
    const { container, rerender } = render(<VideoPanel videoFile={null} drop={drop()} canClear={false} onClear={onClear} />);
    expect(screen.getByTestId('sidebar-dropzone')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select Video File' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Replace Video' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear transfer progress' })).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    rerender(<VideoPanel videoFile={new File(['mp4'], 'clip.mp4', { type: 'video/mp4' })} drop={drop()} canClear onClear={onClear} />);
    expect(screen.getByText('clip.mp4')).toBeInTheDocument();
    expect(screen.getByText('3 B')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replace Video' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select Video File' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear transfer progress' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();
  });
});
