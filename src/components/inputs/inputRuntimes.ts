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
import type { QRGeneratorContract, QRPayloadDataMap } from '@/packages/qr-payload/core';
import { UrlContract, TextContract, registerContractEntry } from '@/packages/qr-payload/contracts';
import { findBlockingViolation } from './linkViolations';

/**
 * Co-located payload contract and form validator for one QR type.
 * Registered synchronously on the type's own landing page or loaded on demand
 * when switching to or scanning that type in place.
 */
export interface InputRuntime<K extends QRType = QRType> {
  type: K;
  contract: QRGeneratorContract<QRPayloadDataMap[K]>;
  validate: (data: QRPayloadDataMap[K]) => string | null;
}

/** Discriminated union of all QR type input runtimes. */
export type AnyInputRuntime = { [K in QRType]: InputRuntime<K> }[QRType];

type RuntimeStore = { [K in QRType]?: InputRuntime<K> };
type PendingRuntimeStore = Partial<Record<QRType, Promise<void>>>;

const urlRuntime: InputRuntime<typeof QRType.URL> = {
  type: QRType.URL,
  contract: UrlContract,
  validate: (data) => findBlockingViolation(QRType.URL, data),
};

const textRuntime: InputRuntime<typeof QRType.TEXT> = {
  type: QRType.TEXT,
  contract: TextContract,
  validate: (data) => findBlockingViolation(QRType.TEXT, data),
};

const registeredRuntimes: RuntimeStore = {
  [QRType.URL]: urlRuntime,
  [QRType.TEXT]: textRuntime,
};

const pendingRuntimeLoads: PendingRuntimeStore = {};

/**
 * Synchronously registers a type's payload contract and form validator so
 * `INPUT_REGISTRY`, `useInputLogic`, and `QRCanvas` can use them immediately.
 *
 * @param runtime - The type's co-located payload contract and form validator.
 */
export function registerInputRuntime(runtime: AnyInputRuntime): void {
  Object.assign(registeredRuntimes, { [runtime.type]: runtime });
  registerContractEntry(runtime);
}

/**
 * Returns the currently registered input runtime for `type`, or `undefined` if not yet loaded.
 *
 * @param type - The QR type.
 * @returns The registered runtime, or undefined.
 */
export function getInputRuntime<K extends QRType>(type: K): InputRuntime<K> | undefined {
  return Object.prototype.hasOwnProperty.call(registeredRuntimes, type) ? registeredRuntimes[type] : undefined;
}

async function importRuntimeForType(type: QRType): Promise<void> {
  switch (type) {
    case QRType.URL:
    case QRType.TEXT:
      return;
    case QRType.WIFI: {
      const { wifiInputRuntime } = await import('./WifiInput');
      registerInputRuntime(wifiInputRuntime);
      return;
    }
    case QRType.EMAIL: {
      const { emailInputRuntime } = await import('./EmailInput');
      registerInputRuntime(emailInputRuntime);
      return;
    }
    case QRType.VCARD: {
      const { vcardInputRuntime } = await import('./VCardInput');
      registerInputRuntime(vcardInputRuntime);
      return;
    }
    case QRType.PHONE: {
      const { phoneInputRuntime } = await import('./PhoneInput');
      registerInputRuntime(phoneInputRuntime);
      return;
    }
    case QRType.SMS: {
      const { smsInputRuntime } = await import('./SmsInput');
      registerInputRuntime(smsInputRuntime);
      return;
    }
    case QRType.PAYMENT: {
      const { paymentInputRuntime } = await import('./paymentRuntime');
      registerInputRuntime(paymentInputRuntime);
      return;
    }
    case QRType.EVENT: {
      const { eventInputRuntime } = await import('./eventRuntime');
      registerInputRuntime(eventInputRuntime);
      return;
    }
    case QRType.LOCATION: {
      const { locationInputRuntime } = await import('./LocationInput');
      registerInputRuntime(locationInputRuntime);
      return;
    }
    case QRType.MEETING: {
      const { meetingInputRuntime } = await import('./MeetingInput');
      registerInputRuntime(meetingInputRuntime);
      return;
    }
    case QRType.SOCIAL: {
      const { socialInputRuntime } = await import('./SocialInput');
      registerInputRuntime(socialInputRuntime);
      return;
    }
    case QRType.BULK_CSV: {
      const { bulkCsvInputRuntime } = await import('./bulkCsvRuntime');
      registerInputRuntime(bulkCsvInputRuntime);
      return;
    }
  }
}

/**
 * Loads and registers the input runtime (payload contract + form validator) for `type`
 * on demand. Deduplicates concurrent loads for the same type.
 *
 * @param type - The QR type to load.
 * @returns The loaded runtime, or undefined.
 */
export async function loadInputRuntime<K extends QRType>(type: K): Promise<InputRuntime<K> | undefined> {
  const existing = getInputRuntime(type);
  if (existing) return existing;

  let load = pendingRuntimeLoads[type];
  if (!load) {
    load = importRuntimeForType(type).catch((err: unknown) => {
      delete pendingRuntimeLoads[type];
      throw err;
    });
    pendingRuntimeLoads[type] = load;
  }

  await load;
  return getInputRuntime(type);
}

/**
 * Loads and registers all 13 input runtimes (used by test suites that exercise every type synchronously).
 * @internal
 */
export async function loadAllInputRuntimes(): Promise<void> {
  await Promise.all(Object.values(QRType).map((type) => loadInputRuntime(type)));
}
