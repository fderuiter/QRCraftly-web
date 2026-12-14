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

import { type QRConfig, QRType } from '@/packages/core/types';
import type { QRGeneratorContract, QRPayloadDataMap } from './types';
import { identifyProtocol } from './protocol';
import { validateConfigBase } from './baseValidation';
import { PAYLOAD_DESCRIBERS } from './typeLabels';
import { UrlContract } from './generators/url';
import { TextContract } from './generators/text';

export { UrlContract, TextContract };

export type ContractEntry = {
  [K in QRType]: {
    type: K;
    contract: QRGeneratorContract<QRPayloadDataMap[K]>;
  };
}[QRType];

type ContractStore = { [K in QRType]?: QRGeneratorContract<QRPayloadDataMap[K]> };
type PendingStore = Partial<Record<QRType, Promise<void>>>;

const VALID_QR_TYPES: ReadonlySet<string> = new Set(Object.values(QRType));

const registeredContracts: ContractStore = {
  [QRType.URL]: UrlContract,
  [QRType.TEXT]: TextContract,
};

const pendingLoads: PendingStore = {};

function isKnownQRType(value: string): value is QRType {
  return VALID_QR_TYPES.has(value);
}

/**
 * Registers a generator contract for a QR type so synchronous validation and
 * payload helpers can use it without triggering a dynamic import.
 *
 * @param type - The QR type.
 * @param contract - The generator contract for that type.
 */
export function registerGeneratorContract<K extends QRType>(
  type: K,
  contract: QRGeneratorContract<QRPayloadDataMap[K]>,
): void {
  Object.assign(registeredContracts, { [type]: contract });
}

/**
 * Registers a paired `{ type, contract }` entry without requiring a caller to narrow `K`.
 *
 * @param entry - The paired QR type and generator contract.
 */
export function registerContractEntry(entry: ContractEntry): void {
  Object.assign(registeredContracts, { [entry.type]: entry.contract });
}

/**
 * Returns the currently registered generator contract for `type`, or `undefined`
 * if that type's contract has not been loaded/registered yet.
 *
 * @param type - The QR type to look up.
 * @returns The registered contract, or undefined.
 */
export function getRegisteredContract<K extends QRType>(
  type: K,
): QRGeneratorContract<QRPayloadDataMap[K]> | undefined {
  return Object.prototype.hasOwnProperty.call(registeredContracts, type) ? registeredContracts[type] : undefined;
}

/**
 * Removes a registered contract in tests so dynamic contract loading can be verified.
 *
 * @param type - The QR type to unregister (URL and TEXT remain eager defaults).
 * @internal
 */
export function unregisterGeneratorContractForTest(type: QRType): void {
  if (type === QRType.URL || type === QRType.TEXT) return;
  delete registeredContracts[type];
  delete pendingLoads[type];
}

async function importContractForType(type: QRType): Promise<QRGeneratorContract<QRPayloadDataMap[QRType]> | undefined> {
  switch (type) {
    case QRType.URL:
      return UrlContract;
    case QRType.TEXT:
      return TextContract;
    case QRType.WIFI: {
      const { WifiContract } = await import('./generators/wifi');
      registerGeneratorContract(QRType.WIFI, WifiContract);
      return WifiContract;
    }
    case QRType.EMAIL: {
      const { EmailContract } = await import('./generators/email');
      registerGeneratorContract(QRType.EMAIL, EmailContract);
      return EmailContract;
    }
    case QRType.VCARD: {
      const { VCardContract } = await import('./generators/vcard');
      registerGeneratorContract(QRType.VCARD, VCardContract);
      return VCardContract;
    }
    case QRType.PHONE: {
      const { PhoneContract } = await import('./generators/phone');
      registerGeneratorContract(QRType.PHONE, PhoneContract);
      return PhoneContract;
    }
    case QRType.SMS: {
      const { SmsContract } = await import('./generators/sms');
      registerGeneratorContract(QRType.SMS, SmsContract);
      return SmsContract;
    }
    case QRType.PAYMENT: {
      const { PaymentContract } = await import('./generators/payment');
      registerGeneratorContract(QRType.PAYMENT, PaymentContract);
      return PaymentContract;
    }
    case QRType.EVENT: {
      const { EventContract } = await import('./generators/event');
      registerGeneratorContract(QRType.EVENT, EventContract);
      return EventContract;
    }
    case QRType.LOCATION: {
      const { LocationContract } = await import('./generators/location');
      registerGeneratorContract(QRType.LOCATION, LocationContract);
      return LocationContract;
    }
    case QRType.MEETING: {
      const { MeetingContract } = await import('./generators/meeting');
      registerGeneratorContract(QRType.MEETING, MeetingContract);
      return MeetingContract;
    }
    case QRType.SOCIAL: {
      const { SocialContract } = await import('./generators/social');
      registerGeneratorContract(QRType.SOCIAL, SocialContract);
      return SocialContract;
    }
    case QRType.BULK_CSV: {
      const { BulkCsvContract } = await import('./generators/bulkCsv');
      registerGeneratorContract(QRType.BULK_CSV, BulkCsvContract);
      return BulkCsvContract;
    }
    default:
      return undefined;
  }
}

