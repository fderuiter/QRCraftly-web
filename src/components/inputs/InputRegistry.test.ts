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

import { createElement, type ComponentType } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeAll, describe, it, expect } from 'vitest';
import { QRType } from '@/packages/core/types';
import { CryptoNetwork, SocialPlatform, getSamplePayload } from '@/packages/qr-payload/core';
import { ThemeProvider } from '@/context/ThemeContext';
import { ToastProvider } from '@/components/ui/Toast';
import TextQRPage from '@/pages/text-qr-code/+Page';
import WifiQRPage from '@/pages/wifi-qr-code/+Page';
import EmailQRPage from '@/pages/email-qr-code/+Page';
import VCardQRPage from '@/pages/vcard-qr-code/+Page';
import PhoneQRPage from '@/pages/phone-qr-code/+Page';
import SmsQRPage from '@/pages/sms-qr-code/+Page';
import LocationQRPage from '@/pages/location-qr-code/+Page';
import MeetingQRPage from '@/pages/meeting-qr-code/+Page';
import SocialQRPage from '@/pages/social-qr-code/+Page';
import InstagramQRPage from '@/pages/instagram-qr-code/+Page';
import WhatsappQRPage from '@/pages/whatsapp-qr-code/+Page';
import { INPUT_REGISTRY, constructInput, hydrateInput, validateInput } from './InputRegistry';
import { loadAllInputRuntimes } from './inputRuntimes';

const TYPES = Object.values(QRType);

beforeAll(async () => {
  await loadAllInputRuntimes();
});

describe('INPUT_REGISTRY contract', () => {
  it('has an entry for every QR type', () => {
    expect(Object.keys(INPUT_REGISTRY).sort()).toEqual([...TYPES].sort());
  });

  it.each(TYPES)('accepts and constructs the %s starting state', (type) => {
    const initial = INPUT_REGISTRY[type].initialState;
    expect(validateInput(type, initial)).toBeNull();
    expect(typeof constructInput(type, initial)).toBe('string');
  });

  it.each(TYPES)('round trips the %s sample through hydrate and construct', (type) => {
    const sample = getSamplePayload(type);
    const hydrated = hydrateInput(type, sample);
    if (!hydrated) return;
    const constructed = constructInput(type, hydrated);
    expect(constructInput(type, hydrateInput(type, constructed) ?? INPUT_REGISTRY[type].initialState)).toBe(constructed);
  });

  it('reads nothing from a payload its type cannot hold', () => {
    expect(hydrateInput(QRType.WIFI, 'https://example.com')).toBeNull();
  });
});

