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

import type { Page } from '@playwright/test';

interface TargetSizeAuditOptions {
  /** Allow WCAG 2.2 SC 2.5.8 24px spacing exception between non-overlapping undersized targets. */
  allowSpacingException?: boolean;
  /** Skip native range inputs whose thumb target is sized by the browser. */
  skipRangeInputs?: boolean;
}

/**
 * Audits visible interactive controls for the 24x24px minimum target size (WCAG 2.2 SC 2.5.8).
 * Inline prose links inside running text are exempt, while standalone links inside navigation,
 * headings, list items, and table cells are audited even when rendered with `display: inline`.
 * @param page - Playwright page to audit.
 * @param minPx - Minimum target size in CSS pixels.
 * @param options - Audit mode options.
 * @returns Descriptions of undersized interactive controls.
 */
export async function findUndersizedTargets(
  page: Page,
  minPx: number,
  options: TargetSizeAuditOptions = {}
): Promise<string[]> {
  const { allowSpacingException = false, skipRangeInputs = false } = options;

  return page.evaluate(
    ({ threshold, useSpacingException, skipRange }) => {
      const selector = [
        'a[href]',
        'button',
        'summary',
        'select',
        'textarea',
        'input:not([type="hidden"])',
        '[role="button"]',
        '[role="link"]',
        '[role="radio"]',
        '[role="tab"]',
        '[role="switch"]',
        '[role="menuitem"]',
        '[role="checkbox"]',
        '[role="slider"]',
        '[tabindex]:not([tabindex="-1"])',
      ].join(', ');

      /**
       * Returns true when a link is a standalone navigation/list/heading/table target rather
       * than an inline prose link inside running text.
       */
      function isStandaloneLink(el: HTMLElement): boolean {
        if (el.closest('nav, h1, h2, h3, h4, h5, h6')) return true;
        const container = el.closest('li, td, th');
        if (!container) return false;
        const paragraph = el.closest('p');
        if (paragraph && container.contains(paragraph)) return false;
        for (const child of Array.from(container.childNodes)) {
          if (child === el || (child instanceof Element && child.contains(el))) continue;
          if (child.nodeType === Node.TEXT_NODE && (child.textContent?.trim().length ?? 0) > 0) {
            return false;
          }
          if (child instanceof Element) {
            const childDisplay = getComputedStyle(child).display;
            if (childDisplay === 'inline' && (child.textContent?.trim().length ?? 0) > 0) {
              return false;
            }
          }
        }
        return true;
      }

      interface MeasuredTarget {
        el: HTMLElement;
        box: DOMRect;
        cx: number;
        cy: number;
        isUndersized: boolean;
        isInlineProseLink: boolean;
      }

      const targets: MeasuredTarget[] = [];

      for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
        const style = getComputedStyle(el);
        if (style.visibility !== 'visible' || style.display === 'none' || style.opacity === '0') continue;
        if (el.closest('[inert], [hidden]')) continue;
        const enclosingDetails = el.closest('details');
        if (enclosingDetails && !enclosingDetails.open && !el.closest('summary')) continue;
        if (skipRange && el instanceof HTMLInputElement && el.type === 'range') continue;

        let box = el.getBoundingClientRect();
        if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
          const label = el.closest('label');
          if (label) box = label.getBoundingClientRect();
        }
        if (box.width <= 1 || box.height <= 1) continue;

        const isLink = el.tagName === 'A' || el.getAttribute('role') === 'link';
        const isInlineProseLink = isLink && style.display === 'inline' && !isStandaloneLink(el);
        const isUndersized = box.width < threshold - 0.5 || box.height < threshold - 0.5;
        targets.push({
          el,
          box,
          cx: box.left + box.width / 2,
          cy: box.top + box.height / 2,
          isUndersized,
          isInlineProseLink,
        });
      }

      const radius = (threshold - 0.5) / 2;
      const radiusSq = radius * radius;
      const diameter = threshold - 0.5;
      const violations: string[] = [];

      for (const target of targets) {
        if (!target.isUndersized || target.isInlineProseLink) continue;

        let shouldReport = !useSpacingException;
        if (useSpacingException) {
          for (const other of targets) {
            if (other === target || target.el.contains(other.el) || other.el.contains(target.el)) continue;

            const dx = Math.max(other.box.left - target.cx, 0, target.cx - other.box.right);
            const dy = Math.max(other.box.top - target.cy, 0, target.cy - other.box.bottom);
            if (dx * dx + dy * dy < radiusSq) {
              shouldReport = true;
              break;
            }

            if (other.isUndersized && !other.isInlineProseLink) {
              if (Math.hypot(target.cx - other.cx, target.cy - other.cy) < diameter) {
                shouldReport = true;
                break;
              }
            }
          }
        }

        if (shouldReport) {
          const name = target.el.getAttribute('aria-label') || target.el.textContent?.trim().slice(0, 30) || target.el.tagName;
          violations.push(
            `${target.el.tagName.toLowerCase()} "${name}" ${Math.round(target.box.width)}x${Math.round(target.box.height)} (< ${threshold}x${threshold}px)`
          );
        }
      }

      return violations;
    },
    { threshold: minPx, useSpacingException: allowSpacingException, skipRange: skipRangeInputs }
  );
}
