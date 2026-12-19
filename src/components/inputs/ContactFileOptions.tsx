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

import type { ContactFileFormat } from '@/packages/qr-payload/vcard';
import { Disclosure } from '../ui/Disclosure';
import { SelectField } from '../ui/FormFields';

const formats = [
  ['3.0', 'vCard 3.0', 'Recommended for Apple Contacts and Google Contacts.'],
  ['4.0', 'vCard 4.0', 'For newer readers. Use 3.0 for Apple Contacts to preserve accented names. Apps may display social profiles as ordinary links.'],
  ['2.1', 'vCard 2.1 (Legacy)', 'For older readers. Omits social profiles and encodes Unicode and multiline notes as quoted-printable.'],
  ['mecard', 'MECard text', 'For compatible text readers. Omits photos and social links, removes phone labels and puts addresses and notes on one line. Use vCard for contacts apps.'],
] as const;

/** Selects the contact file independently of the QR format. */
export function ContactFileOptions({ value, onChange }: { value: ContactFileFormat; onChange: (next: ContactFileFormat) => void }) {
  return (
    <div className="space-y-1">
      <SelectField id="contact-file-format" label="Contact file format" value={value} aria-describedby="file-format-help" onChange={event => {
        const selected = formats.find(([id]) => id === event.target.value);
        if (selected) onChange(selected[0]);
      }}>
        {formats.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </SelectField>
      <p id="file-format-help" className="text-sm text-fg-muted">{formats.find(([id]) => id === value)?.[2]}</p>
    </div>
  );
}

/** Shows the serialized record exactly as it will be saved. */
export function ContactFilePreview({ format, content }: { format: ContactFileFormat; content: string }) {
  return (
    <Disclosure summary={format === 'mecard' ? 'Preview MECard text' : 'Preview vCard ' + format}>
      <pre className="mt-2 text-xs break-all whitespace-pre-wrap text-fg">{content}</pre>
    </Disclosure>
  );
}
