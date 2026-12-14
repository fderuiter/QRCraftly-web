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
import { parseWifiEncryption, tokenizeWifiPayload } from './wifiTokens';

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

  for (const { key, value } of tokenizeWifiPayload(raw)) {
    if (key === 'S') {
      result.ssid = value;
    } else if (key === 'P') {
      result.password = value;
    } else if (key === 'T') {
      const encryption = parseWifiEncryption(value);
      if (encryption) result.encryption = encryption;
    }
  }

  return result;
}
