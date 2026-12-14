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

import type { QRGeneratorContract, QRPayloadDataMap } from './types';
import { QRType } from '@/packages/core/types';
import { identifyProtocol } from './protocol';
import { validatePayloadBase } from './baseValidation';
import { WifiContract } from './generators/wifi';
import { EmailContract } from './generators/email';
import { VCardContract } from './generators/vcard';
import { PhoneContract } from './generators/phone';
import { SmsContract } from './generators/sms';
import { PaymentContract } from './generators/payment';
import { EventContract } from './generators/event';
import { UrlContract } from './generators/url';
import { TextContract } from './generators/text';
import { LocationContract } from './generators/location';
import { MeetingContract } from './generators/meeting';
import { SocialContract } from './generators/social';
import { BulkCsvContract } from './generators/bulkCsv';

export type { QRPayloadDataMap };

const GENERATOR_CONTRACTS: { readonly [K in QRType]: QRGeneratorContract<QRPayloadDataMap[K]> } = {
  [QRType.WIFI]: WifiContract,
  [QRType.EMAIL]: EmailContract,
  [QRType.VCARD]: VCardContract,
  [QRType.PHONE]: PhoneContract,
  [QRType.SMS]: SmsContract,
  [QRType.PAYMENT]: PaymentContract,
  [QRType.EVENT]: EventContract,
  [QRType.URL]: UrlContract,
  [QRType.TEXT]: TextContract,
  [QRType.LOCATION]: LocationContract,
  [QRType.MEETING]: MeetingContract,
  [QRType.SOCIAL]: SocialContract,
  [QRType.BULK_CSV]: BulkCsvContract,
};

/**
 * Pure, statically initialized dictionary of all 13 QR code generator contracts, keyed by type.
 * Free from side-effects or dynamic runtime mutations.
 */
export const QR_GENERATORS: { readonly [K in QRType]: QRGeneratorContract<QRPayloadDataMap[K]> } = GENERATOR_CONTRACTS;

/**
 * Looks up a contract for a runtime `type`. The union of contracts collapses to a contract over
 * `unknown` data; payload shape is validated by the contract itself.
 * @param type - The QR type, which may come from untrusted input.
 * @returns The contract, or undefined for an unknown type.
 */
function getGenerator(type: QRType): QRGeneratorContract<unknown> | undefined {
  return Object.prototype.hasOwnProperty.call(QR_GENERATORS, type) ? QR_GENERATORS[type] : undefined;
}

/**
 * Formats structured payload data into an RFC-compliant QR string according to type.
 *
 * @param type - The target QRType.
 * @param data - The type-specific payload data structure.
 * @returns The constructed QR payload string.
 * @publicApi
 */
export function formatPayload(type: QRType, data: unknown): string {
  const generator = getGenerator(type);
  if (!generator) {
    throw new Error(`Unsupported QR type: ${type}`);
  }
  if (!data) {
    throw new TypeError(`Payload data is required for QR type: ${type}`);
  }
  return generator.construct(data);
}

/**
 * Validates a raw QR payload string, returning an array of security or structural violation codes.
 *
 * @param raw - The raw payload string to validate.
 * @param type - Optional explicit QRType. If omitted, protocol identification is used.
 * @returns An array of violation codes/messages. Empty array if valid.
 */
export function validatePayload(raw: string, type?: QRType): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const effectiveType = type || identifyProtocol(raw) || QRType.TEXT;
  const violations = validatePayloadBase(raw, effectiveType);

  const generator = getGenerator(effectiveType);

  if (generator && typeof generator.validate === 'function') {
    try {
      violations.push(...generator.validate(raw));
    } catch (_e) {
      // Proactive resilience: capture generator validation errors gracefully
    }
  }

  return Array.from(new Set(violations));
}
