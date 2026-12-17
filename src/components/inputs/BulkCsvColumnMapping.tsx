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

import { useEffect, useMemo, type FC } from 'react';
import {
  BULK_CONTACT_FIELDS,
  FILENAME_COLUMN_WORDS,
  PAYLOAD_COLUMN_WORDS,
  autoDetectContactMapping,
  pickColumn,
  type BulkContactFieldDescriptor,
  type BulkContactMapping,
  type CsvRow,
} from '@/packages/bulk-csv';
import type { BulkCsvData } from '@/packages/qr-payload/core';
import { AccordionItem } from '../ui/Accordion';
import { Button } from '../ui/Button';
import { SelectField } from '../ui/FormFields';
import { Download, Sparkles, ArrowLeftRight } from 'lucide-react';

const CORE_CONTACT_FIELDS = BULK_CONTACT_FIELDS.filter((field) => field.group === 'core');
const POSTAL_CONTACT_FIELDS = BULK_CONTACT_FIELDS.filter((field) => field.group === 'postal');

/**
 * Resolves effective payload, filename, and contact column mappings from detected CSV
 * headers/rows and persists auto-detected defaults back via `onChange`.
 */
export function useBulkCsvColumnMapping(
  data: BulkCsvData,
  columns: string[],
  rows: CsvRow[],
  isContact: boolean,
  onChange: (updates: Partial<BulkCsvData>) => void
) {
  const contactMapping = data.contactMapping;
  const autoContactMapping = useMemo(
    () => (isContact ? autoDetectContactMapping(columns, rows) : {}),
    [isContact, columns, rows]
  );

  const autoPayloadCol = useMemo(
    () => pickColumn(columns, PAYLOAD_COLUMN_WORDS, { exclude: '', rows, kind: 'payload' }),
    [columns, rows]
  );
  const payloadCol = columns.includes(data.payloadColumn) ? data.payloadColumn : autoPayloadCol;

  const filenameExclude = useMemo(() => {
    if (!isContact) return payloadCol;
    const mappedCols = Object.values(autoContactMapping).filter((c): c is string => Boolean(c));
    return mappedCols.length > 0 ? mappedCols : [payloadCol];
  }, [isContact, payloadCol, autoContactMapping]);

  const autoFilenameCol = useMemo(
    () => pickColumn(columns, FILENAME_COLUMN_WORDS, { exclude: filenameExclude, rows, kind: 'filename' }),
    [columns, rows, filenameExclude]
  );
  const filenameCol = columns.includes(data.filenameColumn) ? data.filenameColumn : autoFilenameCol;

  const effectiveContactMapping = useMemo<BulkContactMapping>(() => {
    if (!isContact) return {};
    const next: BulkContactMapping = {};
    for (const { key } of BULK_CONTACT_FIELDS) {
      const saved = contactMapping?.[key];
      next[key] =
        saved !== undefined && (saved === '' || columns.includes(saved))
          ? saved
          : (autoContactMapping[key] ?? '');
    }
    return next;
  }, [isContact, contactMapping, columns, autoContactMapping]);

  // Store the detected column defaults so the selection survives re-renders.
  useEffect(() => {
    if (columns.length === 0) return;
    const updates: Partial<BulkCsvData> = {};
    if (payloadCol !== data.payloadColumn) updates.payloadColumn = payloadCol;
    if (filenameCol !== data.filenameColumn) updates.filenameColumn = filenameCol;
    if (isContact && !data.contactMapping && Object.keys(autoContactMapping).length > 0) {
      updates.contactMapping = autoContactMapping;
    }
    if (Object.keys(updates).length > 0) onChange(updates);
  }, [columns, payloadCol, filenameCol, data.payloadColumn, data.filenameColumn, isContact, data.contactMapping, autoContactMapping, onChange]);

  return {
    payloadCol,
    filenameCol,
    isPayloadAutoMatched: !data.payloadColumn || data.payloadColumn === autoPayloadCol,
    isFilenameAutoMatched: !data.filenameColumn || data.filenameColumn === autoFilenameCol,
    autoContactMapping,
    effectiveContactMapping,
    hasPostalMatch: POSTAL_CONTACT_FIELDS.some(({ key }) => Boolean(effectiveContactMapping[key])),
  };
}

