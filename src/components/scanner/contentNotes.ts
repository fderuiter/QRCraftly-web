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

import { QRType, WifiEncryption } from '@/packages/core/types';
import type { CryptoNetwork } from '@/packages/qr-payload/core';
import { parseProtocol } from '@/packages/qr-payload/protocol';
import { getRegisteredContract, loadGeneratorContract } from '@/packages/qr-payload/contracts';
import { hasInvisibleCharacters, revealInvisibleCharacters } from '@/packages/core/files';

type CryptoAddressChecker = (network: CryptoNetwork, address: string) => 'valid' | 'invalid' | 'unknown' | 'unchecked';
let cachedCheckCryptoAddress: CryptoAddressChecker | null = null;

/**
 * Loads the generator hydrator (and payment checksum verifier) needed to describe `type`
 * on demand so scanner routes never bundle all 13 generators at startup.
 * @param type - The detected QR type.
 */
export async function loadContentHydrator(type: QRType): Promise<void> {
  switch (type) {
    case QRType.WIFI:
    case QRType.EMAIL:
    case QRType.VCARD:
    case QRType.EVENT:
    case QRType.LOCATION:
      await loadGeneratorContract(type);
      return;
    case QRType.PAYMENT:
      await Promise.all([
        loadGeneratorContract(QRType.PAYMENT),
        cachedCheckCryptoAddress
          ? Promise.resolve()
          : import('@/packages/qr-payload/payment').then((m) => {
              cachedCheckCryptoAddress = m.checkCryptoAddress;
            }),
      ]);
      return;
    default:
      return;
  }
}

/** One line of the readable summary, for example "Network: Cafe guest". */
export interface ScanSummaryRow {
  label: string;
  value: string;
  /** True for a password or key: hidden until the reader chooses to show it. */
  secret?: boolean;
}

/** What a scanned code holds beyond its type: rows for the sheet, cautions to read first. */
export interface ContentNotes {
  rows: ScanSummaryRow[];
  cautions: string[];
  /** The secret value (Wi-Fi password, authenticator key), when the code holds one. */
  secret: string | null;
  /** The text with the secret replaced by bullets. */
  redacted: string;
  /** Replaces the type's readable name, for example "Authenticator key". */
  typeLabel?: string;
}

/** Stands in for a hidden password or key. */
const MASK = '\u2022'.repeat(8);

const WIFI_SECURITY: Record<WifiEncryption, string> = {
  [WifiEncryption.WPA]: 'WPA/WPA2/WPA3',
  [WifiEncryption.SAE]: 'WPA3 only (SAE)',
  [WifiEncryption.WEP]: 'WEP (outdated)',
  [WifiEncryption.NOPASS]: 'None (open network)',
  [WifiEncryption.WPA2_EAP]: 'WPA2 Enterprise',
};

