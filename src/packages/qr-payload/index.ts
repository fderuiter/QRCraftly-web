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

// High-level polymorphic API seam
/** @publicApi */
export { formatPayload, validatePayload } from './lib/registry';
export type { QRPayloadDataMap } from './lib/registry';

// Config validation & sanitization
/** @publicApi */
export { validateConfig } from './lib/validators';

// Plain-language messages for violation codes

// Type-aware sample fallback payloads
export { getSamplePayload } from './lib/samplePayloads';

// Protocol & containment profiles
/** @publicApi */
export { identifyProtocol } from './lib/protocol';

// RFC escaping & datetime utilities

// Concrete generator contracts & individual helpers
export type { EmailListErrorOptions } from './lib/generators/email';
/** @publicApi */
export { VCardContract } from './lib/generators/vcard';
/** @publicApi */
export { socialPlatformForHost } from './lib/vcardSocial';
export type { VCardSocialField } from './lib/vcardSocial';
/** @publicApi */
export { PAYMENT_NETWORK_CAPABILITIES } from './lib/paymentCapabilities';
export type { PaymentNetworkCapability } from './lib/paymentCapabilities';
export type { GoogleDateConfig, OutlookDateConfig, YahooDateConfig } from './lib/generators/event';
// The Bulk CSV payload rules (#1599): the CSV parser, how a cell becomes a payload and the row the
// live preview encodes. The bulk-csv package builds the batch on top of them.
export type { CsvRow, CsvTable, ParseCsvOptions } from './lib/bulkCsv/csv';
export type { BulkContentType } from './lib/bulkCsv/cell';
export type { BulkCsvPreview, PickColumnOptions, PreviewRowOptions } from './lib/bulkCsv/preview';
export type { BulkContactFieldDescriptor, BulkContactFieldGroup } from './lib/bulkCsv/contactMapping';

// Wallet address checksums (Base58Check, bech32/bech32m, EIP-55)
export type { AddressCheck } from './lib/cryptoAddress';

// IBAN validation (ISO 13616 mod-97)

// Meeting invite URL parsing (Zoom, Teams, Google Meet)

// Screen-reader labels and descriptions for QR types

// Payload data types and the generator contract
export type { BulkContactMapping, BulkCsvData, EmailData, EventData, LocationData, MeetingData, PaymentData, PhoneData, QRGeneratorContract, SmsData, SocialData, TextData, UrlData, VCardData } from './lib/types';