type ColumnMappingStatus = 'auto-matched' | 'mapped' | 'optional';

interface ColumnMappingCardProps {
  heading: string;
  headingTone?: 'accent' | 'soft';
  badgePrefix: string;
  status: ColumnMappingStatus;
  selectId: string;
  selectLabel: string;
  selectTestId?: string;
  descriptionId?: string;
  value: string;
  columns: readonly string[];
  emptyOptionLabel?: string;
  sampleValue: string | undefined;
  sampleTestId: string;
  onChange: (value: string) => void;
}

/** Card pairing one target field or QR property with its CSV column selector, match badge, and first-row sample cell. */
const ColumnMappingCard: FC<ColumnMappingCardProps> = ({
  heading,
  headingTone = 'accent',
  badgePrefix,
  status,
  selectId,
  selectLabel,
  selectTestId,
  descriptionId,
  value,
  columns,
  emptyOptionLabel,
  sampleValue,
  sampleTestId,
  onChange,
}) => (
  <div className="space-y-2 rounded-lg border border-line bg-surface p-3.5 shadow-2xs">
    <div className="flex items-center justify-between">
      <span
        className={
          headingTone === 'soft'
            ? 'text-xs font-semibold tracking-wider text-fg-soft uppercase'
            : 'text-xs font-semibold tracking-wider text-accent-strong uppercase'
        }
      >
        {heading}
      </span>
      {status === 'auto-matched' ? (
        <span
          className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent-strong"
          data-testid={`${badgePrefix}-auto-matched-badge`}
        >
          <Sparkles className="size-3" aria-hidden="true" />
          Auto-matched
        </span>
      ) : status === 'mapped' ? (
        <span
          className="inline-flex items-center rounded-full border border-line bg-surface-sunken px-2 py-0.5 text-xs font-medium text-fg-muted"
          data-testid={`${badgePrefix}-mapped-badge`}
        >
          Mapped
        </span>
      ) : (
        <span className="text-xs text-fg-muted italic">Optional</span>
      )}
    </div>

    <SelectField
      id={selectId}
      label={selectLabel}
      value={value}
      data-testid={selectTestId}
      aria-describedby={descriptionId}
      onChange={(e) => onChange(e.target.value)}
    >
      {emptyOptionLabel !== undefined && <option value="">{emptyOptionLabel}</option>}
      {columns.map((col) => (
        <option key={col} value={col}>
          {col}
        </option>
      ))}
    </SelectField>
    {descriptionId && (
      <span id={descriptionId} className="sr-only">
        {status === 'auto-matched' ? 'Auto-matched column choice' : 'Manually mapped column choice'}
      </span>
    )}

    {sampleValue !== undefined && (
      <div
        className="rounded bg-surface-sunken p-2 text-xs text-fg-muted"
        data-testid={sampleTestId}
      >
        <span className="mb-0.5 block text-xs font-medium tracking-wider text-fg-soft uppercase">
          Sample Cell
        </span>
        <p className="truncate font-mono text-xs text-fg" title={sampleValue}>
          {sampleValue || <span className="text-fg-muted italic">(empty)</span>}
        </p>
      </div>
    )}
  </div>
);

export interface BulkCsvColumnMappingProps {
  csvContent: string;
  isContact: boolean;
  columns: readonly string[];
  rows: readonly CsvRow[];
  payloadCol: string;
  filenameCol: string;
  isPayloadAutoMatched: boolean;
  isFilenameAutoMatched: boolean;
  contactMapping: BulkContactMapping | undefined;
  autoContactMapping: BulkContactMapping;
  effectiveContactMapping: BulkContactMapping;
  hasPostalMatch: boolean;
  onChange: (updates: Partial<BulkCsvData>) => void;
  onDownloadTemplate: () => void;
}

/**
 * Column mapping section for Bulk CSV Batch: renders either the single-column
 * QR Content + File Name cards or the eleven-field Contact Card mapping grid
 * with a collapsible Postal Address accordion.
 */
