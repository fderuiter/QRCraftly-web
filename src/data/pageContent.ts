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
 * Per-page content, built at prerender time (#1058).
 *
 * The content registry, the type guides and the landing copy describe every page. Shipping them
 * to the browser made each page download every other page's text. The global `+data` hook calls
 * {@link buildPageContent} on the server instead, so a page's HTML carries only its own entry,
 * and the page's structured data is rendered by the server-only Head ({@link getPageSchema}).
 * Client code imports only the types from this module.
 */

import {
  auxiliaryRegistry,
  contentRegistry,
  getMetadataForPageContext,
  getRegistryKeyForPath,
  type MetadataPageContext,
  type ToolContent,
} from './contentRegistry';
import type { ToolCopy } from './copy/types';
import { getGuide, getGuideArticle, getGuideSummaries, type GuideArticleContent, type GuideSummary } from './guides';
import { LANDING_GALLERIES, LANDING_PAGE_IDS, type LandingGalleryImage } from './landingPages';
import { landingPageContent, type LandingCopy } from './landingPageContent';
import { getExampleImage, getRelatedTypePages, TYPE_PAGE_TYPES, type RelatedPage } from './relatedPages';
import { getGuideFaqs, guideFaqAnswer } from './guideFaqs';
import { getPageGuides } from './pageGuides';
import { typeGuides, type TypeGuide } from './typeGuides';
import { generateGuideIndexSchema, generateGuideSchema, generateSchema, generateVideoPageSchema } from '../utils/schemaGenerator';
import { SITE_VIDEOS } from './videos';
import { resolveDomainForPath, type JsonLdObject } from '../utils/metadataEngine';

/** Everything a page renders from the shared content modules, for that page alone. */
export interface PageContent {
  /** Registry key of the page (`index` for `/`). */
  id: string;
  /** The document title. */
  title: string;
  /** The page's content registry entry, when it has one. */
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

/** The how-to steps and FAQs of each page that has its own copy module, by registry key. */
const pageCopy: Record<string, ToolCopy> = Object.fromEntries(
  Object.entries(import.meta.glob<{ copy?: ToolCopy }>(['./copy/*.ts', '!./copy/*.test.ts'], { eager: true }))
    .flatMap(([file, module]) => (module.copy ? [[file.slice('./copy/'.length, -'.ts'.length), module.copy]] : [])),
);

/** Registry pages that describe themselves with an application schema. */
const SCHEMA_PAGE_IDS: ReadonlySet<string> = new Set([
  ...Object.keys(TYPE_PAGE_TYPES),
  ...LANDING_PAGE_IDS,
  'qr-code-scanner',
  'about',
  'arcade',
  'file-transfer',
  'free-forever',
  'security',
]);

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
 * Builds the content one page renders.
 * @param pageContext - The page's path, plus its 404 state for the title.
 * @returns The page's own content.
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
  if (pageGuides.length > 0) content.guides = pageGuides;
  if (id === 'guides') content.guideIndex = getGuideSummaries();
  const article = id.startsWith('guides/') ? getGuideArticle(id.slice('guides/'.length)) : undefined;
  if (article) content.article = article;
  return content;
}

/**
 * Builds a page's own structured data (the site-wide graph is built by Head).
 * @param urlPathname - The page's path.
 * @returns The JSON-LD object, or undefined for pages without one.
 */
export function getPageSchema(urlPathname: string): JsonLdObject | undefined {
  const id = getRegistryKeyForPath(urlPathname);
  const domain = resolveDomainForPath(urlPathname);
  if (id === 'guides') return generateGuideIndexSchema(auxiliaryRegistry.guides.description, domain);
  if (id === 'videos') return generateVideoPageSchema(auxiliaryRegistry.videos.description, SITE_VIDEOS, domain);
  if (id.startsWith('guides/')) {
    const guide = getGuide(id.slice('guides/'.length));
    return guide ? generateGuideSchema(guide, domain) : undefined;
  }
  const tool = contentRegistry[id];
  if (!tool || !SCHEMA_PAGE_IDS.has(id)) return undefined;
  const landing = landingPageContent[id];
  const copy: ToolCopy = pageCopy[id] ?? (landing ? { howTo: landing.howTo, faqs: landing.faqs } : {});
  return generateSchema({ ...tool, ...copy, faqs: getPageFaqs(id, copy) }, domain, urlPathname);
}

/**
 * Lists every question a page shows in its FAQ: its own, then the ones made from its guide.
 * @param id - Registry key of the page.
 * @param copy - The page's own how-to and FAQs.
 * @returns The questions and plain-text answers, or undefined when there are none.
 */
function getPageFaqs(id: string, copy: ToolCopy): ToolCopy['faqs'] {
  const guide = typeGuides[id];
  const fromGuide = guide ? getGuideFaqs(guide).map((faq) => ({ question: faq.question, answer: guideFaqAnswer(faq) })) : [];
  const faqs = [...(copy.faqs ?? []), ...fromGuide];
  return faqs.length > 0 ? faqs : copy.faqs;
}