describe('validate', () => {
  const wifi = INPUT_REGISTRY[QRType.WIFI].initialState;
  const email = INPUT_REGISTRY[QRType.EMAIL].initialState;
  const vcard = INPUT_REGISTRY[QRType.VCARD].initialState;
  const payment = INPUT_REGISTRY[QRType.PAYMENT].initialState;
  const event = INPUT_REGISTRY[QRType.EVENT].initialState;

  it.each([
    [QRType.URL, { url: '' }],
    [QRType.URL, { url: '   ' }],
    [QRType.URL, { url: 'https://example.com' }],
    [QRType.MEETING, { url: '   ' }],
    [QRType.TEXT, { text: '   \n' }],
  ] as const)('lets a blank, whitespace or ordinary %s value through', (type, data) => {
    expect(validateInput(type, data)).toBeNull();
  });

  it.each([QRType.URL, QRType.MEETING] as const)('refuses a script link in a %s field', (type) => {
    expect(validateInput(type, { url: 'javascript:alert(1)' })).toBe('URI_INJECTION_VIOLATION');
  });

  it('refuses a script link typed as text', () => {
    expect(validateInput(QRType.TEXT, { text: 'javascript:alert(1)' })).toBe('URI_INJECTION_VIOLATION');
  });

  it.each(['ssid', 'password', 'eapIdentity'] as const)('refuses a zero-width character in the WiFi %s', (field) => {
    expect(validateInput(QRType.WIFI, { ...wifi, [field]: 'Home​Net' })).not.toBeNull();
    expect(validateInput(QRType.WIFI, { ...wifi, [field]: '   ' })).toBeNull();
  });

  it('accepts an empty email form and refuses a malformed recipient once anything is filled', () => {
    expect(validateInput(QRType.EMAIL, { ...email, subject: '   ' })).toBeNull();
    expect(validateInput(QRType.EMAIL, { ...email, subject: 'Hi' })).toBe('Add at least one recipient address.');
    expect(validateInput(QRType.EMAIL, { ...email, email: 'a@example.com', cc: 'not an address' })).not.toBeNull();
    expect(validateInput(QRType.EMAIL, { ...email, email: 'a@example.com, b@example.com' })).toBeNull();
  });

  it('refuses a script link as a contact website and a control character in a name or state', () => {
    expect(validateInput(QRType.VCARD, { ...vcard, website: 'javascript:alert(1)' })).toBe('Unsafe URL scheme or malicious protocol detected.');
    expect(validateInput(QRType.VCARD, { ...vcard, firstName: 'Ann\u0007' })).toBe('Contains invalid control or zero-width characters.');
    expect(validateInput(QRType.VCARD, { ...vcard, state: 'CA\u0007' })).toBe('Contains invalid control or zero-width characters.');
    expect(validateInput(QRType.VCARD, { ...vcard, firstName: '   ', state: 'California' })).toBeNull();
    expect(vcard.state).toBe('');
  });

  it('refuses a script link as a payment address', () => {
    expect(validateInput(QRType.PAYMENT, { ...payment, address: 'javascript:alert(1)' })).toBe('URI_INJECTION_VIOLATION');
  });

  it('holds payment amounts to the network limits', () => {
    expect(validateInput(QRType.PAYMENT, { ...payment, amount: '0.00000001' })).toBeNull();
    expect(validateInput(QRType.PAYMENT, { ...payment, amount: '0.000000001' })).toBe('PAYMENT_AMOUNT_VIOLATION');
    expect(validateInput(QRType.PAYMENT, { ...payment, amount: '-1' })).toBe('PAYMENT_AMOUNT_VIOLATION');
    expect(validateInput(QRType.PAYMENT, { ...payment, network: CryptoNetwork.EPC_SEPA, amount: '1000000000' })).toBe('PAYMENT_AMOUNT_VIOLATION');
  });

  it('accepts initial event form and valid or single date configurations', () => {
    expect(validateInput(QRType.EVENT, event)).toBeNull();
    expect(
      validateInput(QRType.EVENT, {
        ...event,
        startDate: '2026-10-15T09:00',
        endDate: '2026-10-15T10:00',
      })
    ).toBeNull();
    expect(
      validateInput(QRType.EVENT, {
        ...event,
        startDate: '2026-10-15T10:00',
        endDate: '2026-10-15T10:00',
      })
    ).toBeNull();
    expect(
      validateInput(QRType.EVENT, {
        ...event,
        startDate: '2026-10-15T10:00',
        endDate: '',
      })
    ).toBeNull();
    expect(
      validateInput(QRType.EVENT, {
        ...event,
        startDate: '',
        endDate: '2026-10-15T10:00',
      })
    ).toBeNull();
    expect(
      validateInput(QRType.EVENT, {
        ...event,
        allDay: true,
        startDate: '2026-10-15',
        endDate: '2026-10-18',
      })
    ).toBeNull();
  });

  it('refuses inverted timed or all-day event timestamps', () => {
    expect(
      validateInput(QRType.EVENT, {
        ...event,
        startDate: '2026-10-15T11:00',
        endDate: '2026-10-15T10:00',
      })
    ).toBe('EVENT_CHRONOLOGICAL_VIOLATION');
    expect(
      validateInput(QRType.EVENT, {
        ...event,
        allDay: true,
        startDate: '2026-10-18',
        endDate: '2026-10-15',
      })
    ).toBe('EVENT_CHRONOLOGICAL_VIOLATION');
  });

  it('accepts valid social handles, pasted profile URLs, LinkedIn company pages, and formatted WhatsApp numbers', () => {
    expect(validateInput(QRType.SOCIAL, { platform: SocialPlatform.INSTAGRAM, handle: '' })).toBeNull();
    expect(validateInput(QRType.SOCIAL, { platform: SocialPlatform.INSTAGRAM, handle: '@jane' })).toBeNull();
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.LINKEDIN, handle: 'https://linkedin.com/company/acme' })
    ).toBeNull();
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.TIKTOK, handle: 'https://www.tiktok.com/@creator' })
    ).toBeNull();
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.WHATSAPP, handle: '+1 (555) 123-4567' })
    ).toBeNull();
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.WHATSAPP, handle: 'https://wa.me/15551234567' })
    ).toBeNull();
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.YOUTUBE, handle: 'https://youtu.be/dQw4w9WgXcQ' })
    ).toBeNull();
  });

  it('refuses mismatched social hosts and unsafe schemes', () => {
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.INSTAGRAM, handle: 'https://x.com/jane' })
    ).toEqual(expect.any(String));
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.YOUTUBE, handle: 'https://example.com/watch?v=1' })
    ).toEqual(expect.any(String));
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.GITHUB, handle: 'javascript:alert(1)' })
    ).toBe('Unsafe URL scheme or malicious protocol detected.');
    expect(
      validateInput(QRType.SOCIAL, { platform: SocialPlatform.WHATSAPP, handle: 'not-a-phone' })
    ).toEqual(expect.any(String));
  });
});

