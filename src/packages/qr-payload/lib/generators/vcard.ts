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

import type { VCardData, QRGeneratorContract } from '../types';
import { QRType } from '@/packages/core/types';
import { normalizeUrl, SafeUrlPipeline } from '@/packages/core/url';
import { validateUrlSchemePolicy } from '@/packages/core/security';
import { CONTAINMENT_PROFILES } from '../containment';
import { describeViolation } from '../violations';
import {
  escapeVCardEvent,
  unescapeVCardEvent,
  foldString,
  splitCompoundField,
  parseRFCProperties,
} from '../rfcHelper';
import { VCARD_SOCIAL_FIELDS, VCARD_SOCIAL_NETWORKS, socialFieldForParams, socialProfileUrl } from '../vcardSocial';

/**
 * Escapes special characters for MECard format.
 */
export const escapeMECard = (str: string | undefined): string => {
  if (!str) return '';
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/([:;,])/g, '\\$1');
};

/**
 * Unescapes special characters in MECard format.
 */
export const unescapeMECard = (str: string | undefined): string => {
  if (!str) return '';
  return str.replace(/\\([\\:;,nN])/g, (_match, ch: string) =>
    ch === 'n' || ch === 'N' ? '\n' : ch
  );
};

/**
 * Escapes a vCard 2.1 value: `\` and `;` are escaped (not `,`), and line breaks become spaces
 * because 2.1 has no `\n` escape (it would need quoted-printable).
 */
const escapeVCard21 = (str: string | undefined): string => {
  if (!str) return '';
  return str.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, ' ').replace(/;/g, '\\;');
};

/** Extracts uppercased phone type tokens from vCard 2.1 bare parameters and vCard 3.0/4.0 TYPE= parameters. */
const extractTelTypes = (params: string): ReadonlySet<string> => {
  const tokens = new Set<string>();
  for (const part of params.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) {
      tokens.add(trimmed.toUpperCase());
    } else if (trimmed.slice(0, eqIdx).trim().toUpperCase() === 'TYPE') {
      const rawVal = trimmed.slice(eqIdx + 1).trim().replace(/^"(.*)"$/, '$1');
      for (const token of rawVal.split(',')) {
        const normalized = token.trim().toUpperCase();
        if (normalized) tokens.add(normalized);
      }
    }
  }
  return tokens;
};

type PhoneSlot = 'phone' | 'workPhone' | 'homePhone' | 'fax';

const assignFirstEmptyPhone = (result: VCardData, slots: readonly PhoneSlot[], value: string): void => {
  for (const slot of slots) {
    if (!result[slot]) {
      result[slot] = value;
      return;
    }
  }
};

/**
 * Hydrates VCardData from a raw string (vCard or MECard format).
 */
