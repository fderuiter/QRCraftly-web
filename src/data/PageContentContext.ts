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

import { createContext, useContext } from 'react';
import type { AnyPageContent, PageContent } from './pageProseBuilder';

/**
 * The content of the page being rendered, from the global `+data` hook (see `pageContent.ts`).
 * During SSR (and in component tests), this holds the full `PageContent` prose; in the browser,
 * it holds the minimal `ClientPageContent` while static prose is preserved from SSR DOM or
 * loaded lazily on client-side SPA navigation.
 */
export const PageContentContext = createContext<AnyPageContent | null>(null);

/**
 * Reads the content of the page being rendered.
 * @returns The page's content, or null when no page provides it.
 */
export function usePageContent(): AnyPageContent | null {
  return useContext(PageContentContext);
}

/**
 * Checks whether a {@link PageContentContext} value carries full prose (from SSR
 * `serverPageContent`, a lazy SPA chunk, or a test helper) rather than only the minimal
 * client payload.
 * @param content - The page content value to inspect.
 * @returns True when `content` carries full prose fields.
 */
export function hasFullPageContent(content: AnyPageContent | null | undefined): content is PageContent {
  return content !== null && content !== undefined && 'related' in content && Array.isArray(content.related);
}
