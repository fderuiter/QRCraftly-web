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

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { GeneratorActions } from './commands';
import { usesCommandKey, type GeneratorCommandPanel } from './GeneratorHeaderActions';

const LazyGeneratorCommands = lazy(() =>
  import('./GeneratorCommands').then((module) => ({ default: module.GeneratorCommands })),
);

const TEXT_ENTRY_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

interface DeferredGeneratorCommandsProps {
  /** Export actions of the generator. */
  actions: GeneratorActions;
  /** Runs the Download button's action (the format chosen last). Omitted in batch mode. */
  onDownload?: () => void;
  /** Controlled command panel state driven by header triggers. */
  panel: GeneratorCommandPanel;
  /** Controlled command panel state setter. */
  onPanelChange: (next: GeneratorCommandPanel) => void;
}

/**
 * Defers loading `GeneratorCommands` and `useGeneratorShortcuts` out of the startup shell
 * until the visitor clicks a header trigger, presses a modifier shortcut key, drags/drops a
 * file, or reaches browser idle. Captures the triggering shortcut or drop so the first
 * interaction is never lost while the chunk loads.
 * @param props - Forwarded command actions and panel state.
 * @returns The lazy `GeneratorCommands` shell once activated, or null before activation.
 */
export function DeferredGeneratorCommands({
  actions,
  onDownload,
  panel,
  onPanelChange,
}: DeferredGeneratorCommandsProps) {
  const [activated, setActivated] = useState(false);
  const [commandsMounted, setCommandsMounted] = useState(false);
  const [pendingDropFiles, setPendingDropFiles] = useState<File[] | null>(null);
  const [pendingHistoryAction, setPendingHistoryAction] = useState<'undo' | 'redo' | null>(null);
  const shouldLoad = activated || panel !== 'closed';

  const latestRef = useRef({ actions, onDownload, panel, onPanelChange });
  useEffect(() => {
    latestRef.current = { actions, onDownload, panel, onPanelChange };
  });

  // Activate in the background once the browser is idle so subsequent interactions are instant.
  useEffect(() => {
    if (shouldLoad) return;
    const activate = () => setActivated(true);
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(activate, { timeout: 2500 });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(activate, 2500);
    return () => window.clearTimeout(handle);
  }, [shouldLoad]);

  // Lightweight pre-load listeners stay active until `GeneratorCommands` actually mounts and
  // attaches its own listeners, preventing any gap while the lazy chunk is in flight.
  useEffect(() => {
    if (commandsMounted) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      const isMac = usesCommandKey();
      const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!mod) return;

      const current = latestRef.current;
      const key = event.key.toLowerCase();
      const dialogOpen = document.querySelector('[aria-modal="true"]') !== null;
      const target = event.target instanceof Element ? event.target : null;
      const typing = target?.closest(TEXT_ENTRY_SELECTOR) != null;

      if (key === 'k') {
        if (dialogOpen && current.panel !== 'palette') return;
        event.preventDefault();
        current.onPanelChange(current.panel === 'palette' ? 'closed' : 'palette');
        setActivated(true);
        return;
      }
      if (dialogOpen) return;

      if (key === 's' && current.onDownload) {
        event.preventDefault();
        current.onDownload();
        setActivated(true);
      } else if (!typing && key === 'z') {
        event.preventDefault();
        setPendingHistoryAction(event.shiftKey ? 'redo' : 'undo');
        setActivated(true);
      } else if (!typing && !event.shiftKey && key === 'y' && !isMac) {
        event.preventDefault();
        setPendingHistoryAction('redo');
        setActivated(true);
      } else if (!typing && !event.shiftKey && key === 'c' && current.actions.copyImage) {
        const inPreview = target?.closest('[data-testid="qr-stage"]') != null || target?.closest('#qr-preview') != null;
        if (inPreview && (window.getSelection()?.isCollapsed ?? true)) {
          event.preventDefault();
          current.actions.copyImage();
          setActivated(true);
        }
      } else if (event.key === '/' || event.key === '?') {
        event.preventDefault();
        current.onPanelChange('help');
        setActivated(true);
      }
    };

    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setActivated(true);
    };
    const onDrop = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      setPendingDropFiles(Array.from(event.dataTransfer?.files ?? []));
      setActivated(true);
    };

    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [commandsMounted]);

  const clearPendingDropFiles = useCallback(() => setPendingDropFiles(null), []);
  const clearPendingHistoryAction = useCallback(() => setPendingHistoryAction(null), []);
  const handleCommandsMount = useCallback(() => setCommandsMounted(true), []);

  if (!shouldLoad) return null;

  return (
    <Suspense fallback={null}>
      <LazyGeneratorCommands
        actions={actions}
        onDownload={onDownload}
        panel={panel}
        onPanelChange={onPanelChange}
        initialDropFiles={pendingDropFiles}
        onConsumeDropFiles={clearPendingDropFiles}
        initialHistoryAction={pendingHistoryAction}
        onConsumeHistoryAction={clearPendingHistoryAction}
        onMount={handleCommandsMount}
      />
    </Suspense>
  );
}
