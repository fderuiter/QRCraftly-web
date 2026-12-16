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

import { base64ToUtf8, utf8ToBase64 } from './encoding';
import { SafeUrlPipeline } from './url';

const jsonLdCache = new Map<string, string>();

/**
 * Safely serializes data for use in a JSON-LD script tag.
 * Escapes <, >, and & to prevent XSS via </script> injection.
 *
 * @param data The JSON-LD schema object to serialize.
 * @returns A safe, escaped JSON string representation of the data, or '{}' if undefined/invalid.
 */
export const safeJsonLdStringify = (data: unknown): string => {
  const str = JSON.stringify(data);
  if (!str) return '{}';

  const cached = jsonLdCache.get(str);
  if (cached !== undefined) {
    return cached;
  }

  const escaped = str.replace(/</g, '\\u003c')
                    .replace(/>/g, '\\u003e')
                    .replace(/&/g, '\\u0026');

  jsonLdCache.set(str, escaped);
  return escaped;
};

/**
 * Shared regular expressions for security and formatting
 */
export const REGEX_STRICT_CONTROL_CHARS = /[\x00-\x1F\x7F-\x9F]+/g;
export const REGEX_PRESERVE_FORMAT_CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g;
export const REGEX_BIDI_CONTROL_CHARS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const REGEX_PHONE_STRIP = /[^0-9+*#\-().]/g;
const REGEX_PHONE_STRIP_PRESERVE = /[^0-9+*#\-().;,]/g;
const REGEX_CSV_FORMULA_START = /^[=+\-@\t\r]/;
const REGEX_CSV_NEEDS_QUOTING = /[",\r\n]/;

/**
 * Strips control and bidirectional override characters, collapses whitespace into single spaces,
 * trims, and truncates to `limit` characters for single-line display labels (wallet cards and passes).
 *
 * @param text The raw text to clean.
 * @param limit Maximum number of characters to retain.
 * @returns The cleaned single-line display string.
 */
export const sanitizeDisplayText = (text: string | undefined, limit: number): string => {
  return (text ?? '')
    .replace(REGEX_STRICT_CONTROL_CHARS, ' ')
    .replace(REGEX_BIDI_CONTROL_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
};

/**
 * Escapes a single cell value for RFC 4180 CSV text.
 * Neutralises leading formula characters (=, +, -, @, \t, \r) with a single quote to prevent
 * formula injection in spreadsheets, then wraps fields in double quotes if they contain
 * quotes, commas, or line breaks. Internal quotes are doubled.
 *
 * @param field Raw value to escape.
 * @returns Escaped CSV field.
 */
export const escapeCsvCell = (field: string | number | undefined | null): string => {
  const str = String(field ?? '');
  const safe = REGEX_CSV_FORMULA_START.test(str) ? `'${str}` : str;
  return REGEX_CSV_NEEDS_QUOTING.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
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
 * Sanitizes a plain input string by stripping control characters and cutting off query parameters.
 * Direct single-function implementation.
 *
 * @param str The raw user input string.
 * @returns The sanitized input string.
 */
export const sanitizeInput = (str: string): string => {
  const noControl = str.replace(REGEX_STRICT_CONTROL_CHARS, '');
  return noControl.split('?')[0];
};

/**
 * Removes all characters that are not digits or valid phone symbols (+, *, #, -, ., (, )).
 * This prevents injection of arbitrary characters into tel: or sms: URIs.
 *
 * @param number The phone number string to clean.
 * @param preserveSemicolonComma Whether to preserve semicolons and commas (for isolated configurations).
 * @returns The cleaned phone number string.
 */
export const cleanPhoneNumber = (number: string, preserveSemicolonComma: boolean = false): string => {
  if (preserveSemicolonComma) {
    return number.replace(REGEX_PHONE_STRIP_PRESERVE, '');
  }
  return number.replace(REGEX_PHONE_STRIP, '');
};

/** Size and type limits for an uploaded image (logos and mosaic sources). */
export const IMAGE_UPLOAD_LIMITS = {
  MAX_FILE_UPLOAD_MB: 2,
  SUPPORTED_IMAGE_FORMATS: ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'],
};

/**
 * Validates an uploaded image file for size and type.
 * Enforces a size limit and allows specific formats based on system limits.
 * @param file The file to validate.
 * @returns A string with an error message if invalid, or null if valid.
 */
export const validateImageUpload = (file: File): string | null => {
  const MAX_SIZE = IMAGE_UPLOAD_LIMITS.MAX_FILE_UPLOAD_MB * 1024 * 1024;
  if (file.size > MAX_SIZE) {
    return `File size exceeds the ${IMAGE_UPLOAD_LIMITS.MAX_FILE_UPLOAD_MB}MB limit.`;
  }

  const allowedTypes = IMAGE_UPLOAD_LIMITS.SUPPORTED_IMAGE_FORMATS;
  if (!allowedTypes.includes(file.type)) {
    return 'Invalid file type. Only JPEG, PNG, WebP, and SVG are allowed.';
  }

  return null;
};

/** Prefix of the violation code for a link scheme that is not on the allowlist; the scheme follows it. */
export const UNSUPPORTED_SCHEME_PREFIX = 'UNSUPPORTED_SCHEME_VIOLATION:';

/** Schemes whose full URL structure is validated against `urlContainmentProfile`. */
const CONTAINED_URL_SCHEMES = new Set(['http', 'https', 'ftp']);

/**
 * Validates a URL or URI string against dangerous protocols and a caller-supplied scheme allowlist.
 *
 * @param raw - The raw URL or URI string to check.
 * @param allowedSchemes - Lowercase URI schemes permitted when an explicit scheme is present.
 * @returns `'URI_INJECTION_VIOLATION'` for dangerous protocols,
 *   `${UNSUPPORTED_SCHEME_PREFIX}<scheme>` for non-allowlisted explicit schemes, or `null` when valid.
 */
export const validateUrlSchemePolicy = (
  raw: string | undefined,
  allowedSchemes: ReadonlySet<string>
): string | null => {
  if (!raw) return null;
  if (isDangerousUrl(raw)) {
    return 'URI_INJECTION_VIOLATION';
  }
  const scheme = SafeUrlPipeline.getScheme(raw);
  if (scheme && !allowedSchemes.has(scheme)) {
    return `${UNSUPPORTED_SCHEME_PREFIX}${scheme}`;
  }
  return null;
};

/**
 * Common URL validation logic for both meeting and URL generators.
 *
 * @param raw The raw URL string.
 * @param urlContainmentProfile The regex to test.
 * @returns An array of security or structure violations.
 */
export const validateUrlAndInject = (raw: string, urlContainmentProfile: RegExp): string[] => {
  const violations: string[] = [];
  const schemeViolation = validateUrlSchemePolicy(raw, SafeUrlPipeline.LINK_SCHEME_ALLOWLIST);
  if (schemeViolation) {
    violations.push(schemeViolation);
    return violations;
  }
  const scheme = SafeUrlPipeline.getScheme(raw);
  const trimmedNoControl = raw.replace(SafeUrlPipeline.REGEX_CONTROL_CHARS, '').trim();
  if (
    trimmedNoControl.startsWith('//') ||
    (scheme !== null && CONTAINED_URL_SCHEMES.has(scheme) && !urlContainmentProfile.test(raw))
  ) {
    violations.push('URL_STRUCTURE_VIOLATION');
  }
  return violations;
};

/**
 * Strict Safe-Element Allowlist
 */
const SAFE_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'style', 'rect', 'circle', 'ellipse',
  'line', 'polyline', 'polygon', 'path', 'lineargradient',
  'radialgradient', 'stop', 'pattern', 'image', 'text', 'tspan',
  'clippath', 'mask', 'use', 'symbol', 'marker', 'title',
  'desc', 'metadata'
]);

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const FALLBACK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>';
/** Default maximum nesting depth for recursive `data:image/svg+xml` URI sanitization. */
export const MAX_SVG_DATA_URI_DEPTH = 2;

const RASTER_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
]);

/**
 * Whether a decoded binary string starts with a PNG, JPEG, GIF or WebP file signature.
 * @param bytes - The decoded payload, one character per byte.
 */
const hasRasterSignature = (bytes: string): boolean =>
  bytes.startsWith('\x89PNG\r\n\x1a\n') ||
  bytes.startsWith('\xff\xd8\xff') ||
  bytes.startsWith('GIF87a') ||
  bytes.startsWith('GIF89a') ||
  (bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP');

/**
 * Whether CSS can load something without `url()`: `@import` and `image-set()` take a bare string,
 * and `expression()` and `javascript:` are legacy script hooks. Such styles are dropped whole.
 * @param css - A style block or attribute.
 */
const hasUnsafeCss = (css: string): boolean => /@import|image-set\s*\(|expression\s*\(|javascript:/i.test(css);

/**
 * Validates and normalizes a `data:` URI to ensure it uses a safe image MIME type and carries no
 * active content or external references.
 * - Raster MIME types (`image/png`, `image/jpeg`, `image/jpg`, `image/gif`, `image/webp`) must be
 *   base64-encoded and start with a valid file signature; decode errors fail closed (`null`).
 * - `image/svg+xml` payloads are recursively sanitized up to {@link MAX_SVG_DATA_URI_DEPTH},
 *   verified to parse as an `<svg>` root without `parsererror`, and re-encoded as canonical
 *   `data:image/svg+xml;base64,...` URIs.
 *
 * @param uri - The raw data URI string.
 * @param depth - Current SVG nesting depth (`0` for the top-level document).
 * @param maxDepth - Maximum allowed nesting depth for `image/svg+xml` data URIs.
 * @returns A safe normalized data URI, or `null` if the URI must be rejected.
 */
const sanitizeDataUri = (uri: string, depth: number, maxDepth: number): string | null => {
  const trimmed = uri.trim();
  if (!trimmed.toLowerCase().startsWith('data:')) {
    return null;
  }

  const commaIndex = trimmed.indexOf(',');
  if (commaIndex === -1) {
    return null;
  }

  const header = trimmed.slice(0, commaIndex);
  const payload = trimmed.slice(commaIndex + 1);

  const headerParts = header.slice(5).split(';');
  const mimeType = headerParts[0].trim().toLowerCase() || 'text/plain';
  const isBase64 = headerParts.some((part) => part.trim().toLowerCase() === 'base64');

  if (RASTER_MIME_TYPES.has(mimeType)) {
    if (!isBase64) {
      return null;
    }

    let decodedBytes: string;
    try {
      decodedBytes = atob(payload.replace(/\s/g, ''));
    } catch {
      try {
        const uriDecoded = decodeURIComponent(payload.trim());
        decodedBytes = atob(uriDecoded.replace(/\s/g, ''));
      } catch {
        return null;
      }
    }

    // A base64 raster image is checked by its file signature, not by text patterns: random base64
    // can spell "onload" by chance, which used to drop well-formed logos from SVG exports (#1257).
    return hasRasterSignature(decodedBytes) ? trimmed : null;
  }

  if (mimeType === 'image/svg+xml') {
    if (depth >= maxDepth) {
      return null;
    }

    let decodedSvg: string;
    if (isBase64) {
      try {
        decodedSvg = base64ToUtf8(payload.replace(/\s/g, ''));
      } catch {
        try {
          const uriDecoded = decodeURIComponent(payload.trim());
          decodedSvg = base64ToUtf8(uriDecoded.replace(/\s/g, ''));
        } catch {
          return null;
        }
      }
    } else {
      try {
        decodedSvg = decodeURIComponent(payload);
      } catch {
        return null;
      }
    }

    const sanitizedNested = sanitizeSvgInternal(decodedSvg, depth + 1, maxDepth);
    if (sanitizedNested === null) {
      return null;
    }

    const verifiedDoc = parseInertMarkup(sanitizedNested, 'image/svg+xml');
    const verifiedRoot = verifiedDoc.documentElement;
    if (
      !verifiedRoot ||
      verifiedRoot.localName.toLowerCase() !== 'svg' ||
      verifiedRoot.namespaceURI !== SVG_NAMESPACE ||
      verifiedDoc.getElementsByTagName('parsererror').length > 0 ||
      verifiedDoc.getElementsByTagNameNS('*', 'parsererror').length > 0
    ) {
      return null;
    }

    return `data:image/svg+xml;base64,${utf8ToBase64(sanitizedNested)}`;
  }

  return null;
};

/**
 * Whether a single-character string is an ASCII hexadecimal digit.
 * @param ch - The character to test.
 * @returns True when `ch` is `0-9`, `a-f`, or `A-F`.
 */
const isHexDigit = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
};

/**
 * Strips CSS comments (`/* ... *\/`) and decodes CSS Syntax Level 3 backslash escapes
 * before running security checks. Fails closed by returning `null` on unclosed comments,
 * trailing/newline escapes, zero or non-ASCII/control code points, or escaped quotes/backslashes.
 * @param css - Raw CSS text from a `<style>` block, `style` attribute, or presentation attribute.
 * @returns Normalized CSS text, or `null` if the input contains malformed or unsafe escape constructs.
 */
const normalizeCssForSecurity = (css: string): string | null => {
  if (!css.includes('\\') && !css.includes('/*')) {
    return css;
  }

  let out = '';
  let i = 0;

  while (i < css.length) {
    const ch = css[i];

    if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      if (close === -1) {
        return null;
      }
      i = close + 2;
      continue;
    }

    if (ch === '\\') {
      if (i + 1 >= css.length) {
        return null;
      }

      const next = css[i + 1];
      if (next === '\n' || next === '\r' || next === '\f') {
        return null;
      }

      let codePoint: number;
      let nextIndex: number;

      if (isHexDigit(next)) {
        let hexEnd = i + 1;
        while (hexEnd < css.length && hexEnd - (i + 1) < 6 && isHexDigit(css[hexEnd])) {
          hexEnd++;
        }
        codePoint = parseInt(css.slice(i + 1, hexEnd), 16);
        nextIndex = hexEnd;
        if (css[nextIndex] === '\r' && css[nextIndex + 1] === '\n') {
          nextIndex += 2;
        } else if (
          css[nextIndex] === ' ' ||
          css[nextIndex] === '\t' ||
          css[nextIndex] === '\n' ||
          css[nextIndex] === '\r' ||
          css[nextIndex] === '\f'
        ) {
          nextIndex += 1;
        }
      } else {
        codePoint = next.charCodeAt(0);
        nextIndex = i + 2;
      }

      if (codePoint === 0 || codePoint < 0x20 || codePoint >= 0x7f) {
        return null;
      }

      const decoded = String.fromCharCode(codePoint);
      if (decoded === '"' || decoded === "'" || decoded === '\\') {
        return null;
      }

      out += decoded;
      i = nextIndex;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
};

/** The start of a CSS `url(` reference, in any case and with any spacing. */
const CSS_URL_START = /url\s*\(/i;

/** A complete, quote-aware `url()` reference, as {@link neutraliseCssUrls} reads it. */
const CSS_URL = /url\s*\(\s*(?:"([^"]*)"\s*|'([^']*)'\s*|([^'"()\s]+)\s*)?\)/gi;

/**
 * Whether text still has a `url(` once every complete reference is taken out.
 * @param css - Text {@link neutraliseCssUrls} already cleaned.
 * @returns True when a reference is malformed.
 */
const hasUnreadableCssUrl = (css: string): boolean => CSS_URL_START.test(css.replace(CSS_URL, ''));

/**
 * Keeps CSS `url()` references to a local fragment (`url(#grad)`) or a safe sanitized data URI,
 * and turns every other one into `url(#)`, so the markup never asks another host for a resource.
 * @param css - A normalized style attribute, style block, or presentation attribute's value.
 * @param depth - Current SVG nesting depth.
 * @param maxDepth - Maximum allowed nesting depth for `image/svg+xml` data URIs.
 * @returns The same text with external and unsafe references neutralised.
 */
const neutraliseCssUrls = (css: string, depth: number, maxDepth: number): string =>
  css.replace(
    CSS_URL,
    (
      match,
      doubleQuoted: string | undefined,
      singleQuoted: string | undefined,
      unquoted: string | undefined,
    ) => {
      const urlContent = doubleQuoted ?? singleQuoted ?? unquoted ?? '';
      const trimmedUrl = urlContent.trim();
      if (trimmedUrl.toLowerCase().startsWith('data:')) {
        const safeUri = sanitizeDataUri(trimmedUrl, depth, maxDepth);
        if (safeUri === null) return 'url(#)';
        if (doubleQuoted !== undefined) return `url("${safeUri}")`;
        if (singleQuoted !== undefined) return `url('${safeUri}')`;
        return `url(${safeUri})`;
      }
      if (trimmedUrl.startsWith('#') || trimmedUrl === '') return match;
      return 'url(#)';
    },
  );

/**
 * Normalizes and sanitizes a CSS block or inline style attribute.
 * Fails closed (`null`) if the CSS has malformed comments or escapes, unsafe directives,
 * or any unreadable `url()` reference.
 * @param css - Raw CSS text.
 * @param depth - Current SVG nesting depth.
 * @param maxDepth - Maximum allowed nesting depth for `image/svg+xml` data URIs.
 * @returns Sanitized CSS text, or `null` when the style must be dropped.
 */
const sanitizeCssValue = (css: string, depth: number, maxDepth: number): string | null => {
  const normalized = normalizeCssForSecurity(css);
  if (normalized === null || hasUnsafeCss(normalized)) {
    return null;
  }
  const cleanCss = neutraliseCssUrls(normalized, depth, maxDepth);
  if (hasUnreadableCssUrl(cleanCss)) {
    return null;
  }
  return cleanCss;
};

/**
 * Updates an attribute value while preserving its XML namespace if present.
 * @param element - The owner element.
 * @param attr - The existing attribute node.
 * @param value - The sanitized attribute value to write back.
 */
const setElementAttr = (element: Element, attr: Attr, value: string): void => {
  if (attr.namespaceURI) {
    element.setAttributeNS(attr.namespaceURI, attr.name, value);
  } else {
    element.setAttribute(attr.name, value);
  }
};

/**
 * Removes an attribute while respecting its XML namespace if present.
 * @param element - The owner element.
 * @param attr - The attribute node to remove.
 */
const removeElementAttr = (element: Element, attr: Attr): void => {
  if (attr.namespaceURI) {
    element.removeAttributeNS(attr.namespaceURI, attr.localName);
  } else {
    element.removeAttribute(attr.name);
  }
};

/**
 * Fast-path check for SVG path `d` attributes containing only valid SVG path
 * command letters, numeric characters, commas, and ASCII whitespace.
 * Cannot contain CSS escapes, comments, colons, parentheses, or `url(...)`.
 */
const isValidSvgPathData = (value: string): boolean => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      (code >= 48 && code <= 57) || // 0-9
      code === 32 || // ' '
      code === 44 || // ','
      code === 45 || // '-'
      code === 46 || // '.'
      code === 43 || // '+'
      code === 9 || // '\t'
      code === 10 || // '\n'
      code === 13 || // '\r'
      code === 12 // '\f'
    ) {
      continue;
    }
    const lower = code | 32;
    if (
      lower === 109 || // m
      lower === 108 || // l
      lower === 99 || // c
      lower === 122 || // z
      lower === 113 || // q
      lower === 104 || // h
      lower === 118 || // v
      lower === 115 || // s
      lower === 116 || // t
      lower === 97 || // a
      lower === 101 // e
    ) {
      continue;
    }
    return false;
  }
  return true;
};

