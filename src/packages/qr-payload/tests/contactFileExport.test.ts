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
import { readVCardFile } from '../lib/vcardFile';
import { prepareContactFile } from '../vcard';

describe('contact file export', () => {
  it('re-serializes the current contact as a standalone UTF-8 vCard 3.0', () => {
    const result = prepareContactFile({
      version: 'mecard', firstName: 'Zoë', lastName: 'Rivera',
      phone: '+1 202-555-0104', zip: '02108', note: 'a,b;c\nnext',
    });
    expect(result).toMatchObject({
      ok: true, name: 'Zoë Rivera',
      content: 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Rivera;Zoë;;;\r\nFN:Zoë Rivera\r\nTEL;TYPE=CELL:+1 202-555-0104\r\nADR:;;;;;02108;\r\nNOTE:a\\,b\\;c\\nnext\r\nEND:VCARD\r\n',
    });
  });

  it('reports a missing identity and rejects a URL with a raw newline', () => {
    expect(prepareContactFile({ note: 'a note' }).ok).toBe(false);
    expect(prepareContactFile({ organization: 'Library', website: 'https://example.org\nEND:VCARD' }).ok).toBe(false);
  });

  it('folds long lines without splitting Unicode characters', () => {
    const result = prepareContactFile({ firstName: 'Zoë', note: '東京'.repeat(50) });
    if (!result.ok) throw new Error('Expected a contact');
    expect(result.content.replace(/\r\n /g, '')).toContain('NOTE:' + '東京'.repeat(50));
    expect(result.content.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true);
  });
});

describe('contact file formats independent of the QR version', () => {
  const draft = {
    firstName: 'Zoë', lastName: '李', phone: '+123', workPhone: '001',
    street: 'A;B', state: 'IL', note: 'one=2\ntwo', photo: 'https://example.org/photo', github: 'example',
  };

  it('uses typed text phones, URI properties and extension labels in 4.0', () => {
    const file = prepareContactFile(draft, '4.0');
    if (!file.ok) throw new Error('Expected vCard');
    expect(file.content).toBe([
      'BEGIN:VCARD', 'VERSION:4.0', 'N:李;Zoë;;;', 'FN:Zoë 李', 'TEL;TYPE=cell;VALUE=text:+123',
      'TEL;TYPE=work,voice;VALUE=text:001', 'PHOTO;VALUE=uri:https://example.org/photo',
      'URL;TYPE=x-github:https://github.com/example', 'ADR:;;A\\;B;;IL;;', 'NOTE:one=2\\ntwo', 'END:VCARD', '',
    ].join('\r\n'));
  });

  it('uses UTF-8 quoted-printable with soft breaks for legacy readers', () => {
    const file = prepareContactFile({ ...draft, title: '東京'.repeat(50) }, '2.1');
    if (!file.ok) throw new Error('Expected legacy contact');
    expect(file.content).toContain('VERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E6=9D=8E;Zo=C3=AB;;;');
    expect(file.content).toContain('TEL;CELL:+123\r\nTEL;WORK;VOICE:001');
    expect(file.content).toContain('NOTE;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:one=3D2=0D=0Atwo\r\n');
    expect(file.content).not.toContain('github');
    expect(readVCardFile(file.content)).toMatchObject({ ok: true, fields: {
      firstName: 'Zoë', lastName: '李', title: '東京'.repeat(50), note: draft.note,
    } });
    expect(file.content.split('\r\n').every(line => line.length <= 75)).toBe(true);
    expect(file.content.replace(/=\r\n/g, '')).toContain('=E6=9D=B1=E4=BA=AC'.repeat(50));
  });

  it('writes one MECard with only supported fields, escaping delimiters', () => {
    expect(prepareContactFile(draft, 'mecard')).toMatchObject({ content: expect.stringContaining('NOTE:one=2 two;;') });
    const file = prepareContactFile({ ...draft, photo: 'invalid\nphoto', note: 'a:b,c;d\\e' }, 'mecard');
    expect(file).toMatchObject({
      ok: true, extension: '.txt', mime: 'text/plain;charset=utf-8',
      content: 'MECARD:N:李,Zoë;TEL:+123;TEL:001;ADR:A\\;B, IL;NOTE:a\\:b\\,c\\;d\\\\e;;',
    });
  });
});
