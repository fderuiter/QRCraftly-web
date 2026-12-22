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

import { Fragment, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { ContactFileOptions, ContactFilePreview } from '@/components/inputs/ContactFileOptions';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { Alert } from '@/components/ui/Alert';
import { Disclosure } from '@/components/ui/Disclosure';
import { Button } from '@/components/ui/Button';
import { SelectField } from '@/components/ui/FormFields';
import { editorialLinkClasses, mergeClasses } from '@/components/ui/styles';
import { useFileDrop } from '@/hooks/useFileDrop';
import { useLatestSelection } from '@/hooks/useLatestSelection';
import { errorLogFileName, formatErrorLogCsv } from '@/packages/bulk-csv';
import {
  CONTACT_SPREADSHEET_FIELDS, CONTACT_SPREADSHEET_MAX_ROWS, checkContactSpreadsheet, contactCsvTemplate,
  createContactFilesZip, formatReviewedContact, loadContactSpreadsheet, validateContactRows, analyzeContactColumns,
  type ContactSpreadsheetMapping, type CsvTable,
} from '@/packages/bulk-csv/contactFiles';
import { CsvParseError } from '@/packages/qr-payload/bulkCsv';
import { type ContactFileFormat } from '@/packages/qr-payload/vcard';
import { triggerFileDownload } from '@/utils/downloadManager';

type ImportState =
  | { status: 'empty' }
  | { status: 'reading'; name: string }
  | { status: 'invalid'; message: string }
  | { status: 'ready'; name: string; table: CsvTable; ambiguous: Set<keyof ContactSpreadsheetMapping> };

const PREVIEW_SIZE = 5;
const SKIP_FIELD_VALUE = '__skip__';
const AMBIGUOUS_FIELD_ERROR = 'Multiple columns match this field. Choose a column or select Skip this field.';

function ColumnMapping({ table, mapping, ambiguous, pendingFields, onChange }: {
  table: CsvTable;
  ambiguous: Set<keyof ContactSpreadsheetMapping>;
  pendingFields: readonly (typeof CONTACT_SPREADSHEET_FIELDS)[number][];
  mapping: ContactSpreadsheetMapping;
  onChange: (next: ContactSpreadsheetMapping) => void;
}) {
  const samplesByColumn = useMemo(() => {
    const samples = new Map<string, string>();
    const remaining = new Set(table.headers);
    for (const row of table.rows) {
      if (remaining.size === 0) break;
      for (const header of remaining) {
        const value = row[header];
        if (value?.trim()) {
          samples.set(header, value);
          remaining.delete(header);
        }
      }
    }
    return samples;
  }, [table]);

  return (
    <fieldset className="space-y-3">
      <legend className="text-xl font-bold text-fg">Match spreadsheet columns</legend>
      <p className="text-sm text-fg-muted">Check the suggestions. Leave fields you don’t want to use unmapped.</p>
      {pendingFields.length > 0 && (
        <Alert variant="warning">
          {pendingFields.length === 1
            ? '1 field has multiple matching columns. Resolve '
            : `${pendingFields.length} fields have multiple matching columns. Resolve `}
          {pendingFields.map(({ key, label }, index) => (
            <Fragment key={key}>
              {index > 0 && (index === pendingFields.length - 1 ? (pendingFields.length === 2 ? ' and ' : ', and ') : ', ')}
              <a href={'#contact-column-' + key} className="font-medium underline underline-offset-2">
                {label}
              </a>
            </Fragment>
          ))}
          {' before downloading.'}
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {CONTACT_SPREADSHEET_FIELDS.map(({ key, label }) => {
          const pending = ambiguous.has(key) && !Object.hasOwn(mapping, key);
          const column = mapping[key] ?? '';
          const sample = column ? samplesByColumn.get(column) : undefined;
          return (
            <div key={key}>
              <SelectField
                id={'contact-column-' + key}
                label={label}
                value={pending ? '' : column}
                error={pending ? AMBIGUOUS_FIELD_ERROR : undefined}
                onChange={(event) => {
                  const { value } = event.target;
                  onChange({ ...mapping, [key]: !value || value === SKIP_FIELD_VALUE ? undefined : value });
                }}
              >
                <option value="" disabled={pending}>{pending ? 'Multiple matches — choose a column' : 'Unmapped'}</option>
                {pending && <option value={SKIP_FIELD_VALUE}>Skip this field</option>}
                {table.headers.map((id, index) => (
                  <option key={id} value={id}>
                    {index + 1} · {table.sourceHeaders?.[index] || '(blank header)'}
                  </option>
                ))}
              </SelectField>
              {sample && <p className="mt-1 text-xs break-words text-fg-muted">Sample: {sample.slice(0, 100)}</p>}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Converts a spreadsheet into contact files using its reviewed rows. */
export default function Page() {
  const [version, setVersion] = useState<ContactFileFormat>('3.0');
  const mecard = version === 'mecard';
  const [file, setFile] = useState<ImportState>({ status: 'empty' });
  const [mapping, setMapping] = useState<ContactSpreadsheetMapping>({});
  const [page, setPage] = useState(0);
  const [download, setDownload] = useState<'idle' | 'preparing' | 'started' | 'error'>('idle');
  const browseButton = useRef<HTMLButtonElement>(null);
  const latestFile = useLatestSelection();
  const latestExport = useLatestSelection();
  const table = file.status === 'ready' ? file.table : undefined;
  const pendingFields = useMemo(
    () => (file.status === 'ready'
      ? CONTACT_SPREADSHEET_FIELDS.filter(({ key }) => file.ambiguous.has(key) && !Object.hasOwn(mapping, key))
      : []),
    [file, mapping],
  );
  const pending = pendingFields.length > 0;
  const review = useMemo(() => (table ? validateContactRows(table, mapping, version) : undefined), [table, mapping, version]);

  const clearReview = () => {
    latestExport.retire();
    setMapping({});
    setPage(0);
    setDownload('idle');
  };

  const read = async (picked: File) => {
    const current = latestFile.begin();
    clearReview();
    setFile({ status: 'reading', name: picked.name });
    try {
      checkContactSpreadsheet(picked.name, picked.size);
      const contents = await picked.arrayBuffer();
      if (!current()) return;
      const next = await loadContactSpreadsheet(new Uint8Array(contents), picked.name);
      if (!current()) return;
      const { mapping, ambiguous } = analyzeContactColumns(next);
      setMapping(mapping);
      setFile({ status: 'ready', name: picked.name, table: next, ambiguous });
    } catch (error) {
      if (!current()) return;
      setFile({
        status: 'invalid',
        message: error instanceof CsvParseError
          ? error.message
          : 'Could not read the file. Try selecting it again or save a fresh copy.',
      });
    }
  };

  const { dropProps, isDragging, inputProps, inputRef } = useFileDrop({
    accept: '.xlsx,.csv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    onFiles: ([picked]) => { void read(picked); },
  });

  const exportErrorLog = () => {
    if (!review || !review.invalid.length || file.status !== 'ready') return;
    const bytes = formatErrorLogCsv(
      review.invalid.map(({ number, problems }) => ({
        rowNumber: number,
        category: 'excluded',
        reason: problems.join(' '),
      })),
    );
    triggerFileDownload(bytes, errorLogFileName(file.name), 'text/csv;charset=utf-8');
  };

  const save = async (format: 'vcf' | 'zip') => {
    if (pending || !review || !review.valid.length || (mecard && format === 'vcf')) return;
    const current = latestExport.begin();
    setDownload('preparing');
    try {
      const formatted = review.valid.map(formatReviewedContact);
      const bytes = format === 'zip'
        ? await createContactFilesZip(formatted)
        : new TextEncoder().encode(formatted.map(({ file }) => file.content).join(''));
      if (!current()) return;
      triggerFileDownload(bytes, 'contacts.' + format, format === 'zip' ? 'application/zip' : formatted[0].file.mime);
      setDownload('started');
    } catch {
      if (current()) setDownload('error');
    }
  };

  const start = page * PREVIEW_SIZE;
  const previewCards = useMemo(
    () => (review ? review.valid.slice(start, start + PREVIEW_SIZE).map(formatReviewedContact) : []),
    [review, start],
  );

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10 sm:px-6">
      <header className="space-y-3">
        <Breadcrumbs pageId="spreadsheet-to-vcf" />
        <h1 className="text-3xl font-bold text-fg sm:text-4xl">Spreadsheet to contact files</h1>
        <p className="text-fg-muted">Turn Excel or CSV rows into a vCard file you can import into your contacts app. Files are processed on this device.</p>
        <p className="text-sm text-fg-muted">
          Need contact QR codes instead?{' '}
          <a href="/bulk-csv-qr-code" className={editorialLinkClasses('inline')}>Open Bulk QR Code Generator</a>.
        </p>
      </header>
      <section aria-labelledby="prepare-contacts" className="space-y-3 rounded-xl border border-line bg-surface p-4 sm:p-6">
        <h2 id="prepare-contacts" className="text-xl font-bold text-fg">Prepare your spreadsheet</h2>
        <p className="text-sm text-fg-muted">
          Use one sheet with headers such as <code>first_name</code>, <code>last_name</code>, and <code>email</code>.
          Add one contact per row. Format phone, fax, and postal-code columns as Text before entering values.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <a href="/templates/contact-import.xlsx" download="contact-import.xlsx" className={editorialLinkClasses('standalone')}>Download Excel template</a>
          <Button type="button" variant="outline" size="sm" onClick={() => {
            triggerFileDownload(new TextEncoder().encode(contactCsvTemplate()), 'contact-import.csv', 'text/csv;charset=utf-8');
          }}>
            Download CSV template
          </Button>
          <a href="/guides/create-contact-files" className={editorialLinkClasses('standalone')}>Read the contact file guide</a>
        </div>
      </section>
      <section aria-labelledby="choose-spreadsheet" className="space-y-3">
        <h2 id="choose-spreadsheet" className="text-xl font-bold text-fg">Choose a spreadsheet</h2>
        <div
          {...dropProps}
          className={mergeClasses('space-y-3 rounded-lg border-2 border-dashed p-4 text-center', isDragging ? 'border-action bg-accent-soft' : 'border-line-strong bg-surface-sunken')}
        >
          <p id="contact-sheet-formats" className="text-sm text-fg-muted">
            Drop a .xlsx, .csv, or .txt file here. Up to {CONTACT_SPREADSHEET_MAX_ROWS} contacts, 256 columns and 2 MiB per file.
          </p>
          <Button ref={browseButton} type="button" variant="outline" aria-describedby="contact-sheet-formats" onClick={() => inputRef.current?.click()}>
            Choose spreadsheet
          </Button>
          <input {...inputProps} ref={inputRef} hidden aria-label="Contact spreadsheet" />
        </div>
        {file.status === 'reading' && <p role="status" className="text-sm break-words text-fg-muted">Reading {file.name}…</p>}
        {file.status === 'invalid' && <Alert variant="error">{file.message}</Alert>}
        {file.status === 'ready' && <p role="status" className="text-sm break-words text-fg-muted">Loaded {file.name}.</p>}
        {file.status !== 'empty' && (
          <Button type="button" variant="ghost" size="sm" onClick={() => {
            latestFile.retire();
            clearReview();
            setFile({ status: 'empty' });
            browseButton.current?.focus();
          }}>
            Clear spreadsheet
          </Button>
        )}
      </section>
      {file.status === 'ready' && (
        <ColumnMapping
          table={file.table}
          ambiguous={file.ambiguous}
          pendingFields={pendingFields}
          mapping={mapping}
          onChange={(next) => {
            latestExport.retire();
            setDownload('idle');
            setPage(0);
            setMapping(next);
          }}
        />
      )}
      {review && (
        <section aria-labelledby="review-contacts" className="space-y-3">
          <h2 id="review-contacts" className="text-xl font-bold text-fg">Review and download contacts</h2>
          <ContactFileOptions value={version} onChange={next => {
            latestExport.retire();
            setDownload('idle');
            setPage(0);
            setVersion(next);
          }} />
          <p role="status" className="text-sm text-fg">
            {review.valid.length} valid · {review.invalid.length} excluded
          </p>
          <p className="text-sm text-fg-muted">
            Data row 1 is the first record after the headers. A quoted multiline CSV value counts as part of one record.
          </p>
          {review.invalid.length > 0 && (
            <Alert variant="warning" role="note">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <Disclosure open={!review.valid.length} summary="See excluded rows and how to fix them" className="min-w-0 flex-1">
                  <ul className="mt-2 list-inside list-disc">
                    {review.invalid.map(({ number, problems }) => (
                      <li key={number}><strong>Data row {number}.</strong> {problems.join(' ')}</li>
                    ))}
                  </ul>
                </Disclosure>
                <Button type="button" variant="outline" size="sm" onClick={exportErrorLog} className="shrink-0 gap-1.5">
                  <Download className="size-3.5" aria-hidden="true" />
                  Export Error Log (CSV)
                </Button>
              </div>
            </Alert>
          )}
          {review.valid.length > 0 && (
            <>
              <ul aria-label="Contact preview" className="grid gap-2 sm:grid-cols-2">
                {previewCards.map(({ number, values, file: card }) => (
                  <li key={number} className="min-w-0 rounded-lg border border-line bg-surface p-3">
                    <h3 className="font-bold break-words text-fg">{card.name}</h3>
                    <p className="text-xs text-fg-muted">Data row {number}</p>
                    {!mecard && <dl className="mt-2 space-y-1 text-sm">
                      {CONTACT_SPREADSHEET_FIELDS.map(({ key, label }) => values[key]?.trim() && (
                        <div key={key} className="flex flex-wrap gap-x-2">
                          <dt className="font-semibold text-fg">{label}</dt>
                          <dd className="min-w-0 break-words whitespace-pre-wrap text-fg-muted">{values[key]?.trim()}</dd>
                        </div>
                      ))}
                    </dl>}
                    <ContactFilePreview format={version} content={card.content} />
                  </li>
                ))}
              </ul>
              {review.valid.length > PREVIEW_SIZE && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" variant="outline" size="sm" onClick={() => setPage(page - 1)} disabled={!page}>Previous contacts</Button>
                  <p role="status" className="text-sm text-fg-muted">
                    Showing {start + 1}–{Math.min(start + PREVIEW_SIZE, review.valid.length)} of {review.valid.length}
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setPage(page + 1)} disabled={start + PREVIEW_SIZE >= review.valid.length}>Next contacts</Button>
                </div>
              )}
            </>
          )}
          <p className="text-sm text-fg-muted">{mecard ? 'The ZIP contains one MECard text file per valid contact.' : 'Use the combined vCard file to import the list, or the ZIP to share contacts individually.'}</p>
          <div className="flex flex-wrap gap-3">
            {!mecard && <Button type="button" disabled={pending || !review.valid.length || download === 'preparing'} onClick={() => { void save('vcf'); }}>
              Download {review.valid.length} valid {review.valid.length === 1 ? 'contact' : 'contacts'} (.vcf)
            </Button>}
            <Button type="button" variant="outline" disabled={pending || !review.valid.length || download === 'preparing'} onClick={() => { void save('zip'); }}>
              {mecard ? 'Download MECard text files (.zip)' : 'Download individual contact files (.zip)'}
            </Button>
          </div>
          {pending && (
            <p role="status" className="text-sm text-fg-muted">
              Resolve {pendingFields.length} column {pendingFields.length === 1 ? 'conflict' : 'conflicts'} above before downloading.
            </p>
          )}
          {download === 'preparing' && <p role="status" className="text-sm text-fg-muted">Preparing download…</p>}
          {download === 'started' && <p role="status" className="text-sm text-fg-muted">Contact file download started.</p>}
          {download === 'error' && <Alert variant="error">The download could not start. Try downloading the contacts again.</Alert>}
        </section>
      )}
    </div>
  );
}
