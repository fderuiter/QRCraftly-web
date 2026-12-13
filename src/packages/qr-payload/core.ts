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

/**
 * Lightweight runtime entry point for `@/packages/qr-payload`.
 * Never imports `./lib/registry` or any of the 13 generator contracts so startup
 * chunks stay small on single-type and non-generator routes.
 */
export { sanitizeConfig, validateConfigBase } from './lib/baseValidation';
export { getQrTypeLabel } from './lib/typeLabels';
export { getSamplePayload, SAMPLE_PAYLOADS } from './lib/samplePayloads';
export { parseWifiSummary, type WifiSummary } from './lib/wifiBasic';
export { MAX_BULK_CSV_ROWS } from './lib/bulkCsv/limits';
export { describeViolation } from './lib/violations';
export { identifyProtocol, parseProtocol, CONTAINMENT_PROFILES } from './lib/protocol';
export {
  CalendarProvider,
  CryptoNetwork,
  SocialPlatform,
  type BulkContactMapping,
  type BulkCsvData,
  type EmailData,
  type EventData,
  type LocationData,
  type MeetingData,
  type PaymentData,
  type PhoneData,
  type QRGeneratorContract,
  type QRPayloadDataMap,
  type SmsData,
  type SocialData,
  type TextData,
  type UrlData,
  type VCardData,
} from './lib/types';
