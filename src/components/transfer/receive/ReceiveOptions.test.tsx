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

import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe } from '../../../../tests/utils/axe';
import { ReceiveOptions } from './ReceiveOptions';

function renderReceiveOptions(feedbackActive = true, overrides: Partial<Parameters<typeof ReceiveOptions>[0]> = {}) {
  const feedbackCanvasRef = createRef<HTMLCanvasElement>();
  return render(
    <div>
      <button type="button">Outside control</button>
      <ReceiveOptions
        soundOn={false}
        onSoundChange={vi.fn()}
        multiCode={true}
        onMultiCodeChange={vi.fn()}
        camera={null}
        layerHint={null}
        steerSender={true}
        onSteerSenderChange={vi.fn()}
        feedbackActive={feedbackActive}
        feedbackCanvasRef={feedbackCanvasRef}
        {...overrides}
      />
    </div>,
  );
}

describe('ReceiveOptions Advanced accordion', () => {
  it('starts collapsed while keeping chime toggle, active layer hint, and feedback code visible', async () => {
    const user = userEvent.setup();
    const { container } = renderReceiveOptions(true, {
      multiCode: true,
      layerHint: 'Reading fast layer',
      steerSender: true,
    });

    expect(screen.getByLabelText('Play a chime when the file arrives')).toBeVisible();

    const advancedButton = screen.getByRole('button', { name: 'Advanced' });
    expect(advancedButton).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByLabelText('Read several codes per frame (preview)')).not.toBeVisible();
    expect(screen.getByLabelText('Help the sender pick its speed (preview)')).not.toBeVisible();

    // Active status hint and feedback code stay visible while Advanced is collapsed.
    expect(screen.getByTestId('layer-hint')).toBeVisible();
    expect(screen.getByTestId('layer-hint')).toHaveTextContent('Reading fast layer');
    expect(screen.getByTestId('feedback-code')).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(advancedButton);
    expect(advancedButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Read several codes per frame (preview)')).toBeVisible();
    expect(screen.getByLabelText('Help the sender pick its speed (preview)')).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('keeps layer-hint permanently mounted on initial load even when multiCode is off and updates text in place', () => {
    const feedbackCanvasRef = createRef<HTMLCanvasElement>();
    const { rerender } = render(
      <ReceiveOptions
        soundOn={false}
        onSoundChange={vi.fn()}
        multiCode={false}
        onMultiCodeChange={vi.fn()}
        camera={null}
        layerHint={null}
        steerSender={false}
        onSteerSenderChange={vi.fn()}
        feedbackActive={false}
        feedbackCanvasRef={feedbackCanvasRef}
      />,
    );

    const layerHintNode = screen.getByTestId('layer-hint');
    expect(layerHintNode).toHaveAttribute('role', 'status');
    expect(layerHintNode).toHaveAttribute('aria-live', 'polite');
    expect(layerHintNode).toBeEmptyDOMElement();

    rerender(
      <ReceiveOptions
        soundOn={false}
        onSoundChange={vi.fn()}
        multiCode
        onMultiCodeChange={vi.fn()}
        camera={null}
        layerHint="Reading balanced layer"
        steerSender={false}
        onSteerSenderChange={vi.fn()}
        feedbackActive={false}
        feedbackCanvasRef={feedbackCanvasRef}
      />,
    );

    expect(screen.getByTestId('layer-hint')).toBe(layerHintNode);
    expect(layerHintNode).toHaveTextContent('Reading balanced layer');
    expect(layerHintNode).toBeVisible();
  });
});

describe('ReceiveOptions feedback overlay', () => {
  it('does not render the feedback overlay when feedbackActive is false', () => {
    renderReceiveOptions(false);
    expect(screen.queryByTestId('feedback-overlay')).not.toBeInTheDocument();
    expect(screen.queryByTestId('feedback-code')).not.toBeInTheDocument();
  });

  it('marks the expanded overlay with data-bottom-overlay and toggles via button', async () => {
    const user = userEvent.setup();
    const { container } = renderReceiveOptions(true);

    const overlay = screen.getByTestId('feedback-overlay');
    const canvas = screen.getByTestId('feedback-code');
    expect(overlay).toHaveAttribute('data-bottom-overlay');
    expect(canvas).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();

    const hideBtn = screen.getByRole('button', { name: 'Hide feedback code' });
    expect(hideBtn).toHaveAttribute('aria-expanded', 'true');
    await user.click(hideBtn);

    expect(overlay).not.toHaveAttribute('data-bottom-overlay');
    expect(canvas).not.toBeVisible();

    const showBtn = screen.getByRole('button', { name: 'Show feedback code' });
    expect(showBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(showBtn);

    expect(overlay).toHaveAttribute('data-bottom-overlay');
    expect(canvas).toBeVisible();
  });

  it('collapses on Escape without moving keyboard focus from another control', async () => {
    const user = userEvent.setup();
    renderReceiveOptions(true);

    const outsideButton = screen.getByRole('button', { name: 'Outside control' });
    outsideButton.focus();
    expect(outsideButton).toHaveFocus();

    const overlay = screen.getByTestId('feedback-overlay');
    const canvas = screen.getByTestId('feedback-code');
    expect(overlay).toHaveAttribute('data-bottom-overlay');
    expect(canvas).toBeVisible();

    await user.keyboard('{Escape}');

    expect(overlay).not.toHaveAttribute('data-bottom-overlay');
    expect(canvas).not.toBeVisible();
    expect(outsideButton).toHaveFocus();
  });
});
