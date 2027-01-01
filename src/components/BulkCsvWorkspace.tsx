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

import { useCallback, useMemo, useRef, useState, type ComponentType } from 'react';
import { DEFAULT_CONFIG } from '@/packages/core/config';
import { QRType } from '@/packages/core/types';
import type { ScanFix } from '@/packages/scannability/policy';
import { QRProvider, useQRStore, useQRStoreSelector } from '@/context/QRContext';
import { usePageContent } from '@/data/PageContentContext';
import { useGeneratorPreview } from '@/hooks/useGeneratorPreview';
import { useUndoToast } from '@/hooks/useUndoToast';
import { useWarmGeneratorCache } from '@/hooks/useServiceWorkerUpdate';
import { ToolWorkspaceHeader, ToolWorkspaceLayout } from './ToolWorkspaceLayout';
import { GeneratorModeSwitcher } from './GeneratorModeSwitcher';
import { PreviewCard } from './generator/PreviewCard';
import { fixPatch, resetPatch } from './generator/decisions';
import {
  GeneratorHeaderActions,
  type GeneratorCommandPanel,
} from './command/GeneratorHeaderActions';
import { DeferredGeneratorCommands } from './command/DeferredGeneratorCommands';
import type { InputProps } from './inputs/inputInitialStates';
import { PresetInputComponent, useInputLogic, type EagerInputOverride } from './inputs/useInputLogic';
import StyleControls from './StyleControls';
import { SidebarContent } from './SidebarContent';
import { Alert } from './ui/Alert';
import { SectionHeading } from './ui/SectionHeading';

/** One-line promise under the generator heading. */
const WORKSPACE_SUBTITLE = 'Open source, no sign-up, never expires.';

/** Id of the preview region (target of the mobile jump link). */
const PREVIEW_ID = 'qr-preview';

/** Initial QR config for the Bulk CSV workspace; starts empty so the sample preview is shown until a file is loaded. */
const BULK_CSV_INITIAL_CONFIG = {
  ...DEFAULT_CONFIG,
  type: QRType.BULK_CSV,
  value: '',
};

/**
 * Primary control panel for the Bulk CSV workspace: wires `BulkCsvInput` directly
 * to `QRContext` without the single-QR `TypeSelector` or `Scan QR Code` dialog.
 */
function BulkCsvContentControl() {
  const store = useQRStore();
  const type = useQRStoreSelector((state) => state.config.type);
  const value = useQRStoreSelector((state) => state.config.value);
  const contentConfig = useMemo(() => ({ type, value }), [type, value]);
  const { InputComponent, inputProps, flush } = useInputLogic(
    contentConfig,
    store.updateConfig,
    store.setContentRefused,
  );

  return (
    <section>
      <SectionHeading eyebrow="CSV & Batch" className="mb-4" />
      <div id="qr-content-input" className="space-y-4" onBlur={flush}>
        <InputComponent {...inputProps} />
      </div>
    </section>
  );
}

/**
 * Secondary control panel for styling all generated batch QR codes.
 */
function BulkCsvAppearanceControl() {
  const store = useQRStore();
  const config = useQRStoreSelector((state) => state.config);

  return (
    <section>
      <SectionHeading eyebrow="Appearance" className="mb-4" />
      <StyleControls config={config} onChange={store.updateConfig} />
    </section>
  );
}

/**
 * Concise batch banner rendered below the Row 1 live preview in place of the single-QR ExportBar.
 */
function BatchPreviewBanner({ isEmpty }: { isEmpty: boolean }) {
  return (
    <div data-testid="bulk-preview-banner">
      <Alert variant="info" role="note" title="Row 1 preview">
        {isEmpty
          ? 'Upload a CSV, TXT, or Excel file to preview Row 1 with your selected style. All valid rows export together as one ZIP archive.'
          : 'Showing Row 1 with your current style and scannability check. Every valid row uses this design when you click Generate Batch.'}
      </Alert>
    </div>
  );
}

export interface BulkCsvWorkspaceProps {
  /** Fallback heading when the content registry does not supply one. */
  title?: string;
  /** Tool identifier passed to `SidebarContent`. */
  toolId?: string;
  /** Single lazy input component supplied by the `/bulk-csv-qr-code/` route so `INPUT_REGISTRY` stays out of startup. */
  inputComponent?: ComponentType<InputProps<typeof QRType.BULK_CSV>>;
}

