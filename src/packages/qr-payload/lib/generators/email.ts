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

import type { EmailData, QRGeneratorContract } from '../types';
import { QRType } from '@/packages/core/types';
import { CONTAINMENT_PROFILES } from '../containment';
import {
  MATMSG_KNOWN_KEYS,
  parseProtocol,
  safeDecodeURIComponent,
  splitMatmsgSegments,
} from '../uriParser';

const MAX_EMAIL_ADDRESS_LENGTH = 254;

export interface EmailListErrorOptions {
  required?: boolean;
}

/**
 * A sentence for the person when an address list has a malformed entry or is missing when required, else null.
 */
export const emailListError = (
  value: string | undefined,
  options?: EmailListErrorOptions
): string | null => {
  if (!value || !value.trim()) {
    if (options?.required) {
      return 'Add at least one recipient address.';
    }
    return null;
  }

  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    if (options?.required) {
      return 'Add at least one recipient address.';
    }
    return null;
  }

  for (const entry of entries) {
    if (entry.length > MAX_EMAIL_ADDRESS_LENGTH) {
      return `"${entry}" is too long for an email address (maximum ${MAX_EMAIL_ADDRESS_LENGTH} characters).`;
    }
    if (!CONTAINMENT_PROFILES.EMAIL.test(entry)) {
      return `"${entry}" is not an email address. Separate several addresses with commas.`;
    }
  }

  return null;
};

/**
 * Percent-encodes a mailto recipient (RFC 6068) so that `?`, `&`, `#`, `%` and
 * whitespace in the address cannot start a query, inject a header or open a
 * fragment. `@` and `+` are left as-is because RFC 6068 allows them unencoded.
 * @param address - The raw recipient address.
 * @returns The encoded recipient for the mailto path.
 */
const encodeMailtoRecipient = (address: string): string => {
  return address
    .split(',')
    .map((recipient) => recipient.trim())
    .filter(Boolean)
    .map((recipient) => encodeURIComponent(recipient).replace(/%40/g, '@').replace(/%2B/gi, '+'))
    .join(',');
};

/** RFC 6068 §5: line breaks in a mailto body are written as CRLF (`%0D%0A`). */
const toCrlf = (text: string): string => text.replace(/\r\n|\r|\n/g, '\r\n');

/** Mail headers QRCraftly writes or reads; anything else in a mailto query is refused. */
const MAILTO_HEADERS = new Set(['to', 'cc', 'bcc', 'subject', 'body']);

/**
 * Constructs the mailto string for Email QR code.
 */
export const constructEmailString = (data: EmailData): string => {
  // Nothing typed yet: no code, so the generator shows its sample state (#1272).
  if (!data || ![data.email, data.cc, data.bcc, data.subject, data.body].some((field) => field?.trim())) return '';

  const params: string[] = [];

  const cc = data.cc?.trim();
  if (cc) {
    params.push(`cc=${encodeURIComponent(cc)}`);
  }

  const bcc = data.bcc?.trim();
  if (bcc) {
    params.push(`bcc=${encodeURIComponent(bcc)}`);
  }

  params.push(`subject=${encodeURIComponent(data.subject || '')}`);
  params.push(`body=${encodeURIComponent(toCrlf(data.body || ''))}`);

  return `mailto:${encodeMailtoRecipient(data.email || '')}?${params.join('&')}`;
};

/**
 * Hydrates EmailData from a raw string.
 */
export const hydrateEmailData = (raw: string): EmailData => {
  const result: EmailData = {
    email: '',
    cc: '',
    bcc: '',
    subject: '',
    body: '',
  };

  const parsed = parseProtocol(raw);
  if (!parsed) return result;

  if (parsed.scheme === 'matmsg') {
    result.email = parsed.path;
    result.subject = parsed.params.get('SUB') || '';
    result.body = parsed.params.get('BODY') || '';
    return result;
  }

  if (parsed.scheme === 'mailto') {
    // Header names are case-insensitive and `to=` adds recipients (RFC 6068 §2), so both are
    // folded into the To field.
    result.email = [safeDecodeURIComponent(parsed.path), parsed.params.get('to') || '']
      .flatMap((list) => list.split(','))
      .map((recipient) => recipient.trim())
      .filter(Boolean)
      .join(',');
    result.cc = parsed.params.get('cc') || '';
    result.bcc = parsed.params.get('bcc') || '';
    result.subject = parsed.params.get('subject') || '';
    result.body = (parsed.params.get('body') || '').replace(/\r\n?/g, '\n');
  }

  return result;
};

export const EmailContract: QRGeneratorContract<EmailData> = {
  type: QRType.EMAIL,
  construct: constructEmailString,
  hydrate: hydrateEmailData,
  matches: (raw: string) => Boolean(raw && typeof raw === 'string' && /^(?:mailto|matmsg):/i.test(raw.trim())),
  validate: (raw: string) => {
    const violations: string[] = [];
    const trimmed = raw.trim();
    if (!trimmed) {
      violations.push('EMAIL_STRUCTURE_VIOLATION');
      return violations;
    }

    const parsed = parseProtocol(trimmed);
    if (!parsed) {
      // Fallback for raw email addresses
      if (emailListError(trimmed, { required: true })) {
        violations.push('EMAIL_STRUCTURE_VIOLATION');
      }
      return violations;
    }

    // Check scheme validity
    if (parsed.scheme !== 'mailto' && parsed.scheme !== 'matmsg') {
      violations.push('EMAIL_STRUCTURE_VIOLATION');
      return violations;
    }

    // Validate email address (mailto recipients are percent-encoded, RFC 6068)
    if (parsed.scheme === 'mailto') {
      const hydrated = hydrateEmailData(trimmed);
      if (
        emailListError(hydrated.email, { required: true }) ||
        emailListError(hydrated.cc) ||
        emailListError(hydrated.bcc)
      ) {
        violations.push('EMAIL_STRUCTURE_VIOLATION');
      }
    } else if (parsed.scheme === 'matmsg') {
      if (emailListError(parsed.path, { required: true })) {
        violations.push('EMAIL_STRUCTURE_VIOLATION');
      }
    }

    // Deep metadata delimiter validation
    if (parsed.scheme === 'matmsg') {
      const segments = splitMatmsgSegments(trimmed);

      for (const segment of segments) {
        const colonIndex = segment.indexOf(':');
        if (colonIndex <= 0) {
          violations.push('DELIMITER_VIOLATION');
          break;
        }
        const key = segment.substring(0, colonIndex).toUpperCase();
        if (!MATMSG_KNOWN_KEYS.has(key)) {
          violations.push('DELIMITER_VIOLATION');
          break;
        }
      }
    } else if (parsed.scheme === 'mailto') {
      const queryIdx = trimmed.indexOf('?');
      if (queryIdx !== -1) {
        const query = trimmed.substring(queryIdx + 1);
        // Second '?' in query indicates unescaped delimiter
        if (query.includes('?')) {
          violations.push('DELIMITER_VIOLATION');
        } else {
          // A header other than to, cc, bcc, subject or body, or an empty one, means an `&` in a
          // value was not encoded.
          const pairs = query.split('&');
          const unknownHeader = pairs.some((pair) => {
            const eq = pair.indexOf('=');
            const header = safeDecodeURIComponent(eq === -1 ? pair : pair.substring(0, eq)).toLowerCase();
            return !MAILTO_HEADERS.has(header);
          });
          if (unknownHeader) {
            violations.push('DELIMITER_VIOLATION');
          }
        }
      }
    }

    // Deduplicate violations
    return Array.from(new Set(violations));
  },
};

