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

import type { QRGeneratorContract } from '../types';
import { type WifiData, WifiEncryption, WifiEapMethod, WifiEapPhase2, QRType } from '@/packages/core/types';
import { parseWifiEncryption, tokenizeWifiPayload } from '../wifiTokens';

const REGEX_ESCAPE_WIFI = /([\\;,":])/g;

/**
 * Escapes specific special characters in a WIFI SSID or password string.
 * @param str - The raw SSID or password string, which can be undefined.
 * @returns The escaped WIFI parameter string.
 */
const escapeWifi = (str: string | undefined): string => {
  if (!str) return '';
  return str.replace(REGEX_ESCAPE_WIFI, '\\$1');
};

const EAP_METHODS: ReadonlySet<string> = new Set<string>(Object.values(WifiEapMethod));
const EAP_PHASE2_METHODS: ReadonlySet<string> = new Set<string>(Object.values(WifiEapPhase2));

const isEapMethod = (value: string): value is WifiEapMethod => EAP_METHODS.has(value);

const isEapPhase2 = (value: string): value is WifiEapPhase2 => EAP_PHASE2_METHODS.has(value);

/**
 * Hydrates WifiData from a raw string.
 */
export const hydrateWifiData = (raw: string): WifiData => {
  const result: WifiData = {
    ssid: '',
    password: '',
    encryption: WifiEncryption.WPA,
    hidden: false,
    eapIdentity: '',
  };

  for (const { key, value } of tokenizeWifiPayload(raw)) {
    switch (key) {
      case 'S':
        result.ssid = value;
        break;
      case 'P':
        result.password = value;
        break;
      case 'T': {
        const encryption = parseWifiEncryption(value);
        if (encryption) {
          result.encryption = encryption;
        }
        break;
      }
      case 'H':
        result.hidden = value.toLowerCase() === 'true';
        break;
      case 'I':
        result.eapIdentity = value;
        break;
      case 'E': {
        const method = value.toUpperCase();
        if (isEapMethod(method)) {
          result.eapMethod = method;
        }
        break;
      }
      case 'PH2': {
        const phase2 = value.toUpperCase();
        if (isEapPhase2(phase2)) {
          result.eapPhase2 = phase2;
        }
        break;
      }
    }
  }

  return result;
};

/**
 * Constructs the `WIFI:` string. A blank network name gives `''` (the `S:` field is required),
 * so the generator shows its sample state instead of a code that joins nothing (#1272).
 */
export const constructWifiString = (data: WifiData): string => {
  if (!data || !data.ssid?.trim()) return '';

  // Validate encryption type to prevent injection
  const encryption = Object.values(WifiEncryption).includes(data.encryption)
    ? data.encryption
    : WifiEncryption.WPA;

  const parts = [`T:${encryption}`, `S:${escapeWifi(data.ssid)}`];

  if (encryption === WifiEncryption.WPA2_EAP) {
    // Android's WIFI parser needs `E:` (EAP method) to join enterprise networks.
    const method = data.eapMethod && isEapMethod(data.eapMethod) ? data.eapMethod : WifiEapMethod.PEAP;
    const phase2 =
      data.eapPhase2 !== undefined && isEapPhase2(data.eapPhase2)
        ? data.eapPhase2
        : WifiEapPhase2.MSCHAPV2;
    parts.push(`E:${method}`);
    // EAP-TLS and EAP-PWD have no inner authentication.
    if (phase2 && method !== WifiEapMethod.TLS && method !== WifiEapMethod.PWD) {
      parts.push(`PH2:${phase2}`);
    }
    parts.push(`I:${escapeWifi(data.eapIdentity)}`);
  }

  if (encryption !== WifiEncryption.NOPASS) {
    parts.push(`P:${escapeWifi(data.password)}`);
  }

  // Only include hidden flag if true, as some scanners fail on H:false
  if (data.hidden) {
    parts.push(`H:true`);
  }

  return `WIFI:${parts.join(';')};;`;
};

/**
 * Says why a WPA-Personal password can never join, or `undefined` when it can. A passphrase is
 * 8 to 63 characters; a raw key is exactly 64 hex digits. Enterprise, WEP and open networks
 * have no such rule.
 */
export const wifiPassphraseProblem = (
  encryption: WifiEncryption,
  password: string | undefined
): string | undefined => {
  if (encryption !== WifiEncryption.WPA || !password) {
    return undefined;
  }

  const len = password.length;
  if ((len >= 8 && len <= 63) || (len === 64 && /^[0-9a-fA-F]{64}$/.test(password))) {
    return undefined;
  }

  return "WPA passwords are 8 to 63 characters, or a 64-character hexadecimal key. Phones can't join with this one.";
};

export const WifiContract: QRGeneratorContract<WifiData> = {
  type: QRType.WIFI,
  construct: constructWifiString,
  hydrate: hydrateWifiData,
  matches: (raw: string) => Boolean(raw && typeof raw === 'string' && /^wifi:/i.test(raw.trim())),
  validate: () => [],
};
