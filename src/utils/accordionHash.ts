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

/**
 * Resolves the DOM element targeted by the current URL hash fragment, or null if absent/malformed.
 * @returns The matching element, or null.
 */
function resolveHashTarget(): HTMLElement | null {
  const rawHash = window.location.hash.slice(1);
  if (!rawHash) return null;
  let targetId: string;
  try {
    targetId = decodeURIComponent(rawHash);
  } catch {
    return null;
  }
  return targetId ? document.getElementById(targetId) : null;
}

/**
 * Scrolls to `target` on the next animation frame and again once the accordion panel finishes
 * its height transition.
 * @param panel - The accordion region panel being opened.
 * @param target - The anchored descendant element inside `panel`.
 */
export function scrollTargetIntoOpenedAccordion(panel: Element, target: HTMLElement): void {
  requestAnimationFrame(() => target.scrollIntoView());
  panel.addEventListener('transitionend', () => target.scrollIntoView(), { once: true });
}

/**
 * Subscribes to URL hash changes (and runs immediately for the initial hash), invoking `onTarget`
 * whenever the hash resolves to an existing DOM element.
 * @param onTarget - Handler invoked with the resolved hash target element.
 * @returns Cleanup function removing the `hashchange` listener.
 */
export function subscribeAccordionHash(onTarget: (target: HTMLElement) => void): () => void {
  const handleHash = () => {
    const target = resolveHashTarget();
    if (target) onTarget(target);
  };
  handleHash();
  window.addEventListener('hashchange', handleHash);
  return () => window.removeEventListener('hashchange', handleHash);
}
