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

import { type HTMLAttributes, type Ref } from 'react';
import { mergeClasses } from './styles';

type AccessibleRegionName =
  | {
      /** Concise accessible name for the scrollable region. */
      'aria-label': string;
      'aria-labelledby'?: string;
    }
  | {
      'aria-label'?: string;
      /** Id of the visible heading or caption that names the scrollable region. */
      'aria-labelledby': string;
    };

export type ScrollableRegionProps = Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'tabIndex' | 'aria-label' | 'aria-labelledby'> &
  AccessibleRegionName & {
    ref?: Ref<HTMLDivElement>;
  };

/**
 * Keyboard-focusable scrollable container satisfying WCAG 2.2 SC 2.1.1 (Technique G202).
 * Centralizes `tabIndex={0}`, `role="region"`, a required accessible name, and a visible
 * `:focus-visible` ring so keyboard users can reach and scroll overflowed lists and tables
 * with arrow keys or Page Up / Page Down.
 */
export function ScrollableRegion({ className, ref, children, ...rest }: ScrollableRegionProps) {
  return (
    <div
      ref={ref}
      role="region"
      // A scrollable region must be focusable so keyboard users can scroll it (axe: scrollable-region-focusable).
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className={mergeClasses(
        'focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-none',
        className
      )}
      {...rest}
    >
      {children}
    </div>
  );
}