describe('social form on prerendered pages', () => {
  // Each social landing page passes SocialInput eagerly via LandingPage's `inputComponent` prop
  // so its prerendered HTML contains the real form (no skeleton swap or CLS), while non-social
  // routes keep SocialInput code-split behind `createLazyInput` in INPUT_REGISTRY.
  it.each([
    ['/social-qr-code', SocialQRPage],
    ['/instagram-qr-code', InstagramQRPage],
    ['/whatsapp-qr-code', WhatsappQRPage],
  ] as const)('renders the whole social form on %s on the server without a skeleton or Suspense boundary', (_route, Page) => {
    const html = renderLandingFormOnServer(Page);
    expect(html).toContain('id="social-handle"');
    expect(html).not.toContain('animate-pulse');
    expect(html).not.toContain('<!--$');
  });

  it('renders the whole WhatsApp form on /whatsapp-qr-code on the server without a Suspense boundary', () => {
    const html = renderLandingFormOnServer(WhatsappQRPage);
    expect(html).toContain('id="social-handle"');
    expect(html).toContain('id="social-message"');
    expect(html).not.toContain('<!--$');
  });
});

/** Extracts the `#qr-content-input` container HTML from a server-rendered landing page. */
function extractContentInputHtml(html: string): string {
  const start = html.indexOf('id="qr-content-input"');
  if (start === -1) return '';
  const openTagStart = html.lastIndexOf('<div', start);
  let depth = 0;
  const tagPattern = /<\/?div\b/g;
  tagPattern.lastIndex = openTagStart;
  for (let match = tagPattern.exec(html); match; match = tagPattern.exec(html)) {
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) {
      const end = html.indexOf('>', match.index) + 1;
      return html.slice(openTagStart, end);
    }
  }
  return '';
}

/** Renders a generator landing page as the prerenderer does and returns its form region HTML. */
function renderLandingFormOnServer(Page: ComponentType): string {
  const html = renderToString(
    createElement(ThemeProvider, null, createElement(ToastProvider, null, createElement(Page)))
  );
  return extractContentInputHtml(html);
}

/** Renders a registry entry directly on the server without a landing-page eager override. */
function renderRegistryOnServer<K extends QRType>(type: K): string {
  const { Component, initialState } = INPUT_REGISTRY[type];
  return renderToString(createElement(Component, { data: initialState, onChange: () => {} }));
}

const EAGER_LANDING_PAGES: ReadonlyArray<[QRType, ComponentType]> = [
  [QRType.TEXT, TextQRPage],
  [QRType.WIFI, WifiQRPage],
  [QRType.EMAIL, EmailQRPage],
  [QRType.VCARD, VCardQRPage],
  [QRType.PHONE, PhoneQRPage],
  [QRType.SMS, SmsQRPage],
  [QRType.LOCATION, LocationQRPage],
  [QRType.MEETING, MeetingQRPage],
];

describe('forms on prerendered landing pages', () => {
  // Each landing page imports its own form eagerly via QRTypePage's `inputComponent` prop so its
  // prerendered HTML contains the real form (no skeleton swap or late LCP), while every other
  // route keeps the form code-split behind `createLazyInput` in INPUT_REGISTRY (#1849, #1854, #1855).
  it.each(EAGER_LANDING_PAGES)(
    'renders the whole %s form on its landing page on the server without a skeleton or Suspense boundary',
    (_type, Page) => {
      const html = renderLandingFormOnServer(Page);
      expect(html).toMatch(/<(input|textarea|select)\b/);
      expect(html).not.toContain('animate-pulse');
      expect(html).not.toContain('<!--$');
    }
  );

  it('renders the vCard file import on /vcard-qr-code on the server', () => {
    const html = renderLandingFormOnServer(VCardQRPage);
    expect(html).toContain('id="vcard-firstname"');
    expect(html).toContain('Drop a .vcf file here');
  });

  it.each([...EAGER_LANDING_PAGES.map(([type]) => type), QRType.SOCIAL])(
    'keeps %s code-split behind a non-suspending skeleton in INPUT_REGISTRY for other routes',
    (type) => {
      const html = renderRegistryOnServer(type);
      expect(html).toContain('animate-pulse');
      expect(html).not.toContain('<!--$');
    }
  );
});
