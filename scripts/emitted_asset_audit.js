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
 * Emitted asset audit (#1351): the last postbuild step reads what will really ship in
 * `dist/client` and fails the build on anything a dependency or build tool could have slipped in.
 *
 * - HTML may load scripts, styles, frames, images and media from this site only. Plain links
 *   (`<a href>`, `rel="canonical"`) are navigation and stay allowed.
 * - CSS may not `@import` or `url()` another origin.
 * - JavaScript may not open a WebSocket, and every `http(s)://` host it names must be on the
 *   reviewed list below. A new host fails the build until someone checks why it is there.
 * - No file may hold a credential (the strict patterns from `secret-scanner.js`) or a private key.
 *
 * `bundle_ast_audit.js` checks which code may call `fetch`; this script checks the finished files,
 * after every step that rewrites HTML.
 */

import fs from 'node:fs';
import path from 'node:path';
import { AWS_REGEX, GCP_REGEX, GITHUB_REGEX, PRIVATE_KEY_REGEX, STRIPE_REGEX } from './secret-scanner.js';
import { walkFiles } from './utils/sourceFiles.js';

const DEFAULT_CLIENT_DIR = path.join(import.meta.dirname, '..', 'dist', 'client');

/**
 * Hosts the shipped JavaScript may name, each with why. Naming a host is not a request: these
 * are link targets, payload formats, namespaces and library error messages. The bundle audit and
 * the E2E network fixture stop real requests.
 */
export const REVIEWED_HOSTS = {
  'www.w3.org': 'XML namespaces in SVG rendering and export',
  'qrcraftly.com': 'Canonical links, share text and sample payloads',
  'github.com': 'Links to the source, licences and issues',
  'vike.dev': 'Error messages in the Vike client router',
  'react.dev': 'Error messages in React',
  'www.qrcode.com': 'Links to the QR code trademark and spec pages',
  'www.iso.org': 'Links to the ISO/IEC 18004 standard',
  'calendar.google.com': 'Event QR links that open Google Calendar',
  'calendar.yahoo.com': 'Event QR links that open Yahoo Calendar',
  'pay.google.com': 'Google Wallet save links, opened in a new tab only after the person confirms (#1411)',
  'wa.me': 'WhatsApp payload links',
  'x.com': 'Social profile payload links',
  'instagram.com': 'Social profile payload links',
  'facebook.com': 'Social profile payload links',
  'linkedin.com': 'Social profile payload links',
  'tiktok.com': 'Social profile payload links',
  'youtube.com': 'Social profile payload links',
  'youtu.be': 'YouTube short link payload links',
  'threads.net': 'Social profile payload links',
  'bsky.app': 'Social profile payload links',
  't.me': 'Social profile payload links',
  'maps.google.com': 'Location QR HTTPS Google Maps coordinate payload links',
  'paypal.me': 'Payment payload links',
  'venmo.com': 'Payment payload links',
  'cash.app': 'Payment payload links',
  'zoom.us': 'Sample meeting link',
  'example.com': 'Placeholder text',
  'meet.example.com': 'Placeholder text',
  'consumer.ftc.gov': 'Scam-reporting links in the safety guide',
  'www.ic3.gov': 'Scam-reporting links in the safety guide',
  'support.qr-code-generator.com': 'Source cited in a guide',
  'www.uniqode.com': 'Source cited in the no-subscription guide',
  'www.scanova.io': 'Source cited in the no-subscription guide',
  'help.qr.io': 'Source cited in the no-subscription guide',
  'www.qrcode-tiger.com': 'Source cited in the no-subscription guide',
  'me-qr.com': 'Source cited in the no-subscription guide',
  'doi.org': 'Source cited in the error-correction guide (Reed-Solomon paper DOI)',
  'developer.apple.com': 'Source cited in the export and wallet guide (Apple Wallet documentation)',
  'support.google.com': 'Links to Google Wallet and Contacts instructions in the user guides',
  'support.apple.com': 'Apple Contacts import instructions linked from the contact file guide',
  'support.microsoft.com': 'Excel text-formatting instructions linked from the contact file guide',
  'html.spec.whatwg.org': 'Source cited in the developer integration guide (WHATWG HTML Living Standard)',
  'www.rfc-editor.org': 'Source cited in the developer integration guide (RFC specification link)',
};

const EXTERNAL_URL = /^\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const LOCAL_SCHEMES = /^\s*(?:data|blob):/i;

/** Tags and attributes that make the browser load something when the page opens. */
const LOADING_ATTRIBUTES = {
  script: ['src', 'href', 'xlink:href'],
  img: ['src', 'srcset'],
  iframe: ['src'],
  frame: ['src'],
  embed: ['src'],
  object: ['data'],
  source: ['src', 'srcset'],
  video: ['src', 'poster'],
  audio: ['src'],
  track: ['src'],
  input: ['src'],
  image: ['href', 'xlink:href'],
  use: ['href', 'xlink:href'],
  feimage: ['href', 'xlink:href'],
  form: ['action'],
  base: ['href'],
};

/** `<link rel>` values that load a resource rather than describe a page. */
const LOADING_LINK_RELS = new Set(['stylesheet', 'preload', 'modulepreload', 'prefetch', 'preconnect', 'dns-prefetch', 'icon', 'apple-touch-icon', 'manifest', 'prerender']);

/** `<script type>` values that hold inert JSON data rather than executable code or import maps. */
const NON_EXECUTABLE_SCRIPT_TYPES = new Set(['application/json', 'application/ld+json']);

const NAMED_HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  sol: '/',
  lpar: '(',
  rpar: ')',
  nbsp: ' ',
};