export const BulkCsvColumnMapping: FC<BulkCsvColumnMappingProps> = ({
  csvContent,
  isContact,
  columns,
  rows,
  payloadCol,
  filenameCol,
  isPayloadAutoMatched,
  isFilenameAutoMatched,
  contactMapping,
  autoContactMapping,
  effectiveContactMapping,
  hasPostalMatch,
  onChange,
  onDownloadTemplate,
}) => {
  const renderContactCard = ({ key, label, controlId }: BulkContactFieldDescriptor) => {
    const currentVal = effectiveContactMapping[key] ?? '';
    const autoVal = autoContactMapping[key] ?? '';
    const savedVal = contactMapping?.[key];
    const hasValidSavedVal =
      savedVal !== undefined && (savedVal === '' || columns.includes(savedVal));
    const isFieldAutoMatched = Boolean(
      currentVal && (!hasValidSavedVal || savedVal === autoVal)
    );
    const status: ColumnMappingStatus = isFieldAutoMatched
      ? 'auto-matched'
      : currentVal
        ? 'mapped'
        : 'optional';

    return (
      <ColumnMappingCard
        key={key}
        heading={label}
        badgePrefix={controlId}
        status={status}
        selectId={controlId}
        selectLabel={label}
        selectTestId={controlId}
        value={currentVal}
        columns={columns}
        emptyOptionLabel="(None)"
        sampleValue={currentVal ? rows[0]?.[currentVal] : undefined}
        sampleTestId={`${controlId}-sample-preview`}
        onChange={(selectedColumn) =>
          onChange({
            contactMapping: { ...effectiveContactMapping, [key]: selectedColumn },
          })
        }
      />
    );
  };

  const filenameCard = (
    <ColumnMappingCard
      heading="File Name"
      headingTone="soft"
      badgePrefix="filename"
      status={isFilenameAutoMatched ? 'auto-matched' : 'mapped'}
      selectId="bulk-filename-column"
      selectLabel="File Name Column"
      descriptionId="bulk-filename-column-desc"
      value={filenameCol}
      columns={columns}
      sampleValue={rows[0]?.[filenameCol]}
      sampleTestId="bulk-filename-sample-preview"
      onChange={(filenameColumn) => onChange({ filenameColumn })}
    />
  );

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface-sunken p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-3">
        <div>
          <h3 className="text-sm font-semibold text-fg">
            {isContact ? 'Contact Field Mapping' : 'Column Mapping'}
          </h3>
          <p className="text-xs text-fg-muted">
            {isContact
              ? 'Match your CSV columns to contact card fields and file names'
              : 'Match your CSV columns to QR code content and file names'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isContact && columns.length > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChange({ payloadColumn: filenameCol, filenameColumn: payloadCol })}
              className="flex items-center gap-1.5 text-xs"
              title="Swap Content and File Name columns"
            >
              <ArrowLeftRight className="size-3.5" aria-hidden="true" />
              Swap Columns
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onDownloadTemplate}
            className="flex items-center gap-1.5 text-xs"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Download Sample Template
          </Button>
        </div>
      </div>

      {isContact ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CORE_CONTACT_FIELDS.map(renderContactCard)}
            {filenameCard}
          </div>

          <AccordionItem
            key={csvContent}
            title="Postal Address"
            defaultOpen={hasPostalMatch}
            panelId="bulk-contact-postal-panel"
          >
            <div className="grid gap-4 pt-1 sm:grid-cols-2">
              {POSTAL_CONTACT_FIELDS.map(renderContactCard)}
            </div>
          </AccordionItem>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <ColumnMappingCard
            heading="QR Content"
            badgePrefix="payload"
            status={isPayloadAutoMatched ? 'auto-matched' : 'mapped'}
            selectId="bulk-payload-column"
            selectLabel="Content Column"
            descriptionId="bulk-payload-column-desc"
            value={payloadCol}
            columns={columns}
            sampleValue={rows[0]?.[payloadCol]}
            sampleTestId="bulk-payload-sample-preview"
            onChange={(payloadColumn) => onChange({ payloadColumn })}
          />

          {filenameCard}
        </div>
      )}
    </div>
  );
};
