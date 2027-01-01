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

import { useCallback, useMemo, useRef, type FC } from 'react';
import { previewRow, getBulkCsvTemplate, categorizeCsvRows, isContactContentType, type BulkContentType } from '@/packages/bulk-csv';
import { describeViolation, type BulkCsvData } from '@/packages/qr-payload/core';
import { type QRConfig, QRType } from '@/packages/core/types';
import { registerGeneratorContract, validateConfigWithRegistry } from '@/packages/qr-payload/contracts';
import { VCardContract } from '@/packages/qr-payload/vcard';
import { useQRStoreSelector } from '@/context/QRContext';
import { useRestoreFocus } from '@/hooks/useRestoreFocus';
import { useFileDrop } from '@/hooks/useFileDrop';
import { useBulkCsvExport } from '@/hooks/useBulkCsvExport';
import { useBulkCsvFileLoader, parseBulkCsvContent, CSV_DELIMITER_NAMES } from '@/hooks/useBulkCsvFileLoader';
import { triggerFileDownload } from '@/utils/downloadManager';
import { Button } from '../ui/Button';
import { SelectField } from '../ui/FormFields';
import { useToast } from '../ui/Toast';
import { BulkCsvColumnMapping, useBulkCsvColumnMapping } from './BulkCsvColumnMapping';
import { BulkCsvDropZone } from './BulkCsvDropZone';
import { BulkCsvPreflightSummary } from './BulkCsvPreflightSummary';
import { BulkCsvProgressModal } from './BulkCsvProgressModal';
import { BulkCsvRowPreview } from './BulkCsvRowPreview';
import { BulkCsvStatusAlerts } from './BulkCsvStatusAlerts';
import { FileSpreadsheet, Upload, Download, Loader2 } from 'lucide-react';

export interface BulkCsvInputProps {
  data: BulkCsvData;
  onChange: (updates: Partial<BulkCsvData>) => void;
}

const BULK_CSV_ACCEPT =
  '.csv, .txt, .xlsx, text/csv, text/plain, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const isExportFormat = (v: string): v is BulkCsvData['exportFormat'] => v === 'png' || v === 'svg' || v === 'eps' || v === 'pdf';
const isContentType = (v: string): v is BulkContentType => v === 'link' || v === 'text' || v === 'vcard' || v === 'contact';

function validateRowConfig(cfg: QRConfig): string[] {
  registerGeneratorContract(QRType.VCARD, VCardContract);
  return validateConfigWithRegistry(cfg).violations.map(describeViolation);
}

/**
 * Bulk CSV Batch input: parses an uploaded CSV in memory, lets the user map the
 * payload and file name columns, and downloads one ZIP of PNG, SVG, EPS, or PDF QR codes.
 * Nothing is persisted or sent over the network.
 */