const SECRET_PATTERNS = [
  ['AWS access key', AWS_REGEX],
  ['Stripe key', STRIPE_REGEX],
  ['GitHub token', GITHUB_REGEX],
  ['Google API key', GCP_REGEX],
  ['Private key', PRIVATE_KEY_REGEX],
];

/**
 * Decodes common named and numeric HTML character references in an attribute value.
 * @param {string} value - Raw attribute value.
 * @returns {string} Decoded attribute value.
 */
function decodeHtmlEntities(value) {
  if (!value || !value.includes('&')) return value;
  return value.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi, (match, hex, dec, named) => {
    if (hex !== undefined) {
      const codePoint = Number.parseInt(hex, 16);
      return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    }
    if (dec !== undefined) {
      const codePoint = Number.parseInt(dec, 10);
      return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    }
    return NAMED_HTML_ENTITIES[named.toLowerCase()] ?? match;
  });
}

/**
 * Strips XML CDATA markers from an inline SVG `<style>` or `<script>` body.
 * @param {string} text - Raw element body.
 * @returns {string} Body without CDATA delimiters.
 */
function stripCdata(text) {
  return text.replace(/<!\[CDATA\[|\]\]>/g, '');
}

/**
 * Reads the attributes of one start tag.
 * @param {string} source - The text between the tag name and `>`.
 * @returns {Map<string, string>} Lower-case attribute names mapped to their decoded values.
 */
