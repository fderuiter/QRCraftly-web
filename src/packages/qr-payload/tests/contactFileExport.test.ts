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
import { prepareContactFile } from '../vcard';

describe('contact file export', () => {
  it('re-serializes the current contact as a standalone UTF-8 vCard 3.0', () => {
    const result = prepareContactFile({
      version: 'mecard', firstName: 'Zoë', lastName: 'Rivera',
      phone: '+1 202-555-0104', zip: '02108', note: 'a,b;c\nnext',
    });
    expect(result).toEqual({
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
