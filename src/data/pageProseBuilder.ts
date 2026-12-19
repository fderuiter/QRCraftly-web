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
 * Pure per-page prose builder shared by SSR (`src/pages/+data.ts`), unit tests, and the
 * build-time lazy SPA prose Vite plugin (`scripts/vite/pageProseModules.ts`).
 *
 * Kept free of `import.meta.glob` so Vite's plugin loader can execute it directly at build time.
 */

import {
  auxiliaryRegistry,
  contentRegistry,
  getMetadataForPageContext,
  getRegistryKeyForPath,
  type MetadataPageContext,
  type ToolContent,
} from './contentRegistry';
import { getGuideArticle, getGuideSummaries, guides, type GuideArticleContent, type GuideSummary } from './guides';
import { LANDING_GALLERIES, type LandingGalleryImage } from './landingPages';
import { landingPageContent, type LandingCopy } from './landingPageContent';
import { getExampleImage, getRelatedTypePages, type RelatedPage } from './relatedPages';
import { getPageGuides } from './pageGuides';
import { typeGuides, type TypeGuide } from './typeGuides';

/** Lightweight tool metadata serialized to the client for H1 headings and sidebar presence. */
export interface ClientToolContent {
  /** Visible H1 on generator/tool pages. */
  heading?: string;
}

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
 * Minimal client-serialized page context returned by `src/pages/+data.ts`.
 * Excludes long-form prose so prerendered HTML and `index.pageContext.json` stay compact.
 */
export interface ClientPageContent {
  /** Registry key of the page (`index` for `/`). */
  id: string;
  /** The document title. */
  title: string;
  /** Present when the route has a `SidebarContent` tool entry; carries only the H1 heading. */
  tool?: ClientToolContent;
  /** Header and table-of-contents entries for `/guides/*` routes. */
  articleMeta?: GuideArticleMeta;
  /** True when the route renders standalone `<GuideLinks />` prose. */
  hasGuides?: boolean;
  /** True on `/guides` when the guide index list is prerendered. */
  hasGuideIndex?: boolean;
}

/** Everything a page renders from the shared content modules, for that page alone (server-only / lazy SPA). */
export interface PageContent extends ClientPageContent {
  /** The page's full content registry entry, when it has one. */
  tool?: ToolContent;
  /** Long-form sections of a generator page. */
  guide?: TypeGuide;
  /** How-to steps and FAQs of a landing page or the checker. */
  landing?: LandingCopy;
  /** Example picture of a type page. */
  example?: { src: string; alt: string };
  /** Example pictures of a landing page. */
  gallery?: readonly LandingGalleryImage[];
  /** Sibling generator pages to link to. */
  related: RelatedPage[];
  /** Guides to link to from the page body (#1309). */
  guides?: RelatedPage[];
  /** The article of a guide page (#1597). */
  article?: GuideArticleContent;
  /** The guide list of the `/guides` hub (#1597). */
  guideIndex?: GuideSummary[];
}

/** Union of minimal client payload and full server/lazy prose payload stored in `PageContentContext`. */
export type AnyPageContent = ClientPageContent | PageContent;

/**
 * Extracts the lightweight header and table-of-contents metadata from a full guide article.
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

/**
 * Strips static prose from a full {@link PageContent} object, leaving only the minimal
 * {@link ClientPageContent} needed for `<title>`, H1 headings, guide TOC, and slot detection.
 * @param content - The full server-built page content.
 * @returns The minimal client-serializable payload.
 */
export function toClientPageContent(content: PageContent): ClientPageContent {
  const client: ClientPageContent = {
    id: content.id,
    title: content.title,
  };
  if (content.tool) {
    client.tool = content.tool.heading ? { heading: content.tool.heading } : {};
  }
  if (content.article) {
    client.articleMeta = toGuideArticleMeta(content.article);
  }
  if (content.guides && content.guides.length > 0) {
    client.hasGuides = true;
  }
  if (content.guideIndex && content.guideIndex.length > 0) {
    client.hasGuideIndex = true;
  }
  return client;
}

/**
 * Resolves the {@link ToolContent} shown by `SidebarContent` for a route.
 * Auxiliary routes normally omit `content.tool`, except `/file-transfer/receive` which shares
 * sidebar parity with `/file-transfer` while keeping its auxiliary registry and schema contracts.
 * @param id - Registry key of the page.
 * @returns The resolved tool metadata, or undefined when the route has no sidebar overview.
 */
function resolveToolContent(id: string): ToolContent | undefined {
  if (contentRegistry[id]) return contentRegistry[id];
  if (id === 'file-transfer/receive') {
    const aux = auxiliaryRegistry[id];
    const sender = contentRegistry['file-transfer'];
    return {
      ...aux,
      url: `${sender.url}/receive`,
      features: [
        'Scan animated QR streams via live camera feed or local video file playback',
        'Join mid-stream with rateless Luby Transform fountain decoding (Prism wire format)',
        'Automatic detection and decoding of wallet-compatible BC-UR animated QR streams',
        'Zero-dependency AGPL-3.0-or-later Rust WebAssembly decoding and optional AES-256-GCM decryption with SHA-256 verification',
      ],
      schemaType: sender.schemaType,
      schemaCategory: sender.schemaCategory,
    };
  }
  return undefined;
}

/**
 * Builds the full content one page renders (used during SSR, tests, and lazy SPA prose chunks).
 * @param pageContext - The page's path, plus its 404 state for the title.
 * @returns The page's own full content.
 */
export function buildPageContent(pageContext: MetadataPageContext): PageContent {
  const id = getRegistryKeyForPath(pageContext.urlPathname);
  const content: PageContent = {
    id,
    title: getMetadataForPageContext(pageContext).title,
    related: getRelatedTypePages(id),
  };
  const tool = resolveToolContent(id);
  const guide = typeGuides[id];
  const landing = landingPageContent[id];
  const example = getExampleImage(id);
  const gallery = LANDING_GALLERIES[id];
  const pageGuides = getPageGuides(id);
  if (tool) content.tool = tool;
  if (guide) content.guide = guide;
  if (landing) content.landing = landing;
  if (example) content.example = example;
  if (gallery) content.gallery = gallery;
  if (pageGuides.length > 0) {
    content.guides = pageGuides;
    content.hasGuides = true;
  }
  if (id === 'guides') {
    content.guideIndex = getGuideSummaries();
    content.hasGuideIndex = true;
  }
  const article = id.startsWith('guides/') ? getGuideArticle(id.slice('guides/'.length)) : undefined;
  if (article) {
    content.article = article;
    content.articleMeta = toGuideArticleMeta(article);
  }
  return content;
}

/**
 * Lists every route registry key that has SSR-only prose eligible for lazy SPA loading.
 * Dynamically imported at build time by `scripts/vite/pageProseModules.ts`.
 * @internal
 * @returns Sorted unique list of route registry keys.
 */
export function getProseRouteIds(): string[] {
  const ids = new Set<string>([
    ...Object.keys(contentRegistry),
    'file-transfer/receive',
    'guides',
    ...guides.map((guide) => `guides/${guide.slug}`),
  ]);
  return [...ids].sort();
}
