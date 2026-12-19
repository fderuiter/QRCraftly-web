/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

/** The one Trusted Types policy the app creates, named in the CSP's `trusted-types` directive (#1172). */
export const TRUSTED_TYPES_POLICY = 'qrcraftly';

/**
 * The parts of the Trusted Types API this module uses. TypeScript's DOM library does not
 * declare it, and the `Worker` and `register` signatures there do not know `TrustedScriptURL`,
 * so the policy's results are typed as the strings they stand for. Only the sinks read them.
 */
interface QrcraftlyPolicy {
  createScriptURL(input: string): string;
  createHTML(input: string): string;
}

interface TrustedTypePolicyFactory {
  createPolicy(
    name: string,
    rules: { createScriptURL(input: string): string; createHTML(input: string): string },
  ): QrcraftlyPolicy;
}

declare global {
  var trustedTypes: TrustedTypePolicyFactory | undefined;
}

/**
 * Accepts a script URL only when it is on this page's origin.
 * @param input - The URL text, absolute or relative to the page.
 * @returns The input, unchanged.
 * @throws TypeError when the URL is on another origin or cannot be parsed.
 */
export function assertSameOriginScriptUrl(input: string): string {
  const { origin } = globalThis.location;
  let parsed: URL;
  try {
    parsed = new URL(input, origin);
  } catch {
    throw new TypeError(`Refused script URL that does not parse: ${input}`);
  }
  if (parsed.origin !== origin) throw new TypeError(`Refused script URL from another origin: ${parsed.origin}`);
  return input;
}

let policy: QrcraftlyPolicy | null | undefined;

/**
 * The app's policy, created on first use. Null where the browser has no Trusted Types, which
 * also means it ignores the CSP directive. The policy object never leaves `@/packages/core`,
 * so its HTML rule is reachable only through `parseInertMarkup` and `trustedBuildHtml`.
 * @returns The policy, or null.
 */
export function getPolicy(): QrcraftlyPolicy | null {
  if (policy === undefined) {
    policy =
      globalThis.trustedTypes?.createPolicy(TRUSTED_TYPES_POLICY, {
        createScriptURL: assertSameOriginScriptUrl,
        // Only parseInertMarkup (inert DOMParser document) and trustedBuildHtml (SanitizedHtml build-time docs) reach this rule.
        createHTML: (input) => input,
      }) ?? null;
  }
  return policy;
}

/**
 * Wraps build-time HTML through the `qrcraftly` Trusted Types policy for `SanitizedHtml` and
 * `PrerenderedContentSlot` (#1172). Never call this on user input or runtime-fetched markup;
 * `tests/xss_sink_inventory.test.ts` restricts its use to those two audited components.
 * @param html - Build-time HTML string.
 * @returns A `TrustedHTML` value where Trusted Types exists, otherwise the raw string unchanged.
 */
export function trustedBuildHtml(html: string): string {
  return getPolicy()?.createHTML(html) ?? html;
}

/**
 * Wraps a worker or service worker script URL for a Trusted Types sink (#1172).
 * @param url - The script URL.
 * @returns A `TrustedScriptURL` where Trusted Types exists, otherwise the URL unchanged.
 * @throws TypeError when the URL is on another origin.
 */
export function trustedScriptUrl(url: string): string;
export function trustedScriptUrl(url: string | URL): string | URL;
export function trustedScriptUrl(url: string | URL): string | URL {
  const trusted = getPolicy();
  return trusted ? trusted.createScriptURL(String(url)) : url;
}

/**
 * The browser's `Worker`, with every script URL passed through {@link trustedScriptUrl} (#1172).
 * Each call site binds it to a local `Worker` and keeps Vite's literal worker pattern (the
 * constructor called on `new URL('./x.ts', import.meta.url)`), because that text is how Vite finds a
 * worker to bundle; wrapping the URL argument instead would hide the worker from the build. A file
 * that binds the local `Worker` must not also read the global one by that name (write
 * `globalThis.Worker`): esbuild then renames the local, Vite no longer sees the pattern and ships
 * the worker's TypeScript source as a data URL. `tests/build-output` checks every worker is
 * bundled. The class is made on each call, from whatever `Worker` the page has then, so tests can
 * stub the global.
 * @returns A `Worker` subclass.
 */
export function sameOriginWorker(): typeof Worker {
  return class SameOriginWorker extends globalThis.Worker {
    constructor(scriptURL: string | URL, options?: WorkerOptions) {
      super(trustedScriptUrl(scriptURL), options);
    }
  };
}
