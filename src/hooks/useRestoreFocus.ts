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

import { useEffect, useRef, type RefObject } from 'react';

/** Either a ref to the destination element or a resolver function called when restoring focus. */
export type FocusTarget = RefObject<HTMLElement | null> | (() => HTMLElement | null);

/** Optional configuration for {@link useRestoreFocus}. */
export interface UseRestoreFocusOptions {
  /**
   * Optional element (such as a visually hidden `<input type="file">`) that should also
   * yield focus to the target when the state transition completes.
   */
  fromRef?: RefObject<HTMLElement | null>;
}

function resolveTarget(target: FocusTarget): HTMLElement | null {
  return typeof target === 'function' ? target() : target.current;
}

function shouldRestoreFocus(active: Element | null, fromRef?: RefObject<HTMLElement | null>): boolean {
  if (active === null || active === document.body || active === document.documentElement) {
    return true;
  }
  return fromRef?.current != null && active === fromRef.current;
}

/**
 * Moves keyboard focus to `target` when `when` transitions from `false` to `true` after mount,
 * preventing focus from dropping to `document.body` when a state transition unmounts the active
 * control. Never steals focus if the user has already moved focus to another interactive element.
 *
 * Uses the `requestAnimationFrame` safety check pattern from `useFocusTrap` to retry once after
 * paint if the browser drops the synchronous focus call.
 *
 * @param target - Ref or getter resolving the surviving control to focus.
 * @param when - Condition that becomes `true` when the destination control is mounted.
 * @param options - Optional transition settings (such as a hidden file input ref).
 */
export function useRestoreFocus(
  target: FocusTarget,
  when: boolean,
  options?: UseRestoreFocusOptions
): void {
  const prevWhenRef = useRef(when);
  const targetRef = useRef(target);
  const fromRefRef = useRef(options?.fromRef);

  useEffect(() => {
    targetRef.current = target;
    fromRefRef.current = options?.fromRef;
  });

  useEffect(() => {
    const wasActive = prevWhenRef.current;
    prevWhenRef.current = when;

    if (wasActive || !when) return undefined;

    const destination = resolveTarget(targetRef.current);
    if (!destination || typeof destination.focus !== 'function') return undefined;

    if (!shouldRestoreFocus(document.activeElement, fromRefRef.current)) {
      return undefined;
    }

    destination.focus();

    // Retry once after paint for browsers that drop the first call, without taking focus
    // back if the user or another component focused a different control in the meantime.
    const rafId = requestAnimationFrame(() => {
      const currentTarget = resolveTarget(targetRef.current);
      if (
        currentTarget &&
        typeof currentTarget.focus === 'function' &&
        shouldRestoreFocus(document.activeElement, fromRefRef.current)
      ) {
        currentTarget.focus();
      }
    });

    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [when]);
}
