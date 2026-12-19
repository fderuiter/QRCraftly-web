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

type TemplateModule = typeof import('@/packages/qr-export/template');

let cachedTemplateModule: TemplateModule | null = null;
let inFlightTemplateLoad: Promise<TemplateModule> | null = null;

/**
 * Returns the loaded template renderer module, or `null` if it has not been requested yet.
 */
export function getTemplateRenderer(): TemplateModule | null {
  return cachedTemplateModule;
}

/**
 * Dynamically loads `@/packages/qr-export/template` once and caches the module namespace in memory.
 */
export function loadTemplateRenderer(): Promise<TemplateModule> {
  if (cachedTemplateModule) {
    return Promise.resolve(cachedTemplateModule);
  }
  if (!inFlightTemplateLoad) {
    inFlightTemplateLoad = import('@/packages/qr-export/template')
      .then((mod) => {
        cachedTemplateModule = mod;
        return mod;
      })
      .catch((err) => {
        inFlightTemplateLoad = null;
        throw err;
      });
  }
  return inFlightTemplateLoad;
}