function readAttributes(source) {
  const attributes = new Map();
  for (const match of source.matchAll(/([^\s=/>]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    attributes.set(match[1].toLowerCase(), decodeHtmlEntities(rawValue));
  }
  return attributes;
}

/**
 * Whether an attribute value loads from another origin. `srcset` lists several URLs.
 * @param {string} name - Attribute name.
 * @param {string} value - Attribute value.
 * @returns {boolean} True when any URL in it is external.
 */
function loadsExternal(name, value) {
  const urls = name === 'srcset' ? value.split(',').map((part) => part.trim().split(/\s+/)[0] ?? '') : [value];
  return urls.some((url) => EXTERNAL_URL.test(url) && !LOCAL_SCHEMES.test(url));
}

const TAG_BOUNDARY_CHARS = new Set([' ', '\t', '\n', '\r', '\f', '/', '>']);

/**
 * Finds the index of the closing `>` of a start tag, ignoring `>` inside quoted attribute values.
 * @param {string} markup - File contents.
 * @param {number} start - Index immediately after the tag name.
 * @returns {number} Index of `>`, or `-1` if unclosed.
 */
function findStartTagEnd(markup, start) {
  let quote = '';
  for (let i = start; i < markup.length; i += 1) {
    const ch = markup[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

/**
 * Extracts raw-text `<style>` or `<script>` blocks from HTML or SVG markup using a linear-time
 * scan that handles HTML5 end tags with trailing whitespace or attributes (e.g. `</script\t\n bar>`),
 * unclosed elements, and optional XML self-closing tags.
 * @param {string} markup - File contents.
 * @param {'style' | 'script'} tagName - Lower-case tag name to extract.
 * @param {boolean} [allowSelfClosing] - Whether `/>` closes the element (true for SVG/XML).
 * @returns {Array<{rawAttrs: string, body: string}>} Extracted elements.
 */
function extractRawTextElements(markup, tagName, allowSelfClosing = false) {
  const lower = markup.toLowerCase();
  const openPrefix = `<${tagName}`;
  const closePrefix = `</${tagName}`;
  const elements = [];
  let pos = 0;

  while (pos < lower.length) {
    const openIndex = lower.indexOf(openPrefix, pos);
    if (openIndex === -1) break;
    const afterOpen = lower[openIndex + openPrefix.length];
    if (!TAG_BOUNDARY_CHARS.has(afterOpen)) {
      pos = openIndex + openPrefix.length;
      continue;
    }
    const startTagEnd = findStartTagEnd(markup, openIndex + openPrefix.length);
    if (startTagEnd === -1) break;

    const rawAttrs = markup.slice(openIndex + openPrefix.length, startTagEnd);
    if (allowSelfClosing && rawAttrs.trimEnd().endsWith('/')) {
      pos = startTagEnd + 1;
      continue;
    }

    const bodyStart = startTagEnd + 1;
    let searchPos = bodyStart;
    let closeIndex = -1;
    let closeTagEnd = -1;
    while (searchPos < lower.length) {
      const candidate = lower.indexOf(closePrefix, searchPos);
      if (candidate === -1) break;
      const afterClose = lower[candidate + closePrefix.length];
      if (!TAG_BOUNDARY_CHARS.has(afterClose)) {
        searchPos = candidate + closePrefix.length;
        continue;
      }
      closeIndex = candidate;
      closeTagEnd = lower.indexOf('>', candidate + closePrefix.length);
      break;
    }

    if (closeIndex === -1) {
      elements.push({ rawAttrs, body: markup.slice(bodyStart) });
      break;
    }
    elements.push({ rawAttrs, body: markup.slice(bodyStart, closeIndex) });
    if (closeTagEnd === -1) break;
    pos = closeTagEnd + 1;
  }

  return elements;
}

/**
 * Audits inline `<style>` blocks in HTML or SVG markup.
 * @param {string} markup - File contents.
 * @param {string} file - Path for the report.
 * @param {boolean} [isSvg] - Strip `<![CDATA[...]]>` wrappers and honor self-closing tags (for SVG).
 * @returns {Array<{file: string, rule: string, detail: string}>} Violations.
 */
function auditInlineStyles(markup, file, isSvg = false) {
  const violations = [];
  for (const { body: rawBody } of extractRawTextElements(markup, 'style', isSvg)) {
    const body = isSvg ? stripCdata(rawBody) : rawBody;
    if (body) violations.push(...auditCss(body, file));
  }
  return violations;
}

/**
 * Audits inline `<script>` bodies in HTML or SVG markup, skipping external script tags and
 * non-executable JSON data blocks (`application/json`, `application/ld+json`).
 * @param {string} markup - File contents.
 * @param {string} file - Path for the report.
 * @param {string[]} externalAttrs - Attribute names that mark an external script tag.
 * @param {boolean} [isSvg] - Strip `<![CDATA[...]]>` wrappers and honor self-closing tags (for SVG).
 * @returns {Array<{file: string, rule: string, detail: string}>} Violations.
 */
function auditInlineScripts(markup, file, externalAttrs, isSvg = false) {
  const violations = [];
  for (const { rawAttrs, body: rawBody } of extractRawTextElements(markup, 'script', isSvg)) {
    const attributes = readAttributes(rawAttrs);
    if (externalAttrs.some((attr) => attributes.has(attr))) continue;
    const scriptType = (attributes.get('type') ?? '').split(';')[0].trim().toLowerCase();
    if (NON_EXECUTABLE_SCRIPT_TYPES.has(scriptType)) continue;
    const body = isSvg ? stripCdata(rawBody) : rawBody;
    if (body) violations.push(...auditScript(body, file));
  }
  return violations;
}

/**
 * Audits start tags shared across HTML and SVG documents.
 * @param {string} markup - File contents.
 * @param {string} file - Path for the report.
 * @param {{ checkMetaRefresh?: boolean, checkPresentationUrls?: boolean }} [options] - Mode flags.
 * @returns {Array<{file: string, rule: string, detail: string}>} Violations.
 */
function auditStartTags(markup, file, { checkMetaRefresh = false, checkPresentationUrls = false } = {}) {
  const violations = [];
  for (const match of markup.matchAll(/<([a-z][a-z0-9:-]*)\b([^>]*)>/gi)) {
    const tag = match[1].toLowerCase();
    const attributes = readAttributes(match[2]);
    const styleAttr = attributes.get('style');
    if (styleAttr) {
      violations.push(...auditCss(styleAttr, file));
    }
    if (checkPresentationUrls) {
      for (const [name, value] of attributes) {
        if (name !== 'style' && /url\s*\(/i.test(value)) {
          violations.push(...auditCss(value, file));
        }
      }
    }
    if (tag === 'link') {
      const rels = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/);
      const href = attributes.get('href') ?? '';
      if (rels.some((rel) => LOADING_LINK_RELS.has(rel)) && loadsExternal('href', href)) {
        violations.push({ file, rule: 'external-resource', detail: `<link rel="${attributes.get('rel')}" href="${href}">` });
      }
      continue;
    }
    if (checkMetaRefresh && tag === 'meta' && (attributes.get('http-equiv') ?? '').toLowerCase() === 'refresh') {
      violations.push({ file, rule: 'meta-refresh', detail: match[0] });
      continue;
    }
    for (const name of LOADING_ATTRIBUTES[tag] ?? []) {
      const value = attributes.get(name);
      if (value !== undefined && loadsExternal(name, value)) {
        violations.push({ file, rule: 'external-resource', detail: `<${tag} ${name}="${value}">` });
      }
    }
  }
  return violations;
}

/**
 * Finds tags, inline styles, and executable inline scripts in an HTML file that load from another
 * origin or reference WebSockets / unreviewed hosts.
 * @param {string} html - File contents.
 * @param {string} file - Path for the report.
 * @returns {Array<{file: string, rule: string, detail: string}>} Violations.
 */
export function auditHtml(html, file) {
  return [
    ...auditStartTags(html, file, { checkMetaRefresh: true }),
    ...auditInlineStyles(html, file),
    ...auditInlineScripts(html, file, ['src']),
  ];
}

/**
 * Audits an emitted SVG file for external resource references, external `<?xml-stylesheet?>`
 * targets, inline `<style>` blocks, `style` attributes, external `url()` values in presentation
 * attributes, and inline `<script>` bodies.
 * @param {string} svg - File contents.
 * @param {string} file - Path for the report.
 * @returns {Array<{file: string, rule: string, detail: string}>} Violations.
 */
export function auditSvg(svg, file) {
  const violations = [];
  for (const match of svg.matchAll(/<\?xml-stylesheet\b([\s\S]*?)\?>/gi)) {
    const attributes = readAttributes(match[1]);
    const href = attributes.get('href');
    if (href !== undefined && loadsExternal('href', href)) {
      violations.push({ file, rule: 'external-resource', detail: `<?xml-stylesheet href="${href}"?>` });
    }
  }
  violations.push(...auditStartTags(svg, file, { checkPresentationUrls: true }));
  violations.push(...auditInlineStyles(svg, file, true));
  violations.push(...auditInlineScripts(svg, file, ['src', 'href', 'xlink:href'], true));
  return violations;
}

/**
 * Finds `@import` or `url()` of another origin in a stylesheet.
 * @param {string} css - File contents.
 * @param {string} file - Path for the report.
 * @returns {Array<{file: string, rule: string, detail: string}>} Violations.
 */
export function auditCss(css, file) {
  const violations = [];
  const stripped = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');
  for (const match of stripped.matchAll(/(?:@import\s*(?:url\(|(?=['"]))|url\()\s*['"]?\s*([^'")\s;]+)/gi)) {
    if (loadsExternal('url', match[1])) violations.push({ file, rule: 'external-resource', detail: match[0] });
  }
  return violations;
}

/**
 * Lists the hosts a script names and flags WebSocket URLs and hosts nobody has reviewed.
 * @param {string} code - File contents.
 * @param {string} file - Path for the report.
 * @param {Record<string, string>} [reviewed] - Allowed hosts.
 * @returns {Array<{file: string, rule: string, detail: string}>} Violations.
 */
export function auditScript(code, file, reviewed = REVIEWED_HOSTS) {
  const violations = [];
  const seen = new Set();
  for (const match of code.matchAll(/\b(https?|wss?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)/gi)) {
    const scheme = match[1].toLowerCase();
    const host = match[2].toLowerCase();
    if (scheme.startsWith('ws')) {
      violations.push({ file, rule: 'websocket', detail: match[0] });
    } else if (!Object.hasOwn(reviewed, host) && !seen.has(host)) {
      seen.add(host);
      violations.push({ file, rule: 'unreviewed-host', detail: host });
    }
  }
  return violations;
}

/**
 * Finds credentials and private keys.
 * @param {string} text - File contents.
 * @param {string} file - Path for the report.
 * @returns {Array<{file: string, rule: string, detail: string}>} Violations.
 */
export function auditSecrets(text, file) {
  return SECRET_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([name]) => ({ file, rule: 'secret', detail: name }));
}

const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt', '.xml', '.webmanifest', '.svg', '.map']);

/**
 * Audits a built client directory.
 * @param {string} clientDir - The `dist/client` directory.
 * @returns {Array<{file: string, rule: string, detail: string}>} Every violation found.
 */
export function auditClientDir(clientDir) {
  const violations = [];
  for (const full of walkFiles(clientDir, { excludeDirs: [] })) {
    const file = path.relative(clientDir, full).split(path.sep).join('/');
    const extension = path.extname(full).toLowerCase();
    const textual = TEXT_EXTENSIONS.has(extension) || ['_headers', '_redirects'].includes(path.basename(full));
    if (!textual) continue;
    const text = fs.readFileSync(full, 'utf8');
    violations.push(...auditSecrets(text, file));
    if (extension === '.html') violations.push(...auditHtml(text, file));
    if (extension === '.svg') violations.push(...auditSvg(text, file));
    if (extension === '.css') violations.push(...auditCss(text, file));
    if (extension === '.js' || extension === '.mjs') violations.push(...auditScript(text, file));
  }
  return violations;
}

function main() {
  const clientDir = process.env.EMITTED_ASSET_CLIENT_DIR || DEFAULT_CLIENT_DIR;
  if (!fs.existsSync(clientDir)) {
    console.error(`❌ [Emitted Asset Audit] ${clientDir} does not exist. Run the build first.`);
    process.exit(1);
  }
  const violations = auditClientDir(clientDir);
  if (violations.length === 0) {
    console.log('✅ [Emitted Asset Audit] No external resources, unreviewed hosts or secrets in the build.');
    return;
  }
  console.error(`❌ [Emitted Asset Audit] ${violations.length} problem(s) in the build output:`);
  for (const v of violations) console.error(`  ${v.file}: ${v.rule}: ${v.detail}`);
  console.error('Fix: load resources from this site only and never ship credentials. If a new host is a');
  console.error('link or payload format rather than a request, add it to REVIEWED_HOSTS in');
  console.error('scripts/emitted_asset_audit.js with the reason, and say why in the PR.');
  process.exit(1);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  main();
}
