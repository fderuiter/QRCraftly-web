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

import { sanitizeFileName } from '@/packages/core/files';
import { CONTAINMENT_PROFILES } from './containment';
import { VCARD_SOCIAL_FIELDS } from './vcardSocial';
import { type CARD_FIELDS, cardFieldsFor, constructVCardString, vCardFieldError } from './generators/vcard';
import type { VCardData } from './types';

type ContactField = (typeof CARD_FIELDS)[number];
type ContactFileProblem = { field?: ContactField; message: string };

export type ContactFileFormat = NonNullable<VCardData['version']>;
export type ValidatedContact = { card: VCardData; name: string; version: ContactFileFormat };
export type PreparedContactFile = { ok: true; name: string; content: string; extension: string; mime: string };
type ContactValidationResult = ({ ok: true } & ValidatedContact) | { ok: false; problems: ContactFileProblem[] };
type ContactFileResult = PreparedContactFile | { ok: false; problems: ContactFileProblem[] };

const CONTACT_FILE_MIME = 'text/vcard;charset=utf-8';

/** Returns a safe stem, leaving room for the extension and any collision suffix. */
export function contactFileStem(name: string): string {
  return sanitizeFileName(name, { fallback: 'contact', stem: true, maxBytes: 180 });
}

/** Validates and normalizes a contact draft without serializing its vCard or MECard text. */
export function validateContactFile(draft: Partial<VCardData>, version: ContactFileFormat = '3.0'): ContactValidationResult {
  const card: VCardData = {
    firstName: '', lastName: '', organization: '', title: '', phone: '', email: '', website: '',
    street: '', city: '', zip: '', country: '', ...draft, version,
  };
  const problems: ContactFileProblem[] = [];
  for (const field of cardFieldsFor(version)) {
    if (version === '2.1' && VCARD_SOCIAL_FIELDS.some(key => key === field)) continue;
    const value = card[field];
    if (!value) continue;
    const error = vCardFieldError(field, value);
    if (error) problems.push({ field, message: error });
    else if (CONTAINMENT_PROFILES.BIDI_CONTROL.test(value)) {
      problems.push({ field, message: 'Remove hidden text-direction characters.' });
    } else if (field !== 'note' && /[\r\n\t]/.test(value)) {
      problems.push({ field, message: 'Enter this value on one line.' });
    } else if (field === 'email' && value.trim() && !CONTAINMENT_PROFILES.EMAIL.test(value.trim())) {
      problems.push({ field, message: 'Enter one email address, such as name@example.com.' });
    }
    card[field] = value.trim();
  }

  const name = [card.firstName, card.lastName].filter(Boolean).join(' ') || card.organization;
  if (!name) problems.push({ message: 'Enter a first name, last name, or organization.' });
  if (problems.length) return { ok: false, problems };
  return { ok: true, card, name, version };
}

/** Formats a validated contact into a downloadable vCard or MECard file payload. */
export function formatContactFile({ card, name, version }: ValidatedContact): PreparedContactFile {
  const content = constructVCardString(card, 'file');
  return version === 'mecard'
    ? { ok: true, name, content, extension: '.txt', mime: 'text/plain;charset=utf-8' }
    : { ok: true, name, content: content + '\r\n', extension: '.vcf', mime: CONTACT_FILE_MIME };
}

/** Validates a contact draft independently of its QR format and prepares a single file. */
export function prepareContactFile(draft: Partial<VCardData>, version: ContactFileFormat = '3.0'): ContactFileResult {
  const validated = validateContactFile(draft, version);
  return validated.ok ? formatContactFile(validated) : validated;
}
