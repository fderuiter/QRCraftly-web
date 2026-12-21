import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { CircleHelp, Command as CommandIcon, Keyboard } from 'lucide-react';
import { useQRStore } from '@/context/QRContext';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Tooltip } from '@/components/ui/Tooltip';
import { useToast } from '@/components/ui/Toast';
import { useUndoToast } from '@/hooks/useUndoToast';
import { useLatestSelection } from '@/hooks/useLatestSelection';
import { usesCommandKey, useGeneratorShortcuts } from './useGeneratorShortcuts';
import type { buildCommands, Command, GeneratorActions } from './commands';
import type { StyleFileResult } from '@/utils/styleFile';

// The palette, its command list and the style file code load on first use, so they cost
// nothing on a page that never opens them.
const loadPalette = () => import('./CommandPalette');
const CommandPalette = lazy(() => loadPalette().then((m) => ({ default: m.CommandPalette })));
const ShortcutHelp = lazy(() => loadPalette().then((m) => ({ default: m.ShortcutHelp })));

/** Which generator command dialog is open, if any. */
export type GeneratorCommandPanel = 'closed' | 'palette' | 'help';

interface GeneratorCommandTriggersProps {
  /** Opens the command palette. */
  onOpenPalette: () => void;
  /** Opens the keyboard shortcuts dialog. */
  onOpenShortcuts: () => void;
}

/**
 * Visible header controls for the generator command palette (with a platform-aware shortcut
 * tooltip) and the keyboard shortcuts dialog. Renders without eagerly importing
 * `CommandPalette.tsx` or `commands.ts`.
 * @internal
 * @param props - Trigger callbacks.
 * @param props.onOpenPalette - Opens the command palette.
 * @param props.onOpenShortcuts - Opens the keyboard shortcuts dialog.
 * @returns The header trigger controls.
 */
export function GeneratorCommandTriggers({ onOpenPalette, onOpenShortcuts }: GeneratorCommandTriggersProps) {
  // Start with the non-Apple label on SSR/initial hydration so macOS clients do not mismatch.
  const [isMac, setIsMac] = useState(false);
  useEffect(() => {
    setIsMac(usesCommandKey());
  }, []);

  const modLabel = isMac ? '⌘' : 'Ctrl';
  const paletteShortcut = isMac ? 'Meta+K' : 'Control+K';
  const helpShortcut = isMac ? 'Meta+/' : 'Control+/';

  return (
    <>
      <Tooltip content={`Commands (${modLabel}+K)`} side="bottom">
        <Button
          variant="icon"
          iconOnly
          size="sm"
          shape="round"
          onClick={onOpenPalette}
          aria-label="Commands"
          aria-keyshortcuts={paletteShortcut}
        >
          <CommandIcon className="size-4" aria-hidden="true" />
        </Button>
      </Tooltip>
      <span className="hidden sm:inline-flex">
        <Tooltip content={`Keyboard shortcuts (${modLabel}+/)`} side="bottom">
          <Button
            variant="icon"
            iconOnly
            size="sm"
            shape="round"
            onClick={onOpenShortcuts}
            aria-label="Keyboard shortcuts"
            aria-keyshortcuts={helpShortcut}
          >
            <Keyboard className="size-4" aria-hidden="true" />
          </Button>
        </Tooltip>
      </span>
    </>
  );
}

/**
 * Shared workspace header actions (command palette, keyboard shortcuts, and "How to use" jump link)
 * for single-code and bulk CSV generator workspaces.
 * @param props - Trigger callbacks.
 * @param props.onOpenPalette - Opens the command palette.
 * @param props.onOpenShortcuts - Opens the keyboard shortcuts dialog.
 * @returns The header action controls.
 */
export function GeneratorHeaderActions({ onOpenPalette, onOpenShortcuts }: GeneratorCommandTriggersProps) {
  return (
    <>
      <GeneratorCommandTriggers onOpenPalette={onOpenPalette} onOpenShortcuts={onOpenShortcuts} />
      <Tooltip content="How to use" side="bottom">
        <ButtonLink href="#content-section" variant="icon" iconOnly size="lg" shape="round" aria-label="How to use">
          <CircleHelp className="size-5" aria-hidden="true" />
        </ButtonLink>
      </Tooltip>
    </>
  );
}

interface GeneratorCommandsProps {
  /** Export actions of the generator. */
  actions: GeneratorActions;
  /** Runs the Download button's action (the format chosen last). Omitted in batch mode. */
  onDownload?: () => void;
  /** Optional controlled panel state (for wiring visible header triggers). */
  panel?: GeneratorCommandPanel;
  /** Optional callback when the active panel changes. */
  onPanelChange?: (next: GeneratorCommandPanel) => void;
}

/**
 * Keyboard power features of the generator: shortcuts (undo, redo, download, copy, palette,
 * cheat sheet), the command palette, and saving and loading a style file by menu or by
 * dropping a `.json` file anywhere on the page. Renders nothing visible until a panel opens.
 * @param props - Component properties.
 * @param props.actions - Export actions of the generator.
 * @param props.onDownload - The Download button's action.
 * @param props.panel - Optional controlled panel state.
 * @param props.onPanelChange - Optional controlled panel state setter.
 * @returns The panels and the hidden file input.
 */
