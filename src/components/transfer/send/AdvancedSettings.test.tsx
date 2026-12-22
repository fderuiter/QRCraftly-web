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
import { SendSettings, type SendSettingsProps } from './SendSettings';

function renderSettings(overrides: Partial<SendSettingsProps> = {}) {
  const props: SendSettingsProps = {
    locked: false,
    fps: 10,
    setFps: vi.fn(),
    density: 'balanced',
    setDensity: vi.fn(),
    outerCode: 'lt',
    setOuterCode: vi.fn(),
    multiCode: false,
    setMultiCode: vi.fn(),
    steer: false,
    setSteer: vi.fn(),
    walletCompat: false,
    setWalletCompat: vi.fn(),
    isPrivate: false,
    setIsPrivate: vi.fn(),
    fountainInfo: null,
    framesNeeded: 0,
    estimate: { frames: 12, symbolSize: 200 },
    estimatedSeconds: 2,
    selection: { count: 1, size: 1024 },
    ...overrides,
  };
  return render(<SendSettings {...props} />);
}

describe('SendSettings and AdvancedSettings BC-UR guard', () => {
  it('disables and unchecks #wallet-bcur with an inline hint when multiple files are selected', async () => {
    const { container } = renderSettings({
      walletCompat: true,
      selection: { count: 3, size: 14_000 },
    });

    fireEvent.click(screen.getByRole('button', { name: /Advanced/i }));

    const toggle = screen.getByRole('switch', { name: 'Wallet-compatible (BC-UR)' });
    expect(toggle).toBeDisabled();
    expect(toggle).not.toBeChecked();
    expect(screen.getByTestId('wallet-bcur-hint')).toHaveTextContent(
      'Not available for multiple files: BC-UR sends one file at a time.',
    );
    expect(screen.getByTestId('fountain-symbol-info')).not.toHaveTextContent(
      'A wallet-compatible stream carries fewer bytes per QR',
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it('keeps #wallet-bcur enabled for a single non-private file', () => {
    renderSettings({
      walletCompat: true,
      selection: { count: 1, size: 1024 },
    });

    fireEvent.click(screen.getByRole('button', { name: /Advanced/i }));

    const toggle = screen.getByRole('switch', { name: 'Wallet-compatible (BC-UR)' });
    expect(toggle).toBeEnabled();
    expect(toggle).toBeChecked();
  });

  it('disables the Transfer speed slider while locked and shows the locked-during-transfer note', async () => {
    const { container, rerender } = renderSettings({ locked: false, fps: 15, density: 'balanced' });
    fireEvent.click(screen.getByRole('button', { name: /Advanced/i }));

    const slider = screen.getByRole('slider', { name: 'Transfer speed' });
    expect(slider).toBeEnabled();
    expect(screen.getByTestId('fps-lock-hint')).toHaveTextContent('Locked while a transfer is running.');

    rerender(
      <SendSettings
        locked
        fps={15}
        setFps={vi.fn()}
        density="balanced"
        setDensity={vi.fn()}
        outerCode="lt"
        setOuterCode={vi.fn()}
        multiCode={false}
        setMultiCode={vi.fn()}
        steer={false}
        setSteer={vi.fn()}
        walletCompat={false}
        setWalletCompat={vi.fn()}
        isPrivate={false}
        setIsPrivate={vi.fn()}
        fountainInfo={null}
        framesNeeded={0}
        estimate={{ frames: 12, symbolSize: 200 }}
        estimatedSeconds={2}
        selection={{ count: 1, size: 1024 }}
      />,
    );

    expect(screen.getByRole('slider', { name: 'Transfer speed' })).toBeDisabled();
    expect(await axe(container)).toHaveNoViolations();
  });
});
