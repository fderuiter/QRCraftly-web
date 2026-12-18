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
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { axe } from '../../../tests/utils/axe';
import { CryptoNetwork, type MeetingData } from '@/packages/qr-payload/core';
import { QRType } from '@/packages/core/types';
import { UrlInput } from './UrlInput';
import { WifiInput } from './WifiInput';
import { MeetingInput } from './MeetingInput';
import { EventInput } from './EventInput';
import { PhoneInput } from './PhoneInput';
import { SmsInput } from './SmsInput';
import { VCardInput } from './VCardInput';
import { PaymentInput } from './PaymentInput';
import { firstWebAddress } from './FieldHints';
import { findBlockingViolation } from './linkViolations';
import { WifiEncryption } from '@/packages/core/types';

const noop = () => undefined;

describe('generator hints (#1159)', () => {
  it('finds the first web address in free text', () => {
    expect(firstWebAddress('Join us at https://bit.ly/abc, bring snacks')).toBe('https://bit.ly/abc,');
    expect(firstWebAddress('Room 4')).toBe('');
  });

  it('hints about a lookalike URL after a pause, ties the hint to the field, and never blocks', async () => {
    const { container } = render(<UrlInput data={{ url: 'https://paypa1.com/login' }} onChange={noop} />);
    const field = screen.getByLabelText('Website URL');
    expect(screen.queryByTestId('field-hints')).not.toBeInTheDocument();
    const hints = await screen.findByTestId('field-hints');
    expect(hints).toHaveTextContent(/imitates paypal/);
    expect(field.getAttribute('aria-describedby')).toContain(hints.id);
    expect(field).toHaveAttribute('aria-invalid', 'false');
    expect(findBlockingViolation(QRType.URL, { url: 'https://paypa1.com/login' })).toBeFalsy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows nothing for an ordinary address', async () => {
    render(<UrlInput data={{ url: 'https://example.com/menu' }} onChange={noop} />);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByTestId('field-hints')).not.toBeInTheDocument();
  });

  it('hints under the meeting link and the event location', async () => {
    const meeting: MeetingData = { url: 'https://bit.ly/standup' } as MeetingData;
    const first = render(<MeetingInput data={meeting} onChange={noop} />);
    expect(await first.findByTestId('field-hints')).toHaveTextContent(/shortened link/);
    first.unmount();
    render(
      <EventInput
        data={{ title: 'T', startDate: '', endDate: '', location: 'Come to https://user@192.168.0.5/map', description: '' }}
        onChange={noop}
      />
    );
    expect(await screen.findByTestId('field-hints')).toHaveTextContent(/number instead of a name/);
  });

  it('notes a dialer code under a phone number', () => {
    const { container, rerender } = render(<PhoneInput data={{ number: '*21*5551234567#' }} onChange={noop} />);
    expect(screen.getByTestId('field-hints')).toHaveTextContent(/dialer code \(USSD\)/);
    expect(screen.getByLabelText('Phone Number').getAttribute('aria-describedby')).toContain(screen.getByTestId('field-hints').id);
    rerender(<PhoneInput data={{ number: '+15551234567' }} onChange={noop} />);
    expect(screen.queryByTestId('field-hints')).not.toBeInTheDocument();
    expect(container).toBeTruthy();
  });

  it('notes a text sent to several numbers or a short number', async () => {
    const { container, rerender } = render(<SmsInput data={{ number: '+15551230001, +15551230002', message: '' }} onChange={noop} />);
    expect(screen.getByTestId('field-hints')).toHaveTextContent('text 2 numbers at once');
    expect(await axe(container)).toHaveNoViolations();
    rerender(<SmsInput data={{ number: '72727', message: '' }} onChange={noop} />);
    expect(screen.getByTestId('field-hints')).toHaveTextContent(/paid service/);
    rerender(<SmsInput data={{ number: '+15551230001', message: '' }} onChange={noop} />);
    expect(screen.queryByTestId('field-hints')).not.toBeInTheDocument();
  });

  it('flags a wallet address that fails its checksum but still allows it', () => {
    const data = { network: CryptoNetwork.BITCOIN, address: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN3', amount: '', label: '' };
    const { rerender } = render(<PaymentInput data={data} onChange={noop} />);
    fireEvent.blur(screen.getByLabelText('Receiver Address'));
    expect(screen.getByText(/does not pass its built-in check/)).toBeInTheDocument();
    rerender(<PaymentInput data={{ ...data, address: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2' }} onChange={noop} />);
    expect(screen.queryByText(/does not pass its built-in check/)).not.toBeInTheDocument();
  });

  it('keeps every aria-describedby target mounted with aria-live="polite" across all seven payload input components', async () => {
    const assertDescribedByTargetsExist = (container: HTMLElement) => {
      const controls = container.querySelectorAll('[aria-describedby]');
      expect(controls.length).toBeGreaterThan(0);
      for (const control of controls) {
        const ids = (control.getAttribute('aria-describedby') || '').trim().split(/\s+/).filter(Boolean);
        expect(ids.length).toBeGreaterThan(0);
        for (const id of ids) {
          const target = container.querySelector(`#${CSS.escape(id)}`);
          expect(target, `Expected #${id} to be mounted in DOM`).toBeInTheDocument();
          if (id.endsWith('-hints')) {
            expect(target).toHaveAttribute('aria-live', 'polite');
          }
        }
      }
    };

    const cases = [
      <UrlInput key="url-empty" data={{ url: '' }} onChange={noop} />,
      <UrlInput key="url-error" data={{ url: 'javascript:alert(1)' }} onChange={noop} />,
      <WifiInput
        key="wifi-empty"
        data={{ ssid: '', password: '', encryption: WifiEncryption.WPA, hidden: false }}
        onChange={noop}
      />,
      <SmsInput key="sms-empty" data={{ number: '', message: '' }} onChange={noop} />,
      <PhoneInput key="phone-empty" data={{ number: '' }} onChange={noop} />,
      <MeetingInput key="meeting-empty" data={{ url: '' }} onChange={noop} />,
      <MeetingInput key="meeting-error" data={{ url: 'javascript:alert(1)' }} onChange={noop} />,
      <EventInput
        key="event-empty"
        data={{ title: '', startDate: '', endDate: '', location: '', description: '' }}
        onChange={noop}
      />,
      <VCardInput
        key="vcard-empty"
        data={{
          version: '3.0',
          firstName: '',
          lastName: '',
          phone: '',
          email: '',
          organization: '',
          title: '',
          website: '',
          photo: '',
          street: '',
          city: '',
          state: '',
          zip: '',
          country: '',
        }}
        onChange={noop}
      />,
      <VCardInput
        key="vcard-error"
        data={{
          version: '3.0',
          firstName: '',
          lastName: '',
          phone: '',
          email: '',
          organization: '',
          title: '',
          website: 'javascript:alert(1)',
          photo: 'javascript:alert(1)',
          street: '',
          city: '',
          state: '',
          zip: '',
          country: '',
        }}
        onChange={noop}
      />,
    ];

    for (const element of cases) {
      const { container, unmount } = render(element);
      assertDescribedByTargetsExist(container);
      expect(await axe(container)).toHaveNoViolations();
      unmount();
    }
  });
});
