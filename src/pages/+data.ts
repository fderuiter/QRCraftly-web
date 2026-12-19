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

import type { PageContextServer } from 'vike/types';
import { buildPageContent, toClientPageContent, type ClientPageContent } from '@/data/pageContent';

/**
 * Hands each page its full prose on `pageContext.serverPageContent` (excluded from `passToClient`,
 * so static prose stays SSR-only) and returns only the lightweight {@link ClientPageContent}
 * that Vike serializes into `vike_pageContext` and `index.pageContext.json`.
 * @param pageContext - The page being rendered.
 * @returns The minimal client-serializable page content.
 */
export default function data(pageContext: PageContextServer): ClientPageContent {
  const fullContent = buildPageContent(pageContext);
  pageContext.serverPageContent = fullContent;
  return toClientPageContent(fullContent);
}
