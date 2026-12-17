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

export const SafeUrlPipeline = {
  REGEX_URL_UNSAFE_CHARS: /[\x00-\x1F\x7F-\x9F\s\u200B-\u200D\u2060\uFEFF]+/g,
  REGEX_CONTROL_CHARS: /[\x00-\x1F\x7F-\x9F\u200B-\u200D\u2060\uFEFF]/g,

  DANGEROUS_PROTOCOLS: [
    // eslint-disable-next-line no-script-url -- a scheme to block, never a URL we navigate to.
    'javascript:',
    'vbscript:',
    'file:',
    'data:',
    'mk:',
    'blob:',
    'filesystem:',
    'jscript:',
    'wscript:',
    'mocha:',
    'about:',
    // OS and application handlers that can launch programs or install software (#1153).
    'intent:',
    'itms-services:',
    'ms-msdt:',
    'search-ms:',
    'ms-officecmd:',
    'jar:',
    'view-source:',
  ],

  /**
   * Schemes the Website URL and Meeting types accept: those types exist to link to something a
   * person opens, so anything outside this list is refused rather than blocklisted.
   */
  LINK_SCHEME_ALLOWLIST: new Set([
    'http',
    'https',
    'ftp',
    'mailto',
    'tel',
    'sms',
    'smsto',
    'geo',
    'maps',
    'zoommtg',
    'zoomus',
    'msteams',
    'webex',
    'skype',
    'facetime',
    'tg',
    'whatsapp',
  ]),

  /**
   * Schemes the Payment type accepts when a custom or raw payment payload carries an explicit
   * URI scheme: built-in networks/links plus standard open payment URI schemes.
   */
  PAYMENT_SCHEME_ALLOWLIST: new Set([
    'bitcoin',
    'ethereum',
    'solana',
    'litecoin',
    'upi',
    'http',
    'https',
    'lightning',
    'monero',
    'dogecoin',
    'bitcoincash',
    'payto',
  ]),

  decodeHtmlEntities(str: string): string {
    return str.replace(/&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?/g, (_match, hex, dec) => {
      return String.fromCharCode(hex ? parseInt(hex, 16) : parseInt(dec, 10));
    }).replace(/&([a-zA-Z]+);?/g, (match, name) => {
      const namedEntities: Record<string, string> = {
          'colon': ':',
          'tab': '\t',
          'newline': '\n',
          'quot': '"',
          'amp': '&',
          'lt': '<',
          'gt': '>',
      };
      return namedEntities[name.toLowerCase()] || match;
    });
  },

  decodeObfuscation(url: string, maxDepth = 10): string {
    let prev = '';
    let curr = url;
    let depth = maxDepth;

    while (prev !== curr && depth > 0) {
      prev = curr;
      try {
        curr = decodeURIComponent(curr);
      } catch (_e) {
        // Ignored malformed
      }
      curr = this.decodeHtmlEntities(curr);
      depth--;
    }
    return curr;
  },

  /**
   * Schemes that run script. They are refused even with whitespace after the colon,
   * because browsers still run `javascript: alert(1)`.
   */
  // eslint-disable-next-line no-script-url -- schemes to block, never URLs we navigate to.
  SCRIPT_PROTOCOLS: ['javascript:', 'vbscript:', 'jscript:', 'wscript:'],

  /**
   * Returns true when the input starts with a blocked scheme. Like a URL parser (WHATWG URL
   * §4.4), it drops control and zero-width characters anywhere and whitespace only at the
   * start, so prose such as "About: us" or "File: invoice.pdf" is not a scheme (#1274).
   */
  isDangerous(url: string | undefined): boolean {
    if (!url) return false;
    const decoded = this.decodeObfuscation(url)
      .replace(this.REGEX_CONTROL_CHARS, '')
      .replace(/^\s+/, '')
      .toLowerCase();
    if (this.SCRIPT_PROTOCOLS.some(p => decoded.startsWith(p))) return true;
    // A data URL with a space after the colon still runs when a media type or comma follows.
    if (/^data:\s*(?:[a-z0-9!#$&^_.+-]+\/|[;,])/.test(decoded)) return true;
    return this.DANGEROUS_PROTOCOLS.some(p => decoded.startsWith(p) && !/^\s/.test(decoded.slice(p.length)));
  },

  /**
   * Matches a valid multi-label DNS hostname (at least two RFC 1123 labels separated by dots).
   */
  REGEX_MULTI_LABEL_HOST: /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i,

  /**
   * Returns true when the input starts with a URI scheme (RFC 3986 §3.1), with or without a
   * following `//`. A `host:port` prefix such as `localhost:3000` or `example.com:8080/path`
   * is not a scheme (#1276); single-label prefixes other than `localhost` (such as `custom:1234`,
   * `tel:12345`, or `sms:99999`) and out-of-range ports remain explicit schemes.
   */
  hasExplicitScheme(url: string): boolean {
    const match = /^([a-z][a-z0-9+.-]*):/i.exec(url);
    if (!match) return false;
    const prefix = match[1];
    const portMatch = /^(\d{1,5})(?:[/?#]|$)/.exec(url.slice(match[0].length));
    if (portMatch) {
      const port = Number(portMatch[1]);
      const isHost = prefix.toLowerCase() === 'localhost' || this.REGEX_MULTI_LABEL_HOST.test(prefix);
      if (isHost && port >= 1 && port <= 65535) {
        return false;
      }
    }
    return true;
  },

  /**
   * Returns the lowercase scheme of a URL that starts with one (see {@link hasExplicitScheme}),
   * or null for scheme-less input such as `example.com` or `localhost:3000`.
   */
  getScheme(url: string | undefined): string | null {
    if (!url) return null;
    const stripped = url.replace(this.REGEX_URL_UNSAFE_CHARS, '');
    if (!this.hasExplicitScheme(stripped)) return null;
    const match = /^([a-z][a-z0-9+.-]*):/i.exec(stripped);
    return match ? match[1].toLowerCase() : null;
  },

  normalize(url: string | undefined): string {
    if (!url) return '';
    
    // Replace control and invisible characters but leave spaces for encoding.
    const noControl = url.replace(this.REGEX_CONTROL_CHARS, '');
    
    let parsed = '';
    try {
      if (this.hasExplicitScheme(noControl)) {
        parsed = new URL(noControl).href;
      }
    } catch {}

    if (!parsed && !this.hasExplicitScheme(noControl)) {
      try {
        if (noControl.startsWith('//')) {
          parsed = new URL(`https:${noControl}`).href;
        } else if (!noControl.startsWith('/') && !noControl.startsWith('?')) {
          parsed = new URL(`https://${noControl}`).href;
        }
      } catch {}
    }

    if (parsed) {
      // after URL parsing, valid spaces were converted to %20.
      // Now we can strip all remaining spaces/whitespaces
      return parsed.replace(/\s+/g, '');
    }

    // Fallback: encodeURI, then strip remaining whitespace
    try {
      return encodeURI(noControl).replace(/\s+/g, '');
    } catch {
      return noControl.replace(/\s+/g, '');
    }
  }
};

/**
 * Checks whether the given URL contains dangerous schemes or matches suspicious patterns.
 * Directly calls the SafeUrlPipeline without any translation wrappers.
 *
 * @param url The input URL to evaluate.
 * @returns True if the URL is dangerous and should be blocked, false otherwise.
 */
export const isDangerousUrl = (url: string | undefined): boolean => {
  return SafeUrlPipeline.isDangerous(url);
};

/**
 * Normalizes a URL string to ensure it is valid and properly encoded.
 * Uses native URL API to handle spaces and missing protocols. Inputs without a
 * scheme (including `host:port` forms such as `localhost:3000`) default to `https://`.
 */
export const normalizeUrl = (url: string | undefined): string => {
  return SafeUrlPipeline.normalize(url);
};

/**
 * Checks if a string looks like a raw domain or web address that needs normalization.
 * It must not already contain a protocol scheme, and must contain a dot or start with www.
 */
export const shouldNormalizeUrl = (url: string | undefined): boolean => {
  if (!url) return false;
  const hasProtocol = /^[a-z0-9+-.]+:\/\//i.test(url);
  if (hasProtocol) return false;

  const hasDot = url.includes('.');
  const isWww = url.toLowerCase().startsWith('www.');
  const isLocalhost = /^localhost(?::\d+)?(?:[/?#]|$)/i.test(url);

  return hasDot || isWww || isLocalhost;
};

/**
 * Whether text typed as a link looks like a web address a phone can open: it parses, and its
 * host has a dot, or is localhost or an IP address. Used for a gentle hint, never to block; an
 * empty field and other schemes (mailto:, tel:) pass, since other checks cover them.
 * @param value - What the person typed.
 * @returns False when the host is missing, has spaces, or has no dot.
 */
export const looksLikeWebAddress = (value: string): boolean => {
  const text = value.trim();
  if (!text) return true;
  let parsed: URL;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/?#]*:\d+(?:[/?#]|$)/.test(text) ? text : `https://${text}`);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const host = parsed.hostname;
  if (host === 'localhost' || host.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes('.') && !host.includes('%') && !host.startsWith('.') && !host.endsWith('..');
};
