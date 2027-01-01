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

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { QRType } from '@/packages/core/types';
import { Modal } from '../ui/Modal';
import { ToastProvider } from '../ui/Toast';
import GooglePassPanel from './GooglePassPanel';

const build = vi.hoisted(() => vi.fn());
vi.mock('@/packages/wallet-pass', async (original) => ({
  ...(await original<typeof import('@/packages/wallet-pass')>()),
  buildGoogleSaveLink: build,
}));

const KEY_FILE = JSON.stringify({ type: 'service_account', client_email: 'wallet@example.iam.gserviceaccount.com', private_key: 'key' });

function open() {
  return render(
    <ToastProvider>
      <GooglePassPanel config={{ ...DEFAULT_CONFIG, type: QRType.URL, value: 'https://example.com' }} title="Menu" subtitle="" />
    </ToastProvider>
  );
}

function pickKey(file: File) {
  fireEvent.change(screen.getByLabelText('Service-account key', { selector: 'input' }), { target: { files: [file] } });
}

describe('GooglePassPanel (#1411)', () => {
  let openSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    build.mockReset().mockResolvedValue({ url: 'https://pay.google.com/gp/v/save/a.b.c', jwt: 'a.b.c' });
    openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
  });
  afterEach(() => openSpy.mockRestore());

  it('has no axe violations across states, exposes picker naming and live status, and asks before sending the pass to Google', async () => {
    const { container } = open();
    expect(await axe(container)).toHaveNoViolations();
    const save = screen.getByRole('button', { name: 'Save to Google Wallet' });
    expect(save).toBeDisabled();
    expect(document.activeElement).not.toBe(save);

    const pickerButton = screen.getByRole('button', { name: 'Choose file Service-account key' });
    expect(pickerButton).toHaveAccessibleDescription(/JSON key file from Google Cloud/);

    const statusRegion = screen.getByRole('status');
    expect(statusRegion).toHaveAttribute('aria-live', 'polite');
    expect(statusRegion).toBeEmptyDOMElement();

    pickKey(new File([KEY_FILE], 'key.json'));
    const readyMessage = await screen.findByTestId('google-pass-ready');
    expect(readyMessage).toHaveTextContent('wallet@example.iam.gserviceaccount.com');
    expect(statusRegion).toContainElement(readyMessage);
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Issuer ID'), { target: { value: '3388000000012345678' } });
    expect(save).toBeEnabled();
    expect(await axe(container)).toHaveNoViolations();

    fireEvent.click(save);
    expect(screen.getByText(/Google Wallet receives everything on the pass/)).toBeInTheDocument();
    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancelButton);
    expect(build).not.toHaveBeenCalled();
    expect(await axe(container)).toHaveNoViolations();

    fireEvent.click(screen.getByRole('button', { name: 'Continue to Google Wallet' }));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://pay.google.com/gp/v/save/a.b.c', '_blank', 'noopener,noreferrer'));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save to Google Wallet' }));
    const [account, input] = build.mock.calls[0];
    expect(account.serviceAccountEmail).toBe('wallet@example.iam.gserviceaccount.com');
    expect(input.issuerId).toBe('3388000000012345678');
    expect(input.content.title).toBe('Menu');
  });

  it('says when the file is not a service-account key, checks the Issuer ID, and has no axe violations in error state', async () => {
    const { container } = open();
    pickKey(new File(['{}'], 'other.json'));
    expect(await screen.findByText(/not a service-account key file/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Issuer ID'), { target: { value: '12' } });
    expect(screen.getByText(/long number from the Google Pay/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('moves focus to Cancel on confirmation and restores focus to Save to Google Wallet on Cancel', async () => {
    open();
    pickKey(new File([KEY_FILE], 'key.json'));
    await screen.findByTestId('google-pass-ready');
    fireEvent.change(screen.getByLabelText('Issuer ID'), { target: { value: '3388000000012345678' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save to Google Wallet' }));
    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancelButton);

    fireEvent.click(cancelButton);
    const saveButton = screen.getByRole('button', { name: 'Save to Google Wallet' });
    expect(saveButton).toBeInTheDocument();
    expect(document.activeElement).toBe(saveButton);
    expect(build).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('cancels confirmation on Escape without closing the parent Modal and restores focus to Save to Google Wallet', async () => {
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <Modal isOpen onClose={onClose} title="Add to a phone wallet">
          <GooglePassPanel config={{ ...DEFAULT_CONFIG, type: QRType.URL, value: 'https://example.com' }} title="Menu" subtitle="" />
        </Modal>
      </ToastProvider>
    );

    pickKey(new File([KEY_FILE], 'key.json'));
    await screen.findByTestId('google-pass-ready');
    fireEvent.change(screen.getByLabelText('Issuer ID'), { target: { value: '3388000000012345678' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save to Google Wallet' }));
    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancelButton);

    fireEvent.keyDown(cancelButton, { key: 'Escape' });
    const saveButton = screen.getByRole('button', { name: 'Save to Google Wallet' });
    expect(saveButton).toBeInTheDocument();
    expect(document.activeElement).toBe(saveButton);
    expect(onClose).not.toHaveBeenCalled();

    // A subsequent Escape once confirmation is closed still closes the parent Modal.
    fireEvent.keyDown(saveButton, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