/** Keeps only the rows that have a value. */
export function rows(entries: readonly (readonly [label: string, value: string | undefined, secret?: boolean])[]): ScanSummaryRow[] {
  return entries
    .filter((entry): entry is readonly [string, string, boolean?] => typeof entry[1] === 'string' && entry[1].trim() !== '')
    .map(([label, value, secret]) => (secret ? { label, value: revealInvisibleCharacters(value.trim()), secret } : { label, value: revealInvisibleCharacters(value.trim()) }));
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Splits a recipient list on commas and semicolons, dropping empty entries. */
function recipients(list: string | null | undefined): string[] {
  return (list ?? '')
    .split(/[,;]/)
    .map((entry) => decode(entry).trim())
    .filter(Boolean);
}

/** A readable date, or the raw value when it does not parse. */
function readableDate(value: string): string {
  if (!value) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * The header fields of a `mailto` address by lower-case name, every value kept. Header names are
 * case-insensitive (RFC 6068), and a mail app may honour each copy of a repeated field, so `BCC=`
 * and a second `bcc=` must count as much as the first `bcc=`.
 * @param text - The `mailto` address.
 * @returns The values of each field, in order.
 */
function mailtoHeaders(text: string): Map<string, string[]> {
  const headers = new Map<string, string[]>();
  const trimmed = text.trim();
  const start = trimmed.indexOf('?');
  if (start === -1) return headers;
  new URLSearchParams(trimmed.slice(start + 1)).forEach((value, key) => {
    const name = key.toLowerCase();
    headers.set(name, [...(headers.get(name) ?? []), value]);
  });
  return headers;
}

function emailNotes(text: string): ContentNotes | null {
  const parsed = parseProtocol(text);
  if (!parsed || parsed.scheme !== 'mailto') return null;
  const headers = mailtoHeaders(text);
  const field = (name: string) => headers.get(name) ?? [];
  const to = recipients(decode(parsed.path)).concat(recipients(field('to').join(',')));
  const cc = recipients(field('cc').join(','));
  const bcc = recipients(field('bcc').join(','));
  const body = field('body').filter(Boolean).join('\n');
  const cautions: string[] = [];
  if (bcc.length > 0) cautions.push('This message also goes to hidden recipients (Bcc) you cannot see on the sent message.');
  if (cc.length > 0) cautions.push('This message is copied to other people (Cc).');
  if (to.length + cc.length + bcc.length > 1) cautions.push(`This message is addressed to ${to.length + cc.length + bcc.length} people.`);
  if (body) cautions.push('The message text is filled in for you. Read it before you send.');
  return {
    rows: rows([
      ['To', to.join(', ')],
      ['Cc', cc.join(', ')],
      ['Bcc', bcc.join(', ')],
      ['Subject', field('subject').find(Boolean) ?? ''],
      ['Message', body],
    ]),
    cautions,
    secret: null, redacted: text,
  };
}

function smsNotes(text: string): ContentNotes | null {
  const parsed = parseProtocol(text);
  if (!parsed || (parsed.scheme !== 'sms' && parsed.scheme !== 'smsto')) return null;
  const numbers = recipients(parsed.path);
  const cautions: string[] = [];
  if (numbers.length > 1) cautions.push(`This text goes to ${numbers.length} numbers at once.`);
  if (numbers.some((number) => /^\d{3,6}$/.test(number))) {
    cautions.push('A short number like this can be a paid service. Check your plan before you send.');
  }
  return {
    rows: rows([
      [numbers.length > 1 ? 'To (all of these)' : 'To', numbers.join(', ')],
      ['Message', parsed.params.get('body') ?? ''],
    ]),
    cautions,
    secret: null, redacted: text,
  };
}

function phoneNotes(text: string): ContentNotes | null {
  const parsed = parseProtocol(text);
  if (!parsed || parsed.scheme !== 'tel') return null;
  const number = decode(parsed.path).trim();
  const cautions: string[] = [];
  if (/^[*#]|[*#]$/.test(number)) {
    cautions.push(
      'This is a dialer code (USSD), not an ordinary phone number. Codes like this can change phone settings, forward calls or move money. Only dial it if you trust where it came from.'
    );
  }
  return { rows: rows([['Number', number]]), cautions, secret: null, redacted: text };
}

/**
 * Masks every `P:` field of a Wi-Fi payload, wherever it sits (#1295). Fields are split on
 * unescaped semicolons, so `\;` inside another field never looks like the start of one.
 */
function redactWifiPassword(text: string): string {
  const prefix = /^\s*WIFI:/i.exec(text);
  if (!prefix) return text;
  const fields = text.slice(prefix[0].length).replace(/(^|;)((?:\\[\s\S]|[^;\\])*)/g, (field, separator: string, body: string) =>
    body.startsWith('P:') ? `${separator}P:${MASK}` : field
  );
  return prefix[0] + fields;
}

function wifiNotes(text: string): ContentNotes | null {
  const contract = getRegisteredContract(QRType.WIFI);
  if (!contract) return null;
  const wifi = contract.hydrate(text);
  const cautions: string[] = [];
  if (wifi.encryption === WifiEncryption.NOPASS) {
    cautions.push('This network has no password. Other people nearby can read what you send over it.');
  } else if (wifi.encryption === WifiEncryption.WEP) {
    cautions.push('WEP is an outdated protection that can be broken in minutes. Treat this network as open.');
  }
  return {
    rows: rows([
      ['Network', wifi.ssid],
      ['Security', WIFI_SECURITY[wifi.encryption]],
      ['Password', wifi.password, true],
      ['Hidden network', wifi.hidden ? 'Yes' : undefined],
    ]),
    cautions,
    secret: wifi.password || null,
    redacted: redactWifiPassword(text),
  };
}

function authenticatorNotes(text: string): ContentNotes | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'otpauth:') return null;
  const secret = url.searchParams.get('secret') ?? '';
  const label = decode(url.pathname.replace(/^\//, ''));
  return {
    rows: rows([
      ['Kind', url.hostname === 'hotp' ? 'Counter-based login code' : 'Time-based login code'],
      ['Account', label],
      ['Issuer', url.searchParams.get('issuer') ?? ''],
      ['Secret key', secret, true],
    ]),
    cautions: [
      'This code holds the secret key for login codes (two-factor authentication). Anyone who sees it can make your codes. Add it only to your own authenticator app and never share it.',
    ],
    secret: secret || null,
    redacted: text.replace(/([?&]secret=)[^&#]*/i, `$1${MASK}`),
    typeLabel: 'Authenticator key',
  };
}

function paymentNotes(text: string): ContentNotes | null {
  const contract = getRegisteredContract(QRType.PAYMENT);
  if (!contract) return null;
  const payment = contract.hydrate(text);
  const check = cachedCheckCryptoAddress ? cachedCheckCryptoAddress(payment.network, payment.address) : 'unknown';
  const cautions =
    check === 'invalid'
      ? ['The address does not pass its built-in check, so it has a typo or is not a real address. Money sent to it can be lost for good.']
      : [];
  return {
    rows: rows([
      ['Network', payment.network],
      ['Address', payment.address],
      ['Address check', check === 'valid' ? 'Checksum matches' : check === 'invalid' ? 'Checksum does not match' : undefined],
      ['Amount', payment.amount],
    ]),
    cautions,
    secret: null, redacted: text,
  };
}

/**
 * Reads what a scanned non-link code holds: readable rows, cautions to show first, and any
 * secret that must stay hidden until the reader asks for it (#1158).
 * @param type - The code's generator type.
 * @param text - The decoded text.
 * @returns Rows, cautions and the secret.
 */
export function describeContent(type: QRType, text: string): ContentNotes {
  const notes: ContentNotes = authenticatorNotes(text) ?? describeByType(type, text);
  if (hasInvisibleCharacters(text.replace(/[\t\r\n]/g, ''))) {
    notes.cautions.push(
      'This code contains hidden characters, such as ones that reverse the reading direction. They are shown in brackets below, for example [U+202E].'
    );
  }
  return notes;
}

/**
 * Loads the type's hydrator on demand (if not already registered) and then describes
 * what a scanned non-link code holds.
 * @param type - The code's generator type.
 * @param text - The decoded text.
 * @returns Rows, cautions and the secret.
 */
export async function describeContentAsync(type: QRType, text: string): Promise<ContentNotes> {
  await loadContentHydrator(type);
  return describeContent(type, text);
}

function describeByType(type: QRType, text: string): ContentNotes {
  const empty: ContentNotes = { rows: [], cautions: [], secret: null, redacted: text };
  try {
    switch (type) {
      case QRType.WIFI:
        return wifiNotes(text) ?? empty;
      case QRType.EMAIL: {
        const notes = emailNotes(text);
        if (notes) return notes;
        const contract = getRegisteredContract(QRType.EMAIL);
        return contract ? { rows: rows([['To', contract.hydrate(text).email]]), cautions: [], secret: null, redacted: text } : empty;
      }
      case QRType.SMS:
        return smsNotes(text) ?? empty;
      case QRType.PHONE:
        return phoneNotes(text) ?? empty;
      case QRType.PAYMENT:
        return paymentNotes(text) ?? empty;
      case QRType.VCARD: {
        const contract = getRegisteredContract(QRType.VCARD);
        if (!contract) return empty;
        const card = contract.hydrate(text);
        return { ...empty, rows: rows([['Name', `${card.firstName} ${card.lastName}`], ['Organization', card.organization], ['Phone', card.phone], ['Email', card.email]]) };
      }
      case QRType.EVENT: {
        const contract = getRegisteredContract(QRType.EVENT);
        if (!contract) return empty;
        const event = contract.hydrate(text);
        return {
          ...empty,
          rows: rows([['Event', event.title], ['Starts', readableDate(event.startDate)], ['Ends', readableDate(event.endDate)], ['Location', event.location]]),
        };
      }
      case QRType.LOCATION: {
        const contract = getRegisteredContract(QRType.LOCATION);
        if (!contract) return empty;
        const place = contract.hydrate(text);
        return { ...empty, rows: rows([['Coordinates', place.latitude && place.longitude ? `${place.latitude}, ${place.longitude}` : undefined]]) };
      }
      default:
        return empty;
    }
  } catch {
    return empty;
  }
}
