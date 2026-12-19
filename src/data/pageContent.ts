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
  getRegistryKeyForPath,
} from './contentRegistry';
import type { ToolCopy } from './copy/types';
import { getGuide } from './guides';
import { LANDING_PAGE_IDS } from './landingPages';
import { landingPageContent } from './landingPageContent';
import { TYPE_PAGE_TYPES } from './relatedPages';
import { getGuideFaqs, guideFaqAnswer } from './guideFaqs';
import { typeGuides } from './typeGuides';
import { generateGuideIndexSchema, generateGuideSchema, generateSchema, generateVideoPageSchema } from '../utils/schemaGenerator';
import { SITE_VIDEOS } from './videos';
import { resolveDomainForPath, type JsonLdObject } from '../utils/metadataEngine';

export {
  buildPageContent,
  toClientPageContent,
  type AnyPageContent,
  type ClientPageContent,
} from './pageProseBuilder';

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
