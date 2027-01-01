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
import type { AnyInputRuntime } from './inputRuntimes';

/**
 * Dynamically imports the co-located payload contract and form validator for `type`.
 * Kept separate from `inputRuntimes.ts` so the synchronous runtime store never pulls
 * Vite's dynamic-import map for all 11 input chunks into the generator startup shell.
 * @param type - The QR type whose runtime should be loaded.
 * @returns The loaded input runtime, or undefined for built-in URL/Text types.
 */
export async function importRuntimeForType(type: QRType): Promise<AnyInputRuntime | undefined> {
  switch (type) {
    case QRType.URL:
    case QRType.TEXT:
      return undefined;
    case QRType.WIFI: {
      const { wifiInputRuntime } = await import('./WifiInput');
      return wifiInputRuntime;
    }
    case QRType.EMAIL: {
      const { emailInputRuntime } = await import('./EmailInput');
      return emailInputRuntime;
    }
    case QRType.VCARD: {
      const { vcardInputRuntime } = await import('./VCardInput');
      return vcardInputRuntime;
    }
    case QRType.PHONE: {
      const { phoneInputRuntime } = await import('./PhoneInput');
      return phoneInputRuntime;
    }
    case QRType.SMS: {
      const { smsInputRuntime } = await import('./SmsInput');
      return smsInputRuntime;
    }
    case QRType.PAYMENT: {
      const { paymentInputRuntime } = await import('./paymentRuntime');
      return paymentInputRuntime;
    }
    case QRType.EVENT: {
      const { eventInputRuntime } = await import('./eventRuntime');
      return eventInputRuntime;
    }
    case QRType.LOCATION: {
      const { locationInputRuntime } = await import('./LocationInput');
      return locationInputRuntime;
    }
    case QRType.MEETING: {
      const { meetingInputRuntime } = await import('./MeetingInput');
      return meetingInputRuntime;
    }
    case QRType.SOCIAL: {
      const { socialInputRuntime } = await import('./SocialInput');
      return socialInputRuntime;
    }
    case QRType.BULK_CSV: {
      const { bulkCsvInputRuntime } = await import('./bulkCsvRuntime');
      return bulkCsvInputRuntime;
    }
  }
}
