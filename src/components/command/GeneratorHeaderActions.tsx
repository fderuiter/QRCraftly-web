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

import { useEffect, useState } from 'react';
import { CircleHelp, Command as CommandIcon, Keyboard } from 'lucide-react';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Tooltip } from '@/components/ui/Tooltip';

/** Which generator command dialog is open, if any. */
export type GeneratorCommandPanel = 'closed' | 'palette' | 'help';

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

interface GeneratorCommandTriggersProps {
  /** Opens the command palette. */
  onOpenPalette: () => void;
  /** Opens the keyboard shortcuts dialog. */
  onOpenShortcuts: () => void;
}

/**
 * Visible header controls for the generator command palette (with a platform-aware shortcut
 * tooltip) and the keyboard shortcuts dialog. Renders without eagerly importing
 * `GeneratorCommands.tsx`, `useGeneratorShortcuts.ts`, `CommandPalette.tsx`, or `commands.ts`.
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