export const hydrateVCardData = (raw: string): VCardData => {
  const result: VCardData = {
    version: '3.0',
    firstName: '',
    lastName: '',
    organization: '',
    title: '',
    phone: '',
    workPhone: '',
    homePhone: '',
    fax: '',
    note: '',
    email: '',
    website: '',
    street: '',
    city: '',
    state: '',
    zip: '',
    country: '',
    photo: '',
  };

  if (!raw || typeof raw !== 'string') return result;

  const trimmed = raw.trim();

  if (/^mecard:/i.test(trimmed)) {
    result.version = 'mecard';
    const content = trimmed.substring(7);
    const segments = splitCompoundField(content, ';');

    segments.forEach((segment) => {
      const colonIndex = segment.indexOf(':');
      if (colonIndex <= 0) return;

      const key = segment.substring(0, colonIndex).toUpperCase();
      const val = segment.substring(colonIndex + 1);

      switch (key) {
        case 'N': {
          const nParts = splitCompoundField(val, ',');
          result.lastName = unescapeMECard(nParts[0] || '');
          result.firstName = unescapeMECard(nParts[1] || '');
          break;
        }
        case 'ORG':
          result.organization = unescapeMECard(val);
          break;
        case 'TIL':
        case 'TITLE':
          result.title = unescapeMECard(val);
          break;
        case 'TEL':
          assignFirstEmptyPhone(result, ['phone', 'workPhone', 'homePhone', 'fax'], unescapeMECard(val));
          break;
        case 'NOTE':
          result.note = unescapeMECard(val);
          break;
        case 'EMAIL':
          result.email = unescapeMECard(val);
          break;
        case 'URL':
          result.website = unescapeMECard(val);
          break;
        case 'ADR': {
          const cleanVal = val.replace(/;/g, ',');
          const adrParts = splitCompoundField(cleanVal, ',');
          if (adrParts.length >= 7) {
            // DoCoMo's positional form: PO box, room, street, city, state, zip, country.
            result.street = unescapeMECard(adrParts[2] || '');
            result.city = unescapeMECard(adrParts[3] || '');
            result.state = unescapeMECard(adrParts[4] || '');
            result.zip = unescapeMECard(adrParts[5] || '');
            result.country = unescapeMECard(adrParts[6] || '');
          } else {
            // The one-line form QRCraftly writes: street, city, zip, country, empty ones left out.
            const [street = '', city = '', zip = '', country = ''] = adrParts
              .map((part) => unescapeMECard(part).trim())
              .filter(Boolean);
            Object.assign(result, { street, city, zip, country });
          }
          break;
        }
      }
    });

    return result;
  }

  if (!/begin:vcard/i.test(raw)) return result;

  const properties = parseRFCProperties(raw);
  let formattedName = '';

  properties.forEach(({ key, value, params }) => {
    switch (key) {
      case 'VERSION': {
        const v = value.trim();
        if (v === '2.1' || v === '3.0' || v === '4.0') {
          result.version = v;
        }
        break;
      }
      case 'N': {
        const nParts = splitCompoundField(value, ';');
        result.lastName = unescapeVCardEvent(nParts[0] || '');
        result.firstName = unescapeVCardEvent(nParts[1] || '');
        break;
      }
      case 'FN':
        formattedName = unescapeVCardEvent(value).trim();
        break;
      case 'ORG':
        // ORG is structured (name;unit;unit), so `Acme;` is just "Acme".
        result.organization = splitCompoundField(value, ';')
          .map((unit) => unescapeVCardEvent(unit).trim())
          .filter(Boolean)
          .join(', ');
        break;
      case 'TITLE':
        result.title = unescapeVCardEvent(value);
        break;
      case 'TEL': {
        const rawPhone = unescapeVCardEvent(value);
        // vCard 4.0 writes `TEL;VALUE=uri:tel:+1-555-0100`.
        const phone = /VALUE=uri/i.test(params) ? rawPhone.replace(/^tel:/i, '') : rawPhone;
        const types = extractTelTypes(params);
        // Check FAX before WORK/HOME so `TEL;TYPE=WORK,FAX:` maps to fax.
        if (types.has('FAX')) {
          if (!result.fax) result.fax = phone;
        } else if (types.has('CELL')) {
          if (!result.phone) result.phone = phone;
        } else if (types.has('WORK')) {
          if (!result.workPhone) result.workPhone = phone;
        } else if (types.has('HOME')) {
          if (!result.homePhone) result.homePhone = phone;
        } else {
          assignFirstEmptyPhone(result, ['phone', 'workPhone', 'homePhone'], phone);
        }
        break;
      }
      case 'NOTE':
        result.note = unescapeVCardEvent(value);
        break;
      case 'EMAIL':
        result.email = unescapeVCardEvent(value);
        break;
      case 'URL': {
        // `URL;TYPE=linkedin:` lines are the social profile fields (#1470).
        const social = socialFieldForParams(params);
        result[social ?? 'website'] = unescapeVCardEvent(value);
        break;
      }
      case 'ADR': {
        const adrParts = splitCompoundField(value, ';');
        result.street = unescapeVCardEvent(adrParts[2] || '');
        result.city = unescapeVCardEvent(adrParts[3] || '');
        result.state = unescapeVCardEvent(adrParts[4] || '');
        result.zip = unescapeVCardEvent(adrParts[5] || '');
        result.country = unescapeVCardEvent(adrParts[6] || '');
        break;
      }
      case 'PHOTO': {
        let photoVal = unescapeVCardEvent(value).trim();
        photoVal = photoVal
          .replace(/^VALUE=uri:/i, '')
          .replace(/^VALUE=URL:/i, '')
          .replace(/^uri:/i, '')
          .replace(/^URL:/i, '');
        result.photo = photoVal;
        break;
      }
    }
  });

  // vCard 4.0 makes N optional; take the name from FN when N gave none. An FN that only
  // repeats the organisation, email or phone is the generator's fallback, not a name.
  const fnIsFallback = [
    result.organization,
    result.email,
    result.phone,
    result.workPhone,
    result.homePhone,
    result.fax,
  ].some((field) => field?.trim() === formattedName);
  if (!result.firstName && !result.lastName && formattedName && !fnIsFallback) {
    const space = formattedName.lastIndexOf(' ');
    result.firstName = space === -1 ? formattedName : formattedName.substring(0, space).trim();
    result.lastName = space === -1 ? '' : formattedName.substring(space + 1);
  }

  return result;
};

