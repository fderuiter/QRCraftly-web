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

import { QRType } from '@/packages/core/types';
import { cleanPhoneNumber, isDangerousUrl, REGEX_STRICT_CONTROL_CHARS } from '@/packages/core/security';
import { getRegisteredContract } from '@/packages/qr-payload/contracts';
import { parseProtocol } from '@/packages/qr-payload/protocol';

/** Downloadable structured file derived from a scanned QR payload. */
export interface ScanFileDownload {
  fileName: string;
  content: string;
  mimeType: string;
}

/** Direct, safe contextual actions available for a recognized structured QR payload. */
export interface ScanStructuredActions {
  /** Downloadable `.vcf` file for vCard or synthesized from MECard. */
  downloadVcf?: ScanFileDownload;
  /** Downloadable `.ics` file for VEVENT / VCALENDAR payloads. */
  downloadIcs?: ScanFileDownload;
  /** Wi-Fi passphrase for transient clipboard copy (never persisted). */
  wifiPassphrase?: string;
  /** Wi-Fi SSID for transient clipboard copy. */
  wifiSsid?: string;
  /** Validated, sanitized `tel:` URI. */
  telHref?: string;
  /** Validated, sanitized `sms:` URI. */
  smsHref?: string;
  /** Validated, sanitized `mailto:` URI. */
  mailtoHref?: string;
}

const SAFE_EMAIL_PATTERN = /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function toCrlf(value: string): string {
  return value.replace(/\r\n|\r|\n/g, '\r\n');
}

function safeBaseName(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '')
    .replace(REGEX_STRICT_CONTROL_CHARS, '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function sanitizeDialNumber(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = cleanPhoneNumber(raw);
  if (!/\d/.test(cleaned)) return null;
  // Block USSD / MMI dialer codes from one-click calling.
  if (/^[*#]|[*#]$/.test(cleaned)) return null;
  return cleaned;
}

function buildSafeTelHref(raw: string | undefined): string | undefined {
  const cleaned = sanitizeDialNumber(raw);
  if (!cleaned) return undefined;
  const href = `tel:${cleanPhoneNumber(cleaned)}`;
  return isDangerousUrl(href) ? undefined : href;
}

function buildSafeSmsHref(rawNumbers: string | undefined, body?: string): string | undefined {
  if (!rawNumbers) return undefined;
  const numbers = rawNumbers
    .split(/[,;]/)
    .map((entry) => sanitizeDialNumber(entry))
    .filter((entry): entry is string => entry !== null);
  if (numbers.length === 0) return undefined;
  const query = body ? `?body=${encodeURIComponent(body)}` : '';
  const href = `sms:${numbers.join(',')}${query}`;
  return isDangerousUrl(href) ? undefined : href;
}

function parseSafeEmails(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;]/)
    .map((entry) => safeDecode(entry).replace(REGEX_STRICT_CONTROL_CHARS, '').trim())
    .filter((entry) => SAFE_EMAIL_PATTERN.test(entry));
}

function encodeMailtoAddress(address: string): string {
  return encodeURIComponent(address).replace(/%40/g, '@').replace(/%2B/gi, '+');
}

function buildSafeMailtoHref(
  toRaw: string | undefined,
  options: { cc?: string; bcc?: string; subject?: string; body?: string } = {}
): string | undefined {
  const to = parseSafeEmails(toRaw);
  if (to.length === 0) return undefined;

  const params: string[] = [];
  const cc = parseSafeEmails(options.cc);
  if (cc.length > 0) params.push(`cc=${cc.map(encodeMailtoAddress).join(',')}`);
  const bcc = parseSafeEmails(options.bcc);
  if (bcc.length > 0) params.push(`bcc=${bcc.map(encodeMailtoAddress).join(',')}`);
  if (options.subject) params.push(`subject=${encodeURIComponent(options.subject)}`);
  if (options.body) params.push(`body=${encodeURIComponent(toCrlf(options.body))}`);

  const query = params.length > 0 ? `?${params.join('&')}` : '';
  const href = `mailto:${to.map(encodeMailtoAddress).join(',')}${query}`;
  return isDangerousUrl(href) ? undefined : href;
}