export const BulkCsvInput: FC<BulkCsvInputProps> = ({ data, onChange }) => {
  const currentConfig = useQRStoreSelector((state) => state.config);
  const { addToast } = useToast();

  const chooseFileButtonRef = useRef<HTMLButtonElement>(null);
  const changeFileButtonRef = useRef<HTMLButtonElement>(null);
  const hasCsv = Boolean(data.csvContent);

  const outcome = useMemo(() => parseBulkCsvContent(data.csvContent), [data.csvContent]);
  const columns = useMemo(() => outcome.table?.headers ?? [], [outcome]);
  const rows = useMemo(() => outcome.table?.rows ?? [], [outcome]);
  const rowNumbers = useMemo(() => outcome.table?.rowNumbers ?? [], [outcome]);
  const delimiterName = CSV_DELIMITER_NAMES[outcome.table?.delimiter ?? ','];

  const exportFormat = data.exportFormat || 'png';
  const contentType: BulkContentType = data.contentType ?? 'link';
  const isContact = isContactContentType(contentType);

  const mapping = useBulkCsvColumnMapping(data, columns, rows, isContact, onChange);
  const { payloadCol, filenameCol, effectiveContactMapping } = mapping;
  const rowCount = rows.length;

  const preview = useMemo(
    () => previewRow(data.csvContent, payloadCol, contentType, { contactMapping: effectiveContactMapping }),
    [data.csvContent, payloadCol, contentType, effectiveContactMapping]
  );

  // The row check reads only the design text (each row brings its own value and type), so
  // colour or size changes don't re-check every row.
  const { borderText, templateHeadline, templateSubtext, frameText } = currentConfig;
  const preflightReport = useMemo(() => {
    if (rows.length === 0 || (!isContact && !payloadCol)) return null;
    const designText = { borderText, templateHeadline, templateSubtext, frameText };
    return categorizeCsvRows(rows, payloadCol, designText, validateRowConfig, {
      contentType,
      rowNumbers,
      contactMapping: effectiveContactMapping,
    });
  }, [rows, payloadCol, isContact, borderText, templateHeadline, templateSubtext, frameText, contentType, rowNumbers, effectiveContactMapping]);

  const previewProblem =
    preview && preflightReport
      ? (preflightReport.invalidDetails.find((d) => d.rowNumber === preview.rowNumber && d.category === 'unsafe') ?? null)
      : null;

  const { handleFile } = useBulkCsvFileLoader({
    hasContactMapping: data.contactMapping !== undefined,
    onChange,
    addToast,
  });

  const exportState = useBulkCsvExport({
    csvContent: data.csvContent,
    fileName: data.fileName,
    exportFormat,
    exportResolution: data.exportResolution,
    contentType,
    isContact,
    payloadCol,
    filenameCol,
    effectiveContactMapping,
    rows,
    rowNumbers,
    preflightReport,
    currentConfig,
    validateRowConfig,
    addToast,
  });

  const onBulkFiles = useCallback(
    (files: File[]) => {
      void handleFile(files[0]);
    },
    [handleFile]
  );

  const { isDragging, inputRef: fileInputRef, dropProps, inputProps } = useFileDrop({
    accept: BULK_CSV_ACCEPT,
    disabled: exportState.isGenerating,
    onFiles: onBulkFiles,
  });

  const chooseFile = () => fileInputRef.current?.click();

  useRestoreFocus(changeFileButtonRef, hasCsv, { fromRef: fileInputRef });
  useRestoreFocus(chooseFileButtonRef, !hasCsv, { fromRef: fileInputRef });

  const buttonText = exportState.isGenerating
    ? 'Generating ZIP…'
    : !preflightReport || preflightReport.validCount === 0
      ? 'No Valid Rows to Generate'
      : preflightReport.emptyCount > 0 || preflightReport.unsafeCount > 0
        ? `Generate Batch for ${preflightReport.validCount} Valid Rows`
        : 'Generate Batch';

  const handleDownloadTemplate = () => {
    const { csv, fileName } = getBulkCsvTemplate(contentType);
    triggerFileDownload(new TextEncoder().encode(csv), fileName, 'text/csv');
  };

  const renderContentTypeSelect = (inputClassName?: string) => (
    <SelectField
      id="bulk-content-type"
      label="Content Type"
      inputClassName={inputClassName}
      value={contentType === 'contact' ? 'vcard' : contentType}
      onChange={(e) => { if (isContentType(e.target.value)) onChange({ contentType: e.target.value }); }}
    >
      <option value="link">Links (web addresses)</option>
      <option value="text">Plain text (exactly as typed)</option>
      <option value="vcard">Contact Card</option>
    </SelectField>
  );

  return (
    <div className="space-y-6">
      {/* One picker for both buttons; it stays out of the tab order, so focus lands on a visible button. */}
      <input
        ref={fileInputRef}
        {...inputProps}
        aria-label={data.csvContent ? 'Change CSV, TXT, or Excel file' : 'Upload CSV, TXT, or Excel file'}
        className="sr-only"
        tabIndex={-1}
      />
      {!data.csvContent ? (
        <BulkCsvDropZone isDragging={isDragging} dropProps={dropProps}>
          <div className="mt-5 w-full max-w-xs text-left">{renderContentTypeSelect('h-10')}</div>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <Button ref={chooseFileButtonRef} type="button" variant="primary" size="md" onClick={chooseFile} className="flex h-10 items-center gap-2">
              <Upload className="size-4" aria-hidden="true" />
              Choose File
            </Button>
            <Button type="button" variant="outline" size="md" onClick={handleDownloadTemplate} className="flex h-10 items-center gap-2">
              <Download className="size-4" aria-hidden="true" />
              Download Sample Template
            </Button>
          </div>
        </BulkCsvDropZone>
      ) : (
        <div
          {...dropProps}
          data-dragover={isDragging || undefined}
          className="space-y-4 rounded-xl border border-line bg-surface p-5 shadow-xs transition-colors data-dragover:border-accent data-dragover:ring-2 data-dragover:ring-accent"
        >
          <div className="flex items-center justify-between border-b border-line-subtle pb-3">
            <div className="flex items-center gap-3">
              <FileSpreadsheet className="size-5 text-accent" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-fg">{data.fileName || 'Uploaded CSV'}</p>
                <p className="text-xs text-fg-muted">
                  {rowCount} rows found • {columns.length} columns detected
                  {delimiterName && ` • ${delimiterName}-separated`}
                </p>
              </div>
            </div>
            <Button ref={changeFileButtonRef} type="button" variant="ghost" size="sm" onClick={chooseFile}>
              Change File
            </Button>
          </div>

          <BulkCsvStatusAlerts
            skippedRows={exportState.skippedRows}
            invalidDetails={preflightReport?.invalidDetails}
            parseError={outcome.error}
            truncatedTotalRows={outcome.table?.truncated ? outcome.table.totalRows : null}
            rowCount={rowCount}
            onExportErrorLog={exportState.handleExportErrorLog}
          />

          <BulkCsvColumnMapping
            csvContent={data.csvContent}
            isContact={isContact}
            columns={columns}
            rows={rows}
            contactMapping={data.contactMapping}
            onChange={onChange}
            onDownloadTemplate={handleDownloadTemplate}
            {...mapping}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            {renderContentTypeSelect()}
            <SelectField
              id="bulk-export-format"
              label="Image Format"
              value={exportFormat}
              onChange={(e) => { if (isExportFormat(e.target.value)) onChange({ exportFormat: e.target.value }); }}
            >
              <option value="png">PNG Image</option>
              <option value="svg">SVG Vector Image</option>
              <option value="eps">EPS Vector Image</option>
              <option value="pdf">PDF Document</option>
            </SelectField>
            {exportFormat === 'png' && (
              <SelectField
                id="bulk-export-resolution"
                label="PNG Width"
                value={String(data.exportResolution || 1000)}
                onChange={(e) => onChange({ exportResolution: Number(e.target.value) })}
              >
                <option value="500">500px</option>
                <option value="1000">1000px</option>
                <option value="2000">2000px</option>
                <option value="3000">3000px</option>
              </SelectField>
            )}
          </div>

          <BulkCsvRowPreview
            rows={rows}
            rowNumbers={rowNumbers}
            payloadColumn={payloadCol}
            filenameColumn={filenameCol}
            contentType={contentType}
            contactMapping={effectiveContactMapping}
          />

          {preflightReport && <BulkCsvPreflightSummary report={preflightReport} fileName={data.fileName} />}

          <p className="text-xs text-fg-muted" data-testid="bulk-preview-row">
            {preview
              ? `Preview: row ${preview.rowNumber}. Each row becomes its own QR code in the ZIP.`
              : isContact
                ? 'No row has valid contact information, so there is nothing to preview.'
                : 'No row has a value in the payload column, so there is nothing to preview.'}
            {previewProblem && ` This row is left out of the ZIP: ${previewProblem.reason}`}
          </p>

          <div className="pt-2">
            <Button
              variant="primary"
              fullWidth
              onClick={() => exportState.startBatchGeneration()}
              disabled={exportState.isGenerating || rowCount === 0 || !preflightReport || preflightReport.validCount === 0}
              className="flex items-center justify-center gap-2"
            >
              {exportState.isGenerating && <Loader2 className="size-4 animate-spin" />}
              {buttonText}
            </Button>
          </div>
        </div>
      )}

      <BulkCsvProgressModal
        isOpen={exportState.isGenerating}
        completedCount={exportState.completedCount}
        totalCount={exportState.totalCount}
        skippedCount={exportState.skippedRows.length}
        onCancel={exportState.cancelBatch}
      />
    </div>
  );
};
