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

import { type ComponentPropsWithoutRef, type ReactNode, type Ref } from 'react';
import { ChevronRight } from 'lucide-react';
import { mergeClasses } from './styles';

export interface DisclosureProps extends Omit<ComponentPropsWithoutRef<'details'>, 'children'> {
  /** Visible toggle label rendered inside the native `<summary>` element. */
  summary: ReactNode;
  /** Optional classes merged onto the `<summary>` element. */
  summaryClassName?: string;
  /** Content revealed when the disclosure is expanded. */
  children: ReactNode;
  /** React 19 ref forwarded to the underlying `<details>` element. */
  ref?: Ref<HTMLDetailsElement>;
}

/**
 * Native `<details>`/`<summary>` disclosure primitive satisfying WCAG 2.2 SC 2.5.8
 * (minimum 24px target height) with semantic design tokens, centered alignment, and
 * unclipped `:focus-visible` outlines. Collapsed content remains in prerendered HTML
 * without extra client JavaScript.
 */
export function Disclosure({
  summary,
  summaryClassName,
  className,
  children,
  ref,
  ...rest
}: DisclosureProps) {
  return (
    <details ref={ref} className={mergeClasses('group', className)} {...rest}>
      <summary
        className={mergeClasses(
          'flex min-h-6 min-w-6 cursor-pointer list-none items-center gap-1.5 rounded-sm font-medium text-fg [&::-webkit-details-marker]:hidden',
          summaryClassName
        )}
      >
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-fg-muted group-open:rotate-90 motion-safe:transition-transform"
        />
        {summary}
      </summary>
      {children}
    </details>
  );
}
