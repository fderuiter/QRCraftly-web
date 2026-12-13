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

import { WifiEncryption } from '@/packages/core/types';

const REGEX_UNESCAPE_WIFI = /\\([\\;,":])/g;
const REGEX_PROHIBITED_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u200B-\u200D\u2060\uFEFF]/;

const WIFI_ENCRYPTIONS: ReadonlyMap<string, WifiEncryption> = new Map(
  Object.values(WifiEncryption).map((value) => [value, value])
);

export interface WifiSummary {
  ssid: string;
  password: string;
  encryption: WifiEncryption;
}

/**
 * Lightweight synchronous reader for the display fields (`S`, `P`, `T`) of a `WIFI:` QR payload.
 * Used by filename suggestions and Wi-Fi card templates so they never need to load the full
 * Wi-Fi generator contract on startup.
 */
export function parseWifiSummary(raw: string): WifiSummary {
  const result: WifiSummary = {
    ssid: '',
    password: '',
    encryption: WifiEncryption.WPA,
  };

  if (!raw || typeof raw !== 'string') return result;
  if (REGEX_PROHIBITED_CHARS.test(raw)) {
    throw new Error('Payload contains prohibited control or zero-width characters');
  }

  const trimmed = raw.trim();
  if (!trimmed.toUpperCase().startsWith('WIFI:')) return result;

  let content = trimmed.substring(5);
  if (content.endsWith(';;')) {
    content = content.slice(0, -2);
  } else if (content.endsWith(';')) {
    content = content.slice(0, -1);
  }

  const parts: string[] = [];
  let currentPart = '';
  let escaped = false;

  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (escaped) {
      currentPart += char;
      escaped = false;
    } else if (char === '\\') {
      currentPart += char;
      escaped = true;
    } else if (char === ';') {
      parts.push(currentPart);
      currentPart = '';
    } else {
      currentPart += char;
    }
  }
  parts.push(currentPart);

  for (const part of parts) {
    const splitIndex = part.indexOf(':');
    if (splitIndex <= 0) continue;
    const key = part.substring(0, splitIndex);
    const value = part.substring(splitIndex + 1).replace(REGEX_UNESCAPE_WIFI, '$1');

    if (key === 'S') {
      result.ssid = value;
    } else if (key === 'P') {
      result.password = value;
    } else if (key === 'T') {
      const encryption = WIFI_ENCRYPTIONS.get(value);
      if (encryption) result.encryption = encryption;
    }
  }

  return result;
}