const isPopulated = (str: string | undefined): boolean => Boolean(str && str.trim().length > 0);

/** The fields MECard carries too. */
const CONTACT_FIELDS = ['firstName', 'lastName', 'organization', 'title', 'phone', 'workPhone', 'homePhone', 'fax', 'note', 'email', 'website', 'street', 'city', 'state', 'zip', 'country', 'photo'] as const satisfies readonly (keyof VCardData)[];

/** The fields a visitor types; a card with none of them filled in is empty. */
export const CARD_FIELDS = [...CONTACT_FIELDS, ...VCARD_SOCIAL_FIELDS] as const satisfies readonly (keyof VCardData)[];

/**
 * The fields a card format carries: MECard has no social profiles or photo avatar, so they are left out (#1470).
 * @param version - The card format.
 * @returns The fields to check and encode.
 */
export const cardFieldsFor = (version: VCardData['version']): readonly (typeof CARD_FIELDS)[number][] =>
  version === 'mecard' ? CONTACT_FIELDS.filter((field) => field !== 'photo') : CARD_FIELDS;

const isSocialField = (field: keyof VCardData): field is (typeof VCARD_SOCIAL_FIELDS)[number] =>
  VCARD_SOCIAL_FIELDS.some((social) => social === field);

/** Photo avatar URLs only permit web HTTP(S) schemes when an explicit scheme is present. */
const PHOTO_SCHEME_ALLOWLIST: ReadonlySet<string> = new Set(['http', 'https']);

/**
 * Validates an individual vCard field for user input errors.
 * Scheme allowlist validation (`validateUrlSchemePolicy`) is applied ONLY to the `website`, `photo`, and social profile fields.
 * All other plain text fields are checked only for control/hidden characters.
 */
export const vCardFieldError = (
  field: keyof VCardData,
  value: string | undefined
): string | undefined => {
  if (!value) return undefined;
  if (isSocialField(field)) {
    return socialProfileUrl(field, value)?.error;
  }
  if (CONTAINMENT_PROFILES.TEXT_NO_CONTROL.test(value)) {
    return 'Contains invalid control or zero-width characters.';
  }
  if (field === 'website' || field === 'photo') {
    const allowlist = field === 'photo' ? PHOTO_SCHEME_ALLOWLIST : SafeUrlPipeline.LINK_SCHEME_ALLOWLIST;
    const schemeViolation = validateUrlSchemePolicy(value, allowlist);
    if (schemeViolation) {
      return describeViolation(schemeViolation);
    }
  }
  return undefined;
};

/** Keep UTF-8 byte escapes intact across legacy quoted-printable soft breaks. */
function legacyProperty(name: string, value: string): string {
  if (!/[^\x20-\x7e]/.test(value)) return name + ':' + value;
  let line = name + ';CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:';
  const lines = [];
  for (const byte of new TextEncoder().encode(value)) {
    const token = byte > 32 && byte < 127 && byte !== 61
      ? String.fromCharCode(byte)
      : '=' + byte.toString(16).toUpperCase().padStart(2, '0');
    if (line.length + token.length > 74) {
      lines.push(line + '=');
      line = '';
    }
    line += token;
  }
  return [...lines, line].join('\r\n');
}

/**
 * Constructs the contact payload string (vCard 2.1, 3.0, 4.0, or MECard).
 */