export function GeneratorCommands({ actions, onDownload, panel: controlledPanel, onPanelChange }: GeneratorCommandsProps) {
  const store = useQRStore();
  const { addToast } = useToast();
  const notifyUndo = useUndoToast();
  const [internalPanel, setInternalPanel] = useState<GeneratorCommandPanel>('closed');
  const panel = controlledPanel ?? internalPanel;
  const setPanel = useCallback(
    (next: GeneratorCommandPanel | ((current: GeneratorCommandPanel) => GeneratorCommandPanel)) => {
      const resolved = typeof next === 'function' ? next(panel) : next;
      if (controlledPanel === undefined) setInternalPanel(resolved);
      onPanelChange?.(resolved);
    },
    [controlledPanel, onPanelChange, panel]
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modLabel = usesCommandKey() ? '⌘' : 'Ctrl';

  // Only the newest style file is applied: an older one that finishes reading later, or one still
  // reading when the generator unmounts, changes nothing and shows no toast (#1705).
  const styleSelection = useLatestSelection();
  const applyStyleFile = useCallback(
    async (file: File) => {
      const isCurrent = styleSelection.begin();
      const showError = (message: string) => addToast({ type: 'error', message, duration: 6000 });
      let result: StyleFileResult;
      try {
        const { parseStyleFile, MAX_STYLE_FILE_BYTES } = await import('@/utils/styleFile');
        result = file.size > MAX_STYLE_FILE_BYTES
          ? ({ ok: false, reason: 'That file is too large to be a QRCraftly style file.' } as const)
          : parseStyleFile(await file.text());
      } catch {
        if (isCurrent()) showError('That style file could not be read. Try again.');
        return;
      }
      if (!isCurrent()) return;
      if (!result.ok) {
        showError(result.reason);
        return;
      }
      store.updateConfig(result.style);
      notifyUndo(result.skipped > 0 ? `Style loaded; ${result.skipped} setting${result.skipped === 1 ? '' : 's'} could not be used.` : 'Style loaded');
    },
    [store, addToast, notifyUndo, styleSelection]
  );

  const exportStyleFile = useCallback(async () => {
    const [{ serializeStyle }, { triggerFileDownload }] = await Promise.all([import('@/utils/styleFile'), import('@/utils/downloadManager')]);
    triggerFileDownload(new TextEncoder().encode(serializeStyle(store.getState().config)), 'qrcraftly-style.qrcraftly.json', 'application/json');
    addToast({ type: 'success', message: 'Style saved. It holds colors and layout only, never your content.', duration: 5000 });
  }, [store, addToast]);

  useGeneratorShortcuts({
    undo: () => void store.undo(),
    redo: () => void store.redo(),
    download: onDownload,
    copyImage: actions.copyImage,
    togglePalette: () => setPanel((current) => (current === 'palette' ? 'closed' : 'palette')),
    showHelp: () => setPanel('help'),
    paletteOpen: panel === 'palette',
  });

  // A style file dropped anywhere on the page. Zones that handle their own drops (the logo
  // upload) mark the event as handled first and are left alone.
  useEffect(() => {
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      const file = Array.from(event.dataTransfer?.files ?? []).find((f) => /\.json$/i.test(f.name));
      if (file) void applyStyleFile(file);
      else addToast({ type: 'info', message: 'Drop a .qrcraftly.json style file to load a style.', duration: 5000 });
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [applyStyleFile, addToast]);

  const close = useCallback(() => setPanel('closed'), [setPanel]);
  const [commands, setCommands] = useState<Command[]>([]);
  // Reads the latest store, actions and labels at the moment the palette's commands are built.
  const showPaletteCommands = useEffectEvent((build: typeof buildCommands) => {
    setCommands(
      build({
        store,
        actions,
        modLabel,
        notifyUndo,
        exportStyleFile: () => void exportStyleFile(),
        importStyleFile: () => fileInputRef.current?.click(),
        showShortcuts: () => setPanel('help'),
      })
    );
  });
  // Rebuilt each time the palette opens so Undo/Redo and the border label are current.
  useEffect(() => {
    if (panel !== 'palette') return;
    let cancelled = false;
    void import('./commands').then(({ buildCommands: build }) => {
      if (cancelled) return;
      showPaletteCommands(build);
    });
    return () => {
      cancelled = true;
    };
  }, [panel]);

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        tabIndex={-1}
        aria-label="Load style file"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void applyStyleFile(file);
        }}
      />
      {panel !== 'closed' && (
        <Suspense fallback={null}>
          {panel === 'palette' ? (
            <CommandPalette open onClose={close} commands={commands} />
          ) : (
            <ShortcutHelp
              open
              onClose={close}
              modLabel={modLabel}
              includeSingleExport={Boolean(onDownload || actions.copyImage)}
            />
          )}
        </Suspense>
      )}
    </>
  );
}