/**
 * Internal depth-tracked SVG sanitizer. Returns `null` when the input does not parse into a
 * valid `<svg>` root element without `parsererror`.
 * @param svgText - The raw SVG markup to sanitize.
 * @param depth - Current nesting depth (`0` for top-level SVG).
 * @param maxDepth - Maximum allowed nesting depth for `image/svg+xml` data URIs.
 * @returns Serialized `<svg>` root markup, or `null` when invalid.
 */
const sanitizeSvgInternal = (svgText: string, depth: number, maxDepth: number): string | null => {
  const doc = parseInertMarkup(svgText, 'image/svg+xml');
  const root = doc.documentElement;
  if (
    !root ||
    root.localName.toLowerCase() !== 'svg' ||
    root.tagName.toLowerCase() !== 'svg' ||
    doc.getElementsByTagName('parsererror').length > 0 ||
    doc.getElementsByTagNameNS('*', 'parsererror').length > 0
  ) {
    return null;
  }

  const isElementNode = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE;

  // Traverse the document and sanitize
  const cleanNode = (node: Node) => {
    if (node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) {
      node.parentNode?.removeChild(node);
      return;
    }

    if (isElementNode(node)) {
      const element = node;
      const tagName = element.tagName.toLowerCase();

      // 1. Enforce strict safe-element allowlist
      if (!SAFE_ELEMENTS.has(tagName)) {
        if (element.parentNode) {
          element.parentNode.removeChild(element);
        } else {
          element.remove?.();
        }
        return; // Node is discarded completely
      }

      // 2. Zero-tolerance style block sanitization (fail closed on unsafe or unreadable CSS)
      if (tagName === 'style') {
        const cleanStyle = sanitizeCssValue(element.textContent || '', depth, maxDepth);
        if (cleanStyle === null) {
          if (element.parentNode) {
            element.parentNode.removeChild(element);
          } else {
            element.remove?.();
          }
          return; // Node is discarded completely
        }
        element.textContent = cleanStyle;
      }

      const attrs = Array.from(element.attributes);
      for (const attr of attrs) {
        const attrName = attr.name.toLowerCase();

        // 3. Remove script events (attributes starting with "on")
        if (attrName.startsWith('on')) {
          removeElementAttr(element, attr);
        }
        // 4. Zero-tolerance style attribute sanitization (fail closed on unsafe or unreadable CSS)
        else if (attrName === 'style') {
          const cleanStyle = sanitizeCssValue(attr.value, depth, maxDepth);
          if (cleanStyle === null) {
            removeElementAttr(element, attr);
          } else {
            setElementAttr(element, attr, cleanStyle);
          }
        }
        // 5. Remove/neutralize external resource requests in href / xlink:href. The local
        // name catches the XLink attribute under any prefix (`<image foo:href>`).
        else if (attrName === 'href' || attr.localName.toLowerCase() === 'href') {
          const val = attr.value.trim();
          const isLocalOrEmpty = val.startsWith('#') || val === '';
          if (isLocalOrEmpty) {
            continue;
          }
          if (val.toLowerCase().startsWith('data:')) {
            const safeUri = sanitizeDataUri(val, depth, maxDepth);
            if (safeUri !== null) {
              setElementAttr(element, attr, safeUri);
              continue;
            }
          }
          removeElementAttr(element, attr);
        }
        // 5b. Fast-path valid SVG path `d` geometry attributes to avoid running CSS security
        // regexes over multi-megabyte paths while still sanitizing any injected CSS or url().
        else if (attrName === 'd' && isValidSvgPathData(attr.value)) {
          continue;
        }
        // 6. Any other attribute that takes url() (fill, stroke, filter, mask, clip-path,
        // marker-*...) gets the same rule as style, checked by value rather than by name (#1591).
        else {
          const normalized = normalizeCssForSecurity(attr.value);
          if (normalized === null || hasUnsafeCss(normalized)) {
            removeElementAttr(element, attr);
          } else if (CSS_URL_START.test(normalized)) {
            const cleanValue = neutraliseCssUrls(normalized, depth, maxDepth);
            // A url( the rule cannot read (an unclosed one, say) is dropped with its attribute.
            if (hasUnreadableCssUrl(cleanValue)) {
              removeElementAttr(element, attr);
            } else {
              setElementAttr(element, attr, cleanValue);
            }
          }
        }
      }
    }

    // Recursively sanitize child nodes
    const children = Array.from(node.childNodes);
    for (const child of children) {
      cleanNode(child);
    }
  };

  cleanNode(root);

  const serializer = new XMLSerializer();
  return serializer.serializeToString(root);
};