export const constructVCardString = (data: VCardData, target: 'qr' | 'file' = 'qr'): string => {
  // An empty card gives no code, so the generator shows its sample state (#1272).
  const version = data?.version || '3.0';
  if (!data || !cardFieldsFor(version).some((field) => isPopulated(data[field]))) return '';

  const file = target === 'file';
  if (version === 'mecard') {
    const lastName = escapeMECard(data.lastName || (file && !data.firstName ? data.organization : ''));
    const firstName = escapeMECard(data.firstName);
    const org = escapeMECard(data.organization);
    const title = escapeMECard(data.title);
    const phone = escapeMECard(data.phone);
    const workPhone = escapeMECard(data.workPhone);
    const homePhone = escapeMECard(data.homePhone);
    const fax = escapeMECard(data.fax);
    const note = escapeMECard(file ? data.note?.replace(/\r\n|\r|\n/g, ' ') : data.note);
    const email = escapeMECard(data.email);
    const normalizedWebsite = normalizeUrl(data.website);
    const website = escapeMECard(normalizedWebsite);
    const street = escapeMECard(data.street);
    const city = escapeMECard(data.city);
    const zip = escapeMECard(data.zip);
    const country = escapeMECard(data.country);

    const parts: string[] = [
      'MECARD:',
      `N:${lastName},${firstName};`,
    ];

    if (isPopulated(org)) parts.push(`ORG:${org};`);
    if (isPopulated(title)) parts.push(`TIL:${title};`);
    for (const num of [phone, workPhone, homePhone, fax]) {
      if (isPopulated(num)) parts.push(`TEL:${num};`);
    }
    if (isPopulated(email)) parts.push(`EMAIL:${email};`);
    if (isPopulated(website)) parts.push(`URL:${website};`);

    // One readable line without empty fields: ZXing-style readers show ADR as written, so the
    // positional form (`,,1 Main,X,,,`) would show its stray commas (#1367).
    const address = [street, city, file ? escapeMECard(data.state) : '', zip, country].filter(isPopulated).join(', ');
    if (address) parts.push(`ADR:${address};`);
    if (isPopulated(note)) parts.push(`NOTE:${note};`);
    parts.push(';');
    return parts.join('');
  }

  // vCard 2.1 escapes only `;`, has no `\n` escape, and needs CHARSET for non-ASCII text.
  const is21 = version === '2.1';
  const is40 = version === '4.0';
  const escape = is21 ? escapeVCard21 : escapeVCardEvent;
  const prop = (name: string, value: string): string =>
    file && is21 ? legacyProperty(name, value) :
    is21 && /[^\x00-\x7F]/.test(value) ? `${name};CHARSET=UTF-8:${value}` : `${name}:${value}`;

  const lastName = escape(data.lastName);
  const firstName = escape(data.firstName);
  const org = escape(data.organization);
  const title = escape(data.title);
  const phone = escape(data.phone);
  const workPhone = escape(data.workPhone);
  const homePhone = escape(data.homePhone);
  const fax = escape(data.fax);
  const note = file && is21
    ? data.note?.split(/\r\n|\r|\n/).map(escapeVCard21).join('\r\n') ?? ''
    : escape(data.note);
  const email = escape(data.email);

  // Normalize URL first to handle spaces/protocols
  const normalizedWebsite = normalizeUrl(data.website);
  const website = normalizedWebsite;
  const normalizedPhoto = normalizeUrl(data.photo);

  const street = escape(data.street);
  const city = escape(data.city);
  const state = escape(data.state);
  const zip = escape(data.zip);
  const country = escape(data.country);

  // FN must not be empty (RFC 6350 §6.2.1), so a card with no name is named after its
  // organisation, email or phone.
  const formattedName =
    [firstName, lastName].filter(isPopulated).join(' ') ||
    [org, email, phone, workPhone, homePhone, fax].find(isPopulated) ||
    '';

  const parts: string[] = [
    'BEGIN:VCARD',
    `VERSION:${version}`,
    prop('N', `${lastName};${firstName};;;`),
    prop('FN', formattedName),
  ];

  if (isPopulated(org)) parts.push(prop('ORG', org));
  if (isPopulated(title)) parts.push(prop('TITLE', title));
  const text = file && is40 ? ';VALUE=text' : '';
  if (isPopulated(phone)) {
    parts.push(prop(is21 ? 'TEL;CELL' : is40 ? 'TEL;TYPE=cell' + text : 'TEL;TYPE=CELL', phone));
  }
  if (isPopulated(workPhone)) {
    parts.push(prop(is21 ? 'TEL;WORK;VOICE' : is40 ? 'TEL;TYPE=work,voice' + text : 'TEL;TYPE=WORK,VOICE', workPhone));
  }
  if (isPopulated(homePhone)) {
    parts.push(prop(is21 ? 'TEL;HOME;VOICE' : is40 ? 'TEL;TYPE=home,voice' + text : 'TEL;TYPE=HOME,VOICE', homePhone));
  }
  if (isPopulated(fax)) {
    parts.push(prop(is21 ? 'TEL;WORK;FAX' : is40 ? 'TEL;TYPE=fax' + text : 'TEL;TYPE=FAX', fax));
  }
  if (isPopulated(email)) parts.push(prop('EMAIL', email));
  if (isPopulated(website)) parts.push(`URL:${website}`);
  if (isPopulated(normalizedPhoto)) {
    parts.push(is21 ? `PHOTO;VALUE=URL:${normalizedPhoto}` : `PHOTO;VALUE=uri:${normalizedPhoto}`);
  }
  // One `URL;TYPE=<network>:` line per profile: iOS and Google Contacts both import extra URL lines.
  for (const field of VCARD_SOCIAL_FIELDS) {
    if (file && is21) continue;
    const profile = socialProfileUrl(field, data[field]);
    const prefix = file && is40 ? 'x-' : '';
    if (profile?.url) parts.push(`URL;TYPE=${prefix}${VCARD_SOCIAL_NETWORKS[field].type}:${profile.url}`);
  }

  if (isPopulated(street) || isPopulated(city) || isPopulated(state) || isPopulated(zip) || isPopulated(country)) {
    parts.push(prop('ADR', `;;${street};${city};${state};${zip};${country}`));
  }
  if (isPopulated(note)) parts.push(prop('NOTE', note));

  parts.push('END:VCARD');

  return foldString(parts.join('\r\n'));
};

