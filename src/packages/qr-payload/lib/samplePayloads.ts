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

/**
 * Default type-aware sample fallback payload strings for all 13 QR types.
 * Pre-formatted statically so callers never pull the full generator registry at startup.
 */
export const SAMPLE_PAYLOADS: Record<QRType, string> = {
  [QRType.URL]: 'https://qrcraftly.com',
  [QRType.TEXT]: 'Welcome to QRCraftly! Customize colors, frames, and patterns.',
  [QRType.BULK_CSV]: 'https://qrcraftly.com/',
  [QRType.WIFI]: 'WIFI:T:WPA;S:QRCraftly_Guest;P:examplepass123;;',
  [QRType.VCARD]:
    'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Doe;Jane;;;\r\nFN:Jane Doe\r\nORG:QRCraftly\r\nTITLE:Product Designer\r\nTEL;TYPE=CELL:+1 555-0199\r\nEMAIL:jane.doe@example.com\r\nURL:https://qrcraftly.com/\r\nADR:;;123 Tech Lane;San Francisco;;94105;USA\r\nEND:VCARD',
  [QRType.EMAIL]: 'mailto:hello@example.com?subject=Inquiry&body=Hello%20from%20QRCraftly!',
  [QRType.PHONE]: 'tel:+1555-0199',
  [QRType.SMS]: 'sms:+1555-0199?body=Hello%20from%20QRCraftly!',
  [QRType.PAYMENT]: 'bitcoin:1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa?amount=0.01&label=Coffee',
  [QRType.EVENT]:
    'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//QRCraftly//EN\r\nBEGIN:VEVENT\r\nUID:35f2c2e9790bbe9f@qrcraftly.com\r\nDTSTAMP:20261015T100000Z\r\nSUMMARY:QRCraftly Launch\r\nDTSTART:20261015T100000\r\nDTEND:20261015T120000\r\nLOCATION:San Francisco\\, CA\r\nDESCRIPTION:Sample Event Description\r\nEND:VEVENT\r\nEND:VCALENDAR',
  [QRType.LOCATION]: 'geo:37.7749,-122.4194',
  [QRType.MEETING]: 'https://meet.example.com/qrcraftly-demo',
  [QRType.SOCIAL]: 'https://instagram.com/qrcraftly',
};

/**
 * Returns the fallback sample payload string for a given QRType.
 *
 * @param type - The QRType enum value.
 * @returns The formatted sample payload string.
 */
export function getSamplePayload(type: QRType): string {
  return SAMPLE_PAYLOADS[type] ?? SAMPLE_PAYLOADS[QRType.URL];
}
