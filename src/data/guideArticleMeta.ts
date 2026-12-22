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

import type { GuideArticleContent } from './guides';

/** Lightweight guide article header & table-of-contents metadata serialized to the client. */
export interface GuideArticleMeta {
  slug: string;
  title: string;
  lead: string;
  author: string;
  datePublished: string;
  dateModified: string;
  minutes: number;
  sections: readonly { id: string; label: string }[];
}

/**
 * Extracts the lightweight header and table-of-contents metadata from a full guide article.
 * Kept in its own leaf module so browser components (`GuideArticle.tsx`) and server prose builders
 * (`pageProseBuilder.ts`) share one implementation without pulling server-only prose into client bundles.
 * @param article - The full guide article content.
 * @returns Minimal metadata for `ArticleLayout`.
 */
export function toGuideArticleMeta(article: GuideArticleContent): GuideArticleMeta {
  const { guide, author, minutes } = article;
  return {
    slug: guide.slug,
    title: guide.title,
    lead: guide.lead,
    author,
    datePublished: guide.datePublished,
    dateModified: guide.dateModified,
    minutes,
    sections: [...guide.sections.map(({ id, heading }) => ({ id, label: heading })), { id: 'sources', label: 'Sources' }],
  };
}