/**
 * Loads and registers the generator contract for `type` on demand using a per-type
 * dynamic import. Deduplicates concurrent loads for the same type.
 *
 * @param type - The QR type whose contract should be loaded.
 * @returns The loaded contract, or undefined for an unknown type.
 */
export async function loadGeneratorContract<K extends QRType>(
  type: K,
): Promise<QRGeneratorContract<QRPayloadDataMap[K]> | undefined> {
  const existing = getRegisteredContract(type);
  if (existing) return existing;
  if (!isKnownQRType(type)) return undefined;

  let load = pendingLoads[type];
  if (!load) {
    load = importContractForType(type)
      .then(() => undefined)
      .catch((err: unknown) => {
        delete pendingLoads[type];
        throw err;
      });
    pendingLoads[type] = load;
  }

  await load;
  return getRegisteredContract(type);
}

/** Result of synchronous registry-backed config validation. */
export interface RegistryValidationResult {
  /** Violations detected synchronously by universal containment and any registered contract. */
  violations: string[];
  /**
   * The effective QRType whose contract is not yet registered, or `null` if validation is complete.
   * Callers must load this contract via `loadGeneratorContract(pendingType)` before encoding.
   */
  pendingType: QRType | null;
}

/**
 * Validates a QR configuration using universal containment checks synchronously and,
 * when registered, the effective type's generator contract synchronously. If the type's
 * contract is not yet registered, reports `pendingType` so the caller can load it before encoding.
 *
 * @param config - The QR code configuration to validate.
 * @returns Violations found synchronously and any pending contract type.
 */
export function validateConfigWithRegistry(config: QRConfig): RegistryValidationResult {
  const violations = validateConfigBase(config);
  if (!config.value) {
    return { violations, pendingType: null };
  }

  const effectiveType = config.type || identifyProtocol(config.value) || QRType.TEXT;
  if (!isKnownQRType(effectiveType)) {
    return { violations, pendingType: null };
  }

  const contract = getRegisteredContract(effectiveType);
  if (!contract) {
    return { violations, pendingType: effectiveType };
  }

  if (typeof contract.validate === 'function') {
    try {
      violations.push(...contract.validate(config.value));
    } catch {
      // Proactive resilience: capture generator validation errors gracefully
    }
  }

  return { violations: Array.from(new Set(violations)), pendingType: null };
}

/**
 * Validates a QR configuration asynchronously, loading the effective type's generator
 * contract on demand if it is not yet registered.
 *
 * @param config - The QR code configuration to validate.
 * @returns List of security/structural violation messages or codes.
 */
export async function validateConfigAsync(config: QRConfig): Promise<string[]> {
  const initial = validateConfigWithRegistry(config);
  if (!initial.pendingType) return initial.violations;
  await loadGeneratorContract(initial.pendingType);
  return validateConfigWithRegistry(config).violations;
}

/**
 * Returns a short plain-text description of a payload, loading the type's generator
 * contract on demand if it is not yet registered.
 *
 * @param type - The QR type.
 * @param value - The raw encoded QR string.
 * @returns Short description string.
 */
export async function getQrTypeDescriptionAsync<K extends QRType>(type: K, value: string): Promise<string> {
  if (!value) return '';
  if (!isKnownQRType(type)) return value;
  try {
    const contract = await loadGeneratorContract(type);
    if (!contract) return value;
    const data = contract.hydrate(value);
    if (!data) return value;
    return PAYLOAD_DESCRIBERS[type](data);
  } catch {
    return value;
  }
}