function BulkCsvWorkspaceInner({
  title = 'Bulk QR Code Generator from CSV',
  toolId = 'bulk-csv-qr-code',
}: BulkCsvWorkspaceProps) {
  useWarmGeneratorCache({ enabled: !import.meta.env.DEV });
  const heading = usePageContent()?.tool?.heading ?? title;
  const errorCorrectionLevel = useQRStoreSelector((state) => state.config.errorCorrectionLevel);
  const store = useQRStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const preview = useGeneratorPreview(canvasRef);
  const [commandPanel, setCommandPanel] = useState<GeneratorCommandPanel>('closed');

  const handleFix = useCallback(
    (fix: ScanFix) => {
      store.updateConfig(fixPatch(fix));
    },
    [store],
  );

  const notifyUndo = useUndoToast();
  const handleResetDefault = useCallback(() => {
    store.updateConfig(resetPatch());
    notifyUndo('Colors reset');
  }, [store, notifyUndo]);

  const guardPreviewExport = useCallback(
    (run: () => void | Promise<void>) => {
      if (preview.isEmpty || preview.refused) return;
      void run();
    },
    [preview.isEmpty, preview.refused],
  );

  const commandActions = useMemo(
    () => ({
      jumpToPreview: () => {
        document.getElementById(PREVIEW_ID)?.scrollIntoView?.({ block: 'start' });
      },
    }),
    [],
  );

  return (
    <div className="w-full" id="top">
      <ToolWorkspaceLayout
        controlsLabel="Bulk CSV Settings"
        previewLabel="Row 1 QR Code Preview"
        previewId={PREVIEW_ID}
        header={
          <ToolWorkspaceHeader
            title={heading}
            subtitle={WORKSPACE_SUBTITLE}
            modeSwitcher={<GeneratorModeSwitcher currentMode="bulk" />}
            previewId={PREVIEW_ID}
            previewJumpLabel="Preview Row 1"
            actions={
              <GeneratorHeaderActions
                onOpenPalette={() => setCommandPanel('palette')}
                onOpenShortcuts={() => setCommandPanel('help')}
              />
            }
          />
        }
        controls={<BulkCsvContentControl />}
        secondary={<BulkCsvAppearanceControl />}
        preview={
          <PreviewCard
            canvasRef={canvasRef}
            preview={preview}
            errorCorrectionLevel={errorCorrectionLevel}
            onFix={handleFix}
            onResetDefault={handleResetDefault}
            guardExport={guardPreviewExport}
            exportBar={<BatchPreviewBanner isEmpty={preview.isEmpty} />}
          />
        }
      />
      <DeferredGeneratorCommands
        actions={commandActions}
        panel={commandPanel}
        onPanelChange={setCommandPanel}
      />

      {/* Educational content: full width below the workspace, at article width. */}
      <div className="border-t border-line bg-surface">
        <div className="mx-auto max-w-3xl px-4 pb-4 sm:px-6">
          <SidebarContent toolId={toolId} />
        </div>
      </div>
    </div>
  );
}

/**
 * Dedicated Bulk CSV batch QR code workspace built on `ToolWorkspaceLayout`.
 * Omits single-QR `TypeSelector`, `ExportBar`, `WalletDialog`, and mobile sticky download chrome.
 * @param props - Workspace heading and tool identifier.
 * @returns The Bulk CSV workspace wrapped in `QRProvider` with appearance retention.
 */
export function BulkCsvWorkspace({
  title = 'Bulk QR Code Generator from CSV',
  toolId = 'bulk-csv-qr-code',
  inputComponent,
}: BulkCsvWorkspaceProps) {
  const presetInput = useMemo<EagerInputOverride | null>(
    () => (inputComponent ? { type: QRType.BULK_CSV, Component: inputComponent } : null),
    [inputComponent],
  );

  return (
    <PresetInputComponent.Provider value={presetInput}>
      <QRProvider initialConfig={BULK_CSV_INITIAL_CONFIG} retainAppearance>
        <BulkCsvWorkspaceInner title={title} toolId={toolId} />
      </QRProvider>
    </PresetInputComponent.Provider>
  );
}