export const VCardContract: QRGeneratorContract<VCardData> = {
  type: QRType.VCARD,
  construct: constructVCardString,
  hydrate: hydrateVCardData,
  matches: (raw: string) => {
    if (!raw || typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    return !/^(?:geo|wifi):/i.test(trimmed) && (/begin:vcard/i.test(trimmed) || /^mecard:/i.test(trimmed));
  },
  validate: (raw: string) => {
    const violations: string[] = [];
    if (!raw) return violations;

    const trimmed = raw.trim();
    if (/^mecard:/i.test(trimmed)) {
      const content = trimmed.substring(7);
      const parts = splitCompoundField(content, ';');
      for (const part of parts) {
        const colonIdx = part.indexOf(':');
        if (colonIdx > 0) {
          const key = part.substring(0, colonIdx).toUpperCase();
          if (key === 'URL') {
            const val = unescapeMECard(part.substring(colonIdx + 1)).trim();
            const schemeViolation = validateUrlSchemePolicy(val, SafeUrlPipeline.LINK_SCHEME_ALLOWLIST);
            if (schemeViolation) {
              violations.push(schemeViolation);
              break;
            }
          }
        }
      }
    } else {
      const properties = parseRFCProperties(raw);
      for (const { key, value } of properties) {
        if (key === 'URL' || key === 'PHOTO') {
          let vcardUrl = unescapeVCardEvent(value).trim();
          vcardUrl = vcardUrl
            .replace(/^VALUE=uri:/i, '')
            .replace(/^VALUE=URL:/i, '')
            .replace(/^uri:/i, '')
            .replace(/^URL:/i, '');
          const allowlist = key === 'PHOTO' ? PHOTO_SCHEME_ALLOWLIST : SafeUrlPipeline.LINK_SCHEME_ALLOWLIST;
          const schemeViolation = validateUrlSchemePolicy(vcardUrl, allowlist);
          if (schemeViolation) {
            violations.push(schemeViolation);
            break;
          }
        }
      }
    }
    return violations;
  },
};
