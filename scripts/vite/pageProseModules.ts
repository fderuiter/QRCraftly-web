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

import nodeModule from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import type { PageContent } from '../../src/data/pageProseBuilder';
import { resolve as tsResolve } from '../utils/ts-resolve.js';

export const PAGE_PROSE_LOADER_ID = 'virtual:page-prose-loader';
const RESOLVED_LOADER_ID = `\0${PAGE_PROSE_LOADER_ID}`;
export const PAGE_PROSE_ROUTE_PREFIX = 'virtual:page-prose/';
const RESOLVED_ROUTE_PREFIX = `\0${PAGE_PROSE_ROUTE_PREFIX}`;

const WATCHED_DATA_FILES = [
  'contentRegistry.ts',
  'guides.ts',
  'guideFaqs.ts',
  'landingPageContent.ts',
  'landingPages.ts',
  'pageGuides.ts',
  'pageProseBuilder.ts',
  'relatedPages.ts',
  'typeGuides.ts',
];

interface ProseBuilderModule {
  buildPageContent: (ctx: { urlPathname: string }) => PageContent;
  getProseRouteIds: () => string[];
}

let hooksRegistered = false;
let builderPromise: Promise<ProseBuilderModule> | null = null;

/**
 * Dynamically loads `src/data/pageProseBuilder.ts` via Node's native TypeScript support and
 * the repo's `ts-resolve.js` hook so Vite's config bundler never attempts to resolve `@/` aliases.
 * @param dataDir - Absolute path to `src/data`.
 * @returns The prose builder exports.
 */
function loadProseBuilder(dataDir: string): Promise<ProseBuilderModule> {
  if (!hooksRegistered && typeof nodeModule.registerHooks === 'function') {
    nodeModule.registerHooks({ resolve: tsResolve });
    hooksRegistered = true;
  }
  if (!builderPromise) {
    const builderUrl = pathToFileURL(path.join(dataDir, 'pageProseBuilder.ts')).href;
    builderPromise = import(/* @vite-ignore */ builderUrl) as Promise<ProseBuilderModule>;
  }
  return builderPromise;
}

/**
 * Generates Vite code-split lazy per-route prose modules (`virtual:page-prose/<routeId>`)
 * behind `virtual:page-prose-loader`. Each route's prose is emitted into its own dynamic-import
 * chunk so initial prerendered loads never download prose JSON or JS, while client-side SPA
 * navigation loads only the target route's prose on demand via native ESM `import()`.
 * @returns The Vite plugin.
 */
export function pageProseModules(): Plugin {
  const dataDir = path.resolve(import.meta.dirname, '../../src/data');

  return {
    name: 'qrcraftly:page-prose-modules',
    resolveId(id) {
      if (id === PAGE_PROSE_LOADER_ID) return RESOLVED_LOADER_ID;
      if (id.startsWith(PAGE_PROSE_ROUTE_PREFIX)) return `\0${id}`;
      return undefined;
    },
    async load(id) {
      if (id === RESOLVED_LOADER_ID) {
        for (const file of WATCHED_DATA_FILES) {
          this.addWatchFile(path.join(dataDir, file));
        }
        const { getProseRouteIds } = await loadProseBuilder(dataDir);
        const routeIds = getProseRouteIds();
        const cases = routeIds
          .map(
            (routeId) =>
              `    case ${JSON.stringify(routeId)}: return (await import(${JSON.stringify(`${PAGE_PROSE_ROUTE_PREFIX}${routeId}`)})).default;`
          )
          .join('\n');
        return `export async function loadPageProse(routeId) {\n  switch (routeId) {\n${cases}\n    default: return null;\n  }\n}\n`;
      }
      if (id.startsWith(RESOLVED_ROUTE_PREFIX)) {
        const routeId = id.slice(RESOLVED_ROUTE_PREFIX.length);
        const { buildPageContent, getProseRouteIds } = await loadProseBuilder(dataDir);
        if (!getProseRouteIds().includes(routeId)) return undefined;
        for (const file of WATCHED_DATA_FILES) {
          this.addWatchFile(path.join(dataDir, file));
        }
        const urlPathname = routeId === 'index' ? '/' : `/${routeId}`;
        const prose = buildPageContent({ urlPathname });
        return `export default ${JSON.stringify(prose)};\n`;
      }
      return undefined;
    },
  };
}
