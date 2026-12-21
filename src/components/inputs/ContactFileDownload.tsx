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

import { useEffect, useRef, useState } from 'react';
import type { VCardData } from '@/packages/qr-payload';
import type { ContactFileFormat } from '@/packages/qr-payload/vcard';
import { ContactFileOptions, ContactFilePreview } from './ContactFileOptions';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { editorialLinkClasses } from '../ui/styles';

type ContactExportHelpers = Pick<typeof import('@/packages/qr-payload/vcard'), 'contactFileStem' | 'prepareContactFile'> &
  Pick<typeof import('@/utils/downloadManager'), 'triggerFileDownload'>;

async function loadContactExportHelpers(): Promise<ContactExportHelpers> {
  const [{ contactFileStem, prepareContactFile }, { triggerFileDownload }] = await Promise.all([
    import('@/packages/qr-payload/vcard'),
    import('@/utils/downloadManager'),
  ]);
  return { contactFileStem, prepareContactFile, triggerFileDownload };
}

/** Returns true when at least one non-version contact field has non-whitespace content. */
function hasContactContent(contact: VCardData): boolean {
  return Object.entries(contact).some(([key, value]) => key !== 'version' && typeof value === 'string' && value.trim().length > 0);
}

/** Saves the current contact as a vCard or MECard text file, independently of QR rendering. */
export function ContactFileDownload({ contact, importPending }: { contact: VCardData; importPending: boolean }) {
  const [format, setFormat] = useState<ContactFileFormat>('3.0');
  const [exportHelpers, setExportHelpers] = useState<ContactExportHelpers | null>(null);
  const [attempt, setAttempt] = useState<{ contact: VCardData; errors: string[] }>();
  const mountedRef = useRef(true);
  const hasContent = hasContactContent(contact);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!hasContent || importPending || exportHelpers) return;
    let active = true;
    void loadContactExportHelpers().then(
      (helpers) => {
        if (active) setExportHelpers(helpers);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [hasContent, importPending, exportHelpers]);

  const file = hasContent && exportHelpers ? exportHelpers.prepareContactFile(contact, format) : null;
  const errors = !importPending && attempt?.contact === contact ? attempt.errors : undefined;

  const runDownload = (helpers: ContactExportHelpers) => {
    const prepared = helpers.prepareContactFile(contact, format);
    if (!prepared.ok) {
      setAttempt({
        contact,
        errors: prepared.problems.map(({ field, message }) =>
          field ? field.replace(/^[a-z]|[A-Z]/g, (letter, index) => index === 0 ? letter.toUpperCase() : ' ' + letter.toLowerCase()) + ': ' + message : message
        ),
      });
      return;
    }
    try {
      helpers.triggerFileDownload(new TextEncoder().encode(prepared.content), helpers.contactFileStem(prepared.name) + prepared.extension, prepared.mime);
      setAttempt({ contact, errors: [] });
    } catch {
      setAttempt({ contact, errors: ['The download could not start. Try downloading the contact again.'] });
    }
  };

  const download = () => {
    if (importPending) return;
    if (exportHelpers) {
      runDownload(exportHelpers);
      return;
    }
    void loadContactExportHelpers().then(
      (helpers) => {
        if (!mountedRef.current) return;
        setExportHelpers(helpers);
        runDownload(helpers);
      },
      () => {
        if (mountedRef.current) {
          setAttempt({ contact, errors: ['The download could not start. Try downloading the contact again.'] });
        }
      },
    );
  };

  return (
    <div className="space-y-2">
      <ContactFileOptions value={format} onChange={next => {
        setFormat(next);
        setAttempt(undefined);
      }} />
      {file?.ok && !importPending && <ContactFilePreview format={format} content={file.content} />}
      <Button type="button" variant="outline" size="sm" disabled={importPending} onClick={download}>
        {format === 'mecard' ? 'Download MECard text (.txt)' : 'Download contact file (.vcf)'}
      </Button>
      <p className="text-sm text-fg-muted">
        Enter a first name, last name, or organization to save a contact.
      </p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a href="/spreadsheet-to-vcf" className={editorialLinkClasses('standalone')}>Import contacts from Excel or CSV</a>
        <a href="/guides/create-contact-files" className={editorialLinkClasses('standalone')}>Contact file guide</a>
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
