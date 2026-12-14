/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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

import { describe, it, expect } from 'vitest';
import { QRType } from '@/packages/core/types';
import { getQrTypeLabel } from '../lib/typeLabels';
import {
  getQrTypeDescriptionAsync,
  loadGeneratorContract,
  registerGeneratorContract,
} from '../lib/contracts';

describe('QR type labels', () => {
  describe('getQrTypeLabel', () => {
    it('returns user-friendly labels for all supported QR types', () => {
      expect(getQrTypeLabel(QRType.WIFI)).toBe('WiFi Network');
      expect(getQrTypeLabel(QRType.URL)).toBe('URL');
      expect(getQrTypeLabel(QRType.TEXT)).toBe('Text');
      expect(getQrTypeLabel(QRType.EVENT)).toBe('Event');
      expect(getQrTypeLabel(QRType.VCARD)).toBe('Contact');
      expect(getQrTypeLabel(QRType.EMAIL)).toBe('Email');
      expect(getQrTypeLabel(QRType.PHONE)).toBe('Phone');
      expect(getQrTypeLabel(QRType.SMS)).toBe('SMS');
      expect(getQrTypeLabel(QRType.PAYMENT)).toBe('Payment');
      expect(getQrTypeLabel(QRType.LOCATION)).toBe('Location');
      expect(getQrTypeLabel(QRType.MEETING)).toBe('Meeting');
      expect(getQrTypeLabel(QRType.SOCIAL)).toBe('Social');
    });

    it('returns the input type as fallback for unknown QR types', () => {
      expect(getQrTypeLabel('UNKNOWN_TYPE' as any)).toBe('UNKNOWN_TYPE');
    });
  });

  describe('getQrTypeDescriptionAsync', () => {
    it('returns empty string if value is falsy', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.URL, '')).toBe('');
    });

    it('returns input value if generator for type does not exist', async () => {
      expect(await getQrTypeDescriptionAsync('UNKNOWN_TYPE' as any, 'some_val')).toBe('some_val');
    });

    it('returns SSID for WIFI', async () => {
      const wifiVal = 'WIFI:T:WPA;S:MyHomeWiFi;P:secretpassword;;';
      expect(await getQrTypeDescriptionAsync(QRType.WIFI, wifiVal)).toBe('MyHomeWiFi');
    });

    it('returns URL for URL type', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.URL, 'https://example.com')).toBe('https://example.com');
    });

    it('returns text content for TEXT type', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.TEXT, 'Hello World')).toBe('Hello World');
    });

    it('returns title for EVENT', async () => {
      // Event generates a format like BEGIN:VEVENT\nSUMMARY:My Event\n...
      const eventVal = 'BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:Birthday Party\nDTSTART:20260731T130000\nDTEND:20260731T150000\nEND:VEVENT\nEND:VCALENDAR';
      expect(await getQrTypeDescriptionAsync(QRType.EVENT, eventVal)).toBe('Birthday Party');
    });

    it('returns joined first and last name for VCARD', async () => {
      const vcardVal = 'BEGIN:VCARD\nVERSION:3.0\nN:Doe;John;;;\nFN:John Doe\nORG:ACME\nEND:VCARD';
      expect(await getQrTypeDescriptionAsync(QRType.VCARD, vcardVal)).toBe('John Doe');
    });

    it('returns organization for VCARD if name is empty', async () => {
      const vcardVal = 'BEGIN:VCARD\nVERSION:3.0\nORG:ACME Corp\nEND:VCARD';
      expect(await getQrTypeDescriptionAsync(QRType.VCARD, vcardVal)).toBe('ACME Corp');
    });

    it('returns empty string or value for VCARD if both name and organization are empty', async () => {
      const vcardVal = 'BEGIN:VCARD\nVERSION:3.0\nEND:VCARD';
      expect(await getQrTypeDescriptionAsync(QRType.VCARD, vcardVal)).toBe('');
    });

    it('returns email address for EMAIL type', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.EMAIL, 'mailto:test@example.com')).toBe('test@example.com');
    });

    it('returns phone number for PHONE type', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.PHONE, 'tel:+123456789')).toBe('+123456789');
    });

    it('returns SMS number for SMS type', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.SMS, 'SMSTO:+123456789:Hello')).toBe('+123456789');
    });

    it('returns address for PAYMENT', async () => {
      const paymentVal = 'ethereum:0x1234567890123456789012345678901234567890?value=1.5';
      expect(await getQrTypeDescriptionAsync(QRType.PAYMENT, paymentVal)).toBe('0x1234567890123456789012345678901234567890');
    });

    it('returns latitude and longitude for LOCATION', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.LOCATION, 'geo:37.7749,-122.4194')).toBe('37.7749, -122.4194');
    });

    it('returns empty string for LOCATION if coords are missing', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.LOCATION, 'geo:')).toBe('');
    });

    it('returns meeting URL for MEETING', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.MEETING, 'https://zoom.us/j/12345')).toBe('https://zoom.us/j/12345');
    });

    it('returns social handle for SOCIAL', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.SOCIAL, 'https://twitter.com/myhandle')).toBe('@myhandle');
    });

    it('returns empty string if social handle is missing', async () => {
      expect(await getQrTypeDescriptionAsync(QRType.SOCIAL, 'https://twitter.com/')).toBe('');
    });

    it('returns the raw value when generator.hydrate returns null or falsy', async () => {
      // Mocking/passing an unrecognized format for URL which might return empty/null hydrate object
      const invalidWifi = 'WIFI:';
      expect(await getQrTypeDescriptionAsync(QRType.WIFI, invalidWifi)).toBe('');
    });

    it('recovers and returns the input value when parsing/hydration throws an error', async () => {
      const original = (await loadGeneratorContract(QRType.URL))!;
      registerGeneratorContract(QRType.URL, {
        ...original,
        hydrate: () => {
          throw new Error('Test throw');
        },
      });
      try {
        expect(await getQrTypeDescriptionAsync(QRType.URL, 'http://test.com')).toBe('http://test.com');
      } finally {
        registerGeneratorContract(QRType.URL, original);
      }
    });

    it('covers falsy hydrated data fallback', async () => {
      const original = (await loadGeneratorContract(QRType.URL))!;
      registerGeneratorContract(QRType.URL, {
        ...original,
        hydrate: () => null as any,
      });
      try {
        expect(await getQrTypeDescriptionAsync(QRType.URL, 'http://test.com')).toBe('http://test.com');
      } finally {
        registerGeneratorContract(QRType.URL, original);
      }
    });

    it('covers falsy properties for all types fallback to empty string', async () => {
      const types = [
        QRType.WIFI,
        QRType.URL,
        QRType.TEXT,
        QRType.EVENT,
        QRType.EMAIL,
        QRType.PHONE,
        QRType.SMS,
        QRType.PAYMENT,
        QRType.MEETING,
      ];
      for (const type of types) {
        const original = (await loadGeneratorContract(type))!;
        registerGeneratorContract(type, {
          ...original,
          hydrate: () => ({}) as any, // return empty object so property is undefined
        });
        try {
          expect(await getQrTypeDescriptionAsync(type, 'some_val')).toBe('');
        } finally {
          registerGeneratorContract(type, original);
        }
      }
    });
  });
});
