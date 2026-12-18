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
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from '../../../../tests/utils/axe';
import { SendControls, type SendControlsProps } from './SendControls';

/** Renders the controls with spy handlers. */
function renderControls(overrides: Partial<SendControlsProps> = {}) {
  const props: SendControlsProps = {
    running: false,
    paused: false,
    checking: false,
    hidden: false,
    describedBy: undefined,
    onStart: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onStop: vi.fn(),
    ...overrides,
  };
  return { ...render(<SendControls {...props} />), props };
}

describe('SendControls', () => {
  it('offers Start before a stream, and waits while the first frame is checked', async () => {
    const { container, props, rerender } = renderControls({ describedBy: 'notice' });
    const start = screen.getByRole('button', { name: 'Start transfer' });
    expect(start).toHaveAccessibleName('Start transfer');
    expect(start).toHaveAttribute('aria-describedby', 'notice');
    fireEvent.click(start);
    expect(props.onStart).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();

    rerender(<SendControls {...props} checking />);
    expect(screen.getByRole('button', { name: 'Checking QR…' })).toBeDisabled();
    expect(screen.getByText('Checking QR…')).toBeInTheDocument();
  });

  it('pauses, resumes and stops a running stream', async () => {
    const { container, props, rerender } = renderControls({ running: true });
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(props.onPause).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-keyshortcuts', 'Escape');
    expect(await axe(container)).toHaveNoViolations();

    rerender(<SendControls {...props} paused />);
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(props.onResume).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transfer' }));
    expect(props.onStop).toHaveBeenCalledTimes(1);
  });

  it('pauses on Escape only while a stream plays, and lets the key go on unmount', () => {
    const { props, rerender, unmount } = renderControls({ running: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onPause).toHaveBeenCalledTimes(1);

    rerender(<SendControls {...props} paused />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onPause).toHaveBeenCalledTimes(1);

    rerender(<SendControls {...props} />);
    unmount();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onPause).toHaveBeenCalledTimes(1);
  });

  it('stays in the page but hidden until a file is chosen', () => {
    const { container } = renderControls({ hidden: true });
    expect(container.firstElementChild).toHaveClass('hidden');
  });

  it('supports compact header-row layout while keeping Escape pause active', async () => {
    const { container, props } = renderControls({ running: true, compact: true });
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop transfer' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onPause).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('restores focus to Pause when starting a transfer and back to Start transfer when stopping', () => {
    const { props, rerender } = renderControls({ running: false });
    const startButton = screen.getByRole('button', { name: 'Start transfer' });
    startButton.focus();
    expect(document.activeElement).toBe(startButton);

    rerender(<SendControls {...props} running />);
    const pauseButton = screen.getByRole('button', { name: 'Pause' });
    expect(document.activeElement).toBe(pauseButton);

    const stopButton = screen.getByRole('button', { name: 'Stop transfer' });
    stopButton.focus();
    expect(document.activeElement).toBe(stopButton);

    rerender(<SendControls {...props} running={false} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start transfer' }));
  });

  it('restores focus to Start transfer when reduced-motion confirmation closes', () => {
    const { props, rerender } = renderControls({ running: false, confirming: true });
    document.body.focus();

    rerender(<SendControls {...props} running={false} confirming={false} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start transfer' }));
  });
});