/**
 * Sanitizes an SVG string to prevent DOM-XSS and structural XML injection.
 * Removes all script elements, script events, XML processing instructions, and external resource
 * requests (href, and url() in style and in every other attribute), recursively sanitizing nested
 * `data:image/svg+xml` URIs and serializing only the `<svg>` root element.
 * Standard presentation attributes, clip paths, linear gradients, and responsive viewBox configurations are allowed.
 *
 * @param svgText The raw, potentially unsafe SVG string.
 * @param options Optional sanitizer settings (`maxDepth` overrides {@link MAX_SVG_DATA_URI_DEPTH}).
 * @returns The sanitized, safe SVG string.
 */
export const sanitizeSvg = (svgText: string, options?: { maxDepth?: number }): string => {
  if (!svgText) return '';

  const rawMaxDepth = options?.maxDepth ?? MAX_SVG_DATA_URI_DEPTH;
  const maxDepth = Number.isFinite(rawMaxDepth) ? Math.max(0, Math.floor(rawMaxDepth)) : MAX_SVG_DATA_URI_DEPTH;

  try {
    return sanitizeSvgInternal(svgText, 0, maxDepth) ?? FALLBACK_SVG;
  } catch (error) {
    console.error('SVG sanitization failed:', error);
    return FALLBACK_SVG;
  }
};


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
  createPolicy(name: string, rules: { createScriptURL(input: string): string; createHTML(input: string): string }): QrcraftlyPolicy;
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
 * also means it ignores the CSP directive. The policy object never leaves this module, so its
 * HTML rule is reachable only through {@link parseInertMarkup}.
 * @returns The policy, or null.
 */
function getPolicy(): QrcraftlyPolicy | null {
  if (policy === undefined) {
    policy =
      globalThis.trustedTypes?.createPolicy(TRUSTED_TYPES_POLICY, {
        createScriptURL: assertSameOriginScriptUrl,
        // Only parseInertMarkup reaches this rule: a DOMParser document runs no script and loads nothing.
        createHTML: (input) => input,
      }) ?? null;
  }
  return policy;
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

/**
 * Parses markup into an inert document, the one `DOMParser` path in the app. Under Trusted Types
 * `parseFromString` is an HTML sink. The document runs no script and loads nothing, and every
 * caller reads it or sanitizes it before anything reaches the page.
 * @param text - The markup.
 * @param type - The parser's MIME type.
 * @returns The parsed document.
 */
export function parseInertMarkup(text: string, type: DOMParserSupportedType): Document {
  const trusted = getPolicy();
  return new DOMParser().parseFromString(trusted ? trusted.createHTML(text) : text, type);
}