function buildVCardActions(text: string): ScanStructuredActions {
  const trimmed = text.trim();
  const contract = getRegisteredContract(QRType.VCARD);
  const card = contract ? contract.hydrate(text) : null;

  let vcfContent = '';
  if (/begin:vcard/i.test(trimmed)) {
    vcfContent = toCrlf(trimmed);
  } else if (/^mecard:/i.test(trimmed) && contract && card) {
    const synthesized = contract.construct({ ...card, version: '3.0' });
    if (synthesized) vcfContent = toCrlf(synthesized);
  }

  const actions: ScanStructuredActions = {};
  if (vcfContent) {
    const nameHint = [card?.firstName, card?.lastName].filter(Boolean).join(' ') || card?.organization;
    actions.downloadVcf = {
      fileName: `${safeBaseName(nameHint, 'contact')}.vcf`,
      content: vcfContent,
      mimeType: 'text/vcard;charset=utf-8',
    };
  }

  const primaryPhone = card?.phone || card?.workPhone || card?.homePhone;
  const telHref = buildSafeTelHref(primaryPhone);
  if (telHref) actions.telHref = telHref;

  const mailtoHref = buildSafeMailtoHref(card?.email);
  if (mailtoHref) actions.mailtoHref = mailtoHref;

  return actions;
}

function buildEventActions(text: string): ScanStructuredActions {
  const trimmed = text.trim();
  if (!/begin:v(event|calendar)/i.test(trimmed)) return {};

  const content = /begin:vcalendar/i.test(trimmed)
    ? toCrlf(trimmed)
    : ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//QRCraftly//EN', toCrlf(trimmed), 'END:VCALENDAR'].join('\r\n');

  const contract = getRegisteredContract(QRType.EVENT);
  const title = contract ? contract.hydrate(text).title : undefined;

  return {
    downloadIcs: {
      fileName: `${safeBaseName(title, 'event')}.ics`,
      content,
      mimeType: 'text/calendar;charset=utf-8',
    },
  };
}

function buildWifiActions(text: string): ScanStructuredActions {
  const contract = getRegisteredContract(QRType.WIFI);
  if (!contract) return {};
  const wifi = contract.hydrate(text);
  return {
    ...(wifi.password ? { wifiPassphrase: wifi.password } : {}),
    ...(wifi.ssid ? { wifiSsid: wifi.ssid } : {}),
  };
}

function buildEmailActions(text: string): ScanStructuredActions {
  const parsed = parseProtocol(text);
  if (!parsed) return {};

  if (parsed.scheme === 'mailto') {
    const queryIndex = text.indexOf('?');
    const params = queryIndex === -1 ? new URLSearchParams() : new URLSearchParams(text.slice(queryIndex + 1));
    const lowerMap = new Map<string, string[]>();
    params.forEach((value, key) => {
      const name = key.toLowerCase();
      lowerMap.set(name, [...(lowerMap.get(name) ?? []), value]);
    });
    const to = [safeDecode(parsed.path), ...(lowerMap.get('to') ?? [])].filter(Boolean).join(',');
    const mailtoHref = buildSafeMailtoHref(to, {
      cc: (lowerMap.get('cc') ?? []).join(','),
      bcc: (lowerMap.get('bcc') ?? []).join(','),
      subject: (lowerMap.get('subject') ?? []).find(Boolean),
      body: (lowerMap.get('body') ?? []).filter(Boolean).join('\n'),
    });
    return mailtoHref ? { mailtoHref } : {};
  }

  if (parsed.scheme === 'matmsg') {
    const mailtoHref = buildSafeMailtoHref(parsed.path, {
      subject: parsed.params.get('SUB') ?? undefined,
      body: parsed.params.get('BODY') ?? undefined,
    });
    return mailtoHref ? { mailtoHref } : {};
  }

  return {};
}

/**
 * Extracts validated, safe contextual actions for a recognized structured QR payload.
 * Never returns actions for blocked payloads or dangerous URI schemes.
 * @param type - The detected QR type.
 * @param text - The raw decoded payload text.
 * @param blocked - Whether the payload was blocked as a dangerous scheme.
 * @returns The contextual actions available on the result sheet.
 */
export function buildScanActions(type: QRType, text: string, blocked: boolean): ScanStructuredActions {
  if (blocked || isDangerousUrl(text)) return {};
  try {
    switch (type) {
      case QRType.VCARD:
        return buildVCardActions(text);
      case QRType.EVENT:
        return buildEventActions(text);
      case QRType.WIFI:
        return buildWifiActions(text);
      case QRType.PHONE: {
        const parsed = parseProtocol(text);
        if (!parsed || parsed.scheme !== 'tel') return {};
        const telHref = buildSafeTelHref(safeDecode(parsed.path));
        return telHref ? { telHref } : {};
      }
      case QRType.SMS: {
        const parsed = parseProtocol(text);
        if (!parsed || (parsed.scheme !== 'sms' && parsed.scheme !== 'smsto')) return {};
        const smsHref = buildSafeSmsHref(safeDecode(parsed.path), parsed.params.get('body') ?? undefined);
        return smsHref ? { smsHref } : {};
      }
      case QRType.EMAIL:
        return buildEmailActions(text);
      default:
        return {};
    }
  } catch {
    return {};
  }
}
