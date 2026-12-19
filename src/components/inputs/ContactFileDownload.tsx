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

import { useState } from 'react';
import type { VCardData } from '@/packages/qr-payload';
import { CONTACT_FILE_MIME, contactFileStem, prepareContactFile } from '@/packages/qr-payload/vcard';
import { triggerFileDownload } from '@/utils/downloadManager';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { editorialLinkClasses } from '../ui/styles';

/** Saves the current contact as a standalone vCard, independently of QR rendering. */
export function ContactFileDownload({ contact, importPending }: { contact: VCardData; importPending: boolean }) {
  const [attempt, setAttempt] = useState<{ contact: VCardData; errors: string[] }>();
  const errors = !importPending && attempt?.contact === contact ? attempt.errors : undefined;

  const download = () => {
    if (importPending) return;
    const file = prepareContactFile(contact);
    if (!file.ok) {
      setAttempt({
        contact,
        errors: file.problems.map(({ field, message }) =>
          field ? field.replace(/^[a-z]|[A-Z]/g, (letter, index) => index === 0 ? letter.toUpperCase() : ' ' + letter.toLowerCase()) + ': ' + message : message
        ),
      });
      return;
    }
    try {
      triggerFileDownload(new TextEncoder().encode(file.content), contactFileStem(file.name) + '.vcf', CONTACT_FILE_MIME);
      setAttempt({ contact, errors: [] });
    } catch {
      setAttempt({ contact, errors: ['The download could not start. Try downloading the contact again.'] });
    }
  };

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" disabled={importPending} onClick={download}>
        Download contact file (.vcf)
      </Button>
      <p className="text-sm text-fg-muted">
        Contact files use vCard 3.0. Enter a first name, last name, or organization to save a contact.
      </p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a href="/spreadsheet-to-vcf" className={editorialLinkClasses('inline')}>Import contacts from Excel or CSV</a>
        <a href="/guides/create-contact-files" className={editorialLinkClasses('inline')}>Contact file guide</a>
      </p>
      {importPending && <p role="status" className="text-sm text-fg-muted">Reading contact file…</p>}
      {errors && errors.length > 0 && (
        <Alert variant="error">
          <ul className="list-inside list-disc">{errors.map((error) => <li key={error}>{error}</li>)}</ul>
          {contact.version === 'mecard' && <p>Choose a vCard QR format to reveal photo and social fields.</p>}
        </Alert>
      )}
      {errors?.length === 0 && <p role="status" className="text-sm text-fg-muted">Contact file download started.</p>}
    </div>
  );
}
