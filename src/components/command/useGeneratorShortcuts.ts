import { useEffect, useRef } from 'react';

/** What the generator shortcuts can trigger. */
export interface ShortcutHandlers {
  undo: () => void;
  redo: () => void;
  /** Downloads in the format chosen last. Omitted in batch mode. */
  download?: () => void;
  /** Copies the preview image. Omitted in batch mode. */
  copyImage?: () => void;
  /** Opens the command palette, or closes it when it is open. */
  togglePalette: () => void;
  showHelp: () => void;
  /** Whether the command palette is open. */
  paletteOpen: boolean;
}

const TEXT_ENTRY = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

function getPlatformHint(): string {
  if (typeof navigator === 'undefined') return '';
  if ('userAgentData' in navigator) {
    const uad = navigator.userAgentData;
    if (typeof uad === 'object' && uad !== null && 'platform' in uad && typeof uad.platform === 'string' && uad.platform.length > 0) {
      return uad.platform;
    }
  }
  return navigator.userAgent;
}

/** Whether the shortcut modifier is the Command key (Apple platforms) rather than Ctrl. */
export function usesCommandKey(): boolean {
  return /Mac|iPhone|iPad/i.test(getPlatformHint());
}

/**
 * Generator keyboard shortcuts: Ctrl/Cmd+K palette, Ctrl/Cmd+Z undo, Shift+Ctrl/Cmd+Z (or
 * Ctrl+Y) redo, Ctrl/Cmd+S download, Ctrl/Cmd+C copy the image while the preview has focus,
 * and Ctrl/Cmd+/ for the cheat sheet. Undo, redo and copy leave text fields alone so typing
 * keeps its native behaviour. While another dialog is open only the palette key still works.
 * @param handlers - What each shortcut does; read at the time of the key press.
 */
export function useGeneratorShortcuts(handlers: ShortcutHandlers): void {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const h = ref.current;
      const key = event.key.toLowerCase();
      const mod = usesCommandKey() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      const target = event.target instanceof Element ? event.target : null;
      const typing = target?.closest(TEXT_ENTRY) != null;
      const dialogOpen = document.querySelector('[aria-modal="true"]') !== null;

      if (mod && !event.altKey && key === 'k') {
        if (dialogOpen && !h.paletteOpen) return;
        event.preventDefault();
        h.togglePalette();
        return;
      }
      if (dialogOpen) return;

      if (mod && !event.altKey && key === 's') {
        if (h.download) {
          event.preventDefault();
          h.download();
        }
      } else if (mod && !event.altKey && !typing && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) h.redo();
        else h.undo();
      } else if (mod && !event.altKey && !typing && !event.shiftKey && key === 'y' && !usesCommandKey()) {
        event.preventDefault();
        h.redo();
      } else if (mod && !event.shiftKey && !event.altKey && !typing && key === 'c') {
        if (h.copyImage) {
          const inPreview = target?.closest('[data-testid="qr-stage"]') != null || target?.closest('#qr-preview') != null;
          if (inPreview && (window.getSelection()?.isCollapsed ?? true)) {
            event.preventDefault();
            h.copyImage();
          }
        }
      } else if (mod && !event.altKey && (event.key === '/' || event.key === '?')) {
        event.preventDefault();
        h.showHelp();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
