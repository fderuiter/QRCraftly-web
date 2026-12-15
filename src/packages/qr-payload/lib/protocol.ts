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

import { QRType } from '@/packages/core/types';
import { isRebuildableUpiPayload } from './upi';
import { PLAIN_GEO_URI, parseMapsCoordinateUrl, parseProtocol } from './uriParser';
import { parseSocialProfile } from './socialProfile';
import { calendarLinkProvider } from './calendarLink';

export { parseProtocol };

const PROTOCOL_PREFIXES = {
  MAIL: ['mailto:', 'matmsg:'],
  SMS: ['sms:', 'smsto:'],
  TEL: ['tel:'],
};

/**
 * Identifies the QR code type from the raw input payload string.
 * @param raw - The raw input payload string to identify.
 * @returns The identified QRType, or null if empty.
 */
export const identifyProtocol = (raw: string): QRType | null => {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('geo:')) return PLAIN_GEO_URI.test(trimmed) ? QRType.LOCATION : QRType.TEXT;
  if (lower.startsWith('wifi:')) return QRType.WIFI;
  if (/begin:vcard/i.test(trimmed) || /^mecard:/i.test(trimmed)) return QRType.VCARD;
  if (/begin:v(event|calendar)/i.test(trimmed)) return QRType.EVENT;
  if (/^(bitcoin|ethereum|litecoin|solana):/i.test(trimmed)) return QRType.PAYMENT;
  if (/^BCD\r?\n/i.test(trimmed)) return QRType.PAYMENT;
  if (isRebuildableUpiPayload(trimmed)) return QRType.PAYMENT;
  if (/^(https?:\/\/)?(www\.)?(paypal\.me|cash\.app|venmo\.com)\//i.test(trimmed)) return QRType.PAYMENT;

  const parsed = parseProtocol(trimmed);

  if (parsed) {
    if (parsed.scheme === 'wifi') return QRType.WIFI;
    if (/^(bitcoin|ethereum|litecoin|solana)$/i.test(parsed.scheme)) return QRType.PAYMENT;
    if (PROTOCOL_PREFIXES.MAIL.includes(parsed.scheme + ':')) return QRType.EMAIL;
    if (parsed.scheme === 'matmsg') return QRType.EMAIL;
    if (PROTOCOL_PREFIXES.TEL.includes(parsed.scheme + ':')) return QRType.PHONE;
    if (PROTOCOL_PREFIXES.SMS.includes(parsed.scheme + ':')) return QRType.SMS;

    if (parsed.scheme === 'http' || parsed.scheme === 'https') {
      const pathParts = parsed.path.split('/');
      let domain = pathParts[0].toLowerCase();
      if (domain.startsWith('www.')) {
        domain = domain.substring(4);
      }

      const isDomain = (d: string) => domain === d || domain.endsWith(`.${d}`);
      if (isDomain('paypal.me') || isDomain('cash.app') || isDomain('venmo.com')) {
        return QRType.PAYMENT;
      }

      // Only profile links the Social form can rebuild are Social; posts and shares stay Website.
      if (parseSocialProfile(parsed)) {
        return QRType.SOCIAL;
      }

      if (calendarLinkProvider(parsed)) {
        return QRType.EVENT;
      }

      if (isDomain('zoom.us') || isDomain('teams.microsoft.com') || isDomain('meet.google.com')) {
        return QRType.MEETING;
      }

      if (parseMapsCoordinateUrl(trimmed)) {
        return QRType.LOCATION;
      }

      return QRType.URL;
    }
  }

  return QRType.TEXT;
};

/**
 * Verifies if a raw string can be successfully hydrated into the specified QR type.
 * @param raw - The raw QR code payload string.
 * @param type - The target QR code type.
 * @returns True if the payload can be hydrated, false otherwise.
 * @internal
 */
export const canHydrate = (raw: string, type: QRType): boolean => {
  const identified = identifyProtocol(raw);
  if (identified === type) return true;
  if (type === QRType.TEXT) return true;
  if (type === QRType.URL) {
    const parsed = parseProtocol(raw);
    return parsed !== null && (parsed.scheme === 'http' || parsed.scheme === 'https');
  }
  return false;
};
