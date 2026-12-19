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

import { describe, expect, it } from 'vitest';
import { type VCardData } from '../index';
import { constructVCardString } from '../lib/generators/vcard';
import { readVCardFile, type VCardFileResult } from '../vcardFile';

const fieldsOf = (result: VCardFileResult) => {
  if (!result.ok) throw new Error(`expected fields, got ${result.error}`);
  return result.fields;
};

describe('readVCardFile (#1558)', () => {
  it('reads a vCard 3.0 file with folded lines and escaped characters', () => {
    const fields = fieldsOf(
      readVCardFile(
        [
          'BEGIN:VCARD',
          'VERSION:3.0',
          'N:Doe;Jane;;;',
          'FN:Jane Doe',
          'ORG:Acme\\, Inc.',
          'TITLE:Head of R&D\; Labs',
          'TEL;TYPE=CELL:+1 555 0100',
          'EMAIL:jane@example.com',
          'URL:https://example.com/a-very-long-path-that-the-',
          ' exporter-folded',
          'ADR;TYPE=WORK:;;1 Main St;Springfield;;12345;USA',
          'END:VCARD',
        ].join('\r\n')
      )
    );
    expect(fields).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      organization: 'Acme, Inc.',
      title: 'Head of R&D; Labs',
      phone: '+1 555 0100',
      email: 'jane@example.com',
      website: 'https://example.com/a-very-long-path-that-the-exporter-folded',
      street: '1 Main St',
      city: 'Springfield',
      zip: '12345',
      country: 'USA',
    });
    expect(fields).not.toHaveProperty('version');
  });

  it('reads vCard 2.1 quoted-printable UTF-8 values, with soft line breaks', () => {
    const fields = fieldsOf(
      readVCardFile(
        [
          'BEGIN:VCARD',
          'VERSION:2.1',
          'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=B6rg',
          'ORG;ENCODING=QUOTED-PRINTABLE:Caf=C3=A9 =',
          'du Monde',
          'TEL;CELL:+49 30 1234',
          'END:VCARD',
        ].join('\r\n')
      )
    );
    expect(fields).toMatchObject({ lastName: 'Müller', firstName: 'Jörg', organization: 'Café du Monde', phone: '+49 30 1234' });
  });

  it('reads a vCard 4.0 card with a tel: URI, a property group, social profiles and a byte order mark', () => {
    const fields = fieldsOf(
      readVCardFile(
        '﻿BEGIN:VCARD\nVERSION:4.0\nFN:Ada Lovelace\nTEL;VALUE=uri;TYPE=cell:tel:+44-20-7946-0000\nitem1.EMAIL:ada@example.org\nURL;TYPE=github:https://github.com/ada\nEND:VCARD\n'
      )
    );
    expect(fields).toMatchObject({
      firstName: 'Ada',
      lastName: 'Lovelace',
      phone: '+44-20-7946-0000',
      email: 'ada@example.org',
      github: 'https://github.com/ada',
    });
  });

  it('reads only the first card of a file with several', () => {
    const file = 'BEGIN:VCARD\nVERSION:3.0\nN:One;First\nEND:VCARD\nBEGIN:VCARD\nVERSION:3.0\nN:Two;Second\nEMAIL:two@example.com\nEND:VCARD\n';
    expect(fieldsOf(readVCardFile(file))).toMatchObject({ firstName: 'First', lastName: 'One', email: '' });
  });

  it('drops an embedded photo, which the form cannot hold, and keeps a photo link', () => {
    const embedded = 'BEGIN:VCARD\nVERSION:3.0\nN:Doe;Jane\nPHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQ\nEND:VCARD';
    expect(fieldsOf(readVCardFile(embedded)).photo).toBe('');
    const linked = 'BEGIN:VCARD\nVERSION:3.0\nN:Doe;Jane\nPHOTO;VALUE=uri:https://example.com/jane.jpg\nEND:VCARD';
    expect(fieldsOf(readVCardFile(linked)).photo).toBe('https://example.com/jane.jpg');
  });

  it('round-trips a card QRCraftly writes', () => {
    const card: VCardData = {
      version: '3.0',
      firstName: 'Jane',
      lastName: 'Doe',
      organization: 'Acme',
      title: 'CTO',
      phone: '+15550100',
      email: 'jane@example.com',
      website: 'https://example.com/',
      street: '1 Main St',
      city: 'Springfield',
      zip: '12345',
      country: 'USA',
      photo: '',
      linkedin: 'https://linkedin.com/in/jane',
    };
    const { version: _version, ...expected } = card;
    expect(fieldsOf(readVCardFile(constructVCardString(card)))).toMatchObject(expected);
  });

  it.each([
    ['an empty file', ''],
    ['whitespace', '  \n\t '],
    ['a CSV file', 'name,email\nJane,jane@example.com\n'],
    ['a MECARD string, which is not a .vcf file', 'MECARD:N:Doe,Jane;;'],
    ['binary noise', '\u0000\u0001PNG\u001a'],
  ])('says %s is not a contact card', (_name, text) => {
    expect(readVCardFile(text)).toEqual({ ok: false, error: 'not-a-vcard' });
  });

  it('says a card with no contact details is empty', () => {
    expect(readVCardFile('BEGIN:VCARD\nVERSION:3.0\nEND:VCARD\n')).toEqual({ ok: false, error: 'empty' });
    expect(readVCardFile('BEGIN:VCARD\nVERSION:3.0\nN:;;;;\nX-CUSTOM:nothing here\n')).toEqual({ ok: false, error: 'empty' });
  });

  it('imports multi-phone .vcf files with quoted-printable notes and vCard 4.0 VALUE=uri lines without overwriting', () => {
    const v21Multi = [
      'BEGIN:VCARD',
      'VERSION:2.1',
      'N:Doe;Jane',
      'TEL;CELL:+1-555-0100',
      'TEL;WORK;VOICE:+1-555-0101',
      'TEL;HOME;VOICE:+1-555-0102',
      'TEL;WORK;FAX:+1-555-0103',
      'NOTE;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Caf=C3=A9 =',
      'hours: 9-5',
      'END:VCARD',
    ].join('\r\n');
    expect(fieldsOf(readVCardFile(v21Multi))).toMatchObject({
      phone: '+1-555-0100',
      workPhone: '+1-555-0101',
      homePhone: '+1-555-0102',
      fax: '+1-555-0103',
      note: 'Café hours: 9-5',
    });

    const v40Multi = [
      'BEGIN:VCARD',
      'VERSION:4.0',
      'FN:Ada Lovelace',
      'TEL;VALUE=uri;TYPE=cell:tel:+44-20-7946-0000',
      'TEL;VALUE=uri;TYPE="work,voice":tel:+44-20-7946-0001',
      'TEL;VALUE=uri;TYPE=home:tel:+44-20-7946-0002',
      'TEL;VALUE=uri;TYPE="work,fax":tel:+44-20-7946-0003',
      'NOTE:Mathematician\\nAnalytical Engine',
      'END:VCARD',
    ].join('\r\n');
    expect(fieldsOf(readVCardFile(v40Multi))).toMatchObject({
      phone: '+44-20-7946-0000',
      workPhone: '+44-20-7946-0001',
      homePhone: '+44-20-7946-0002',
      fax: '+44-20-7946-0003',
      note: 'Mathematician\nAnalytical Engine',
    });
  });

  it('never throws on malformed lines', () => {
    const malformed = 'BEGIN:VCARD\n:::\n;;;\nN\nEMAIL;ENCODING=QUOTED-PRINTABLE:=ZZ=\nTEL:=\nEND:VCARD';
    expect(() => readVCardFile(malformed)).not.toThrow();
  });

  it('clears unsafe or non-allowlisted websites while keeping valid websites and other fields', () => {
    const quotedPrintableJs = [
      'BEGIN:VCARD',
      'VERSION:2.1',
      'N:Doe;Jane',
      'URL;ENCODING=QUOTED-PRINTABLE:java=0Ascript:void(0)',
      'EMAIL:jane@example.com',
      'END:VCARD',
    ].join('\r\n');
    expect(fieldsOf(readVCardFile(quotedPrintableJs))).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      website: '',
    });

    const smbWebsite = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Doe;Jane',
      'URL:smb://files.example.invalid/share',
      'END:VCARD',
    ].join('\r\n');
    expect(fieldsOf(readVCardFile(smbWebsite))).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      website: '',
    });

    const msWordWebsite = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Doe;Jane',
      'URL:ms-word:ofe|u|https://evil.example/doc.docx',
      'END:VCARD',
    ].join('\r\n');
    expect(fieldsOf(readVCardFile(msWordWebsite))).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      website: '',
    });

    const validWebsite = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Doe;Jane',
      'URL:https://example.com/profile',
      'END:VCARD',
    ].join('\r\n');
    expect(fieldsOf(readVCardFile(validWebsite))).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      website: 'https://example.com/profile',
    });
  });
});
