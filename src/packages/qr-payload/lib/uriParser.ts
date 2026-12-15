/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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

import { splitCompoundField } from './rfcHelper';

/**
 * Matches a `geo:` URI the Location form can show in full: two coordinates and nothing else.
 * Altitude, `;u=`, `;crs=` and `?q=` searches have no field, so such codes stay Text (#1282).
 */
export const PLAIN_GEO_URI = /^geo:([-+]?\d{1,3}(?:\.\d+)?),([-+]?\d{1,3}(?:\.\d+)?)$/i;

/** Parsed coordinates and optional place label from a generated HTTPS Google Maps coordinate URL. */
export interface ParsedMapsCoordinateUrl {
  latitude: string;
  longitude: string;
  label?: string;
}

const MAPS_COORDINATE_QUERY = /^([-+]?\d{1,3}(?:\.\d+)?),([-+]?\d{1,3}(?:\.\d+)?)(?:\((.+)\))?$/;

/**
 * Conservatively parses a generated `https://maps.google.com/?q=LAT,LNG` or
 * `https://maps.google.com/?q=LAT,LNG(Label)` coordinate link.
 * Rejects HTTP links, extra query parameters, fragments, credentials, non-root paths,
 * and arbitrary text queries so ordinary Google Maps links stay Website QR codes.
 * @param raw - The raw URL string to inspect.
 * @returns Parsed coordinates (and optional label) or `null`.
 */
export const parseMapsCoordinateUrl = (raw: string): ParsedMapsCoordinateUrl | null => {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^https:\/\/maps\.google\.com\/\?q=/i.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname.toLowerCase() !== 'maps.google.com' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== '/' ||
    parsed.hash !== ''
  ) {
    return null;
  }

  const keys = Array.from(parsed.searchParams.keys());
  if (keys.length !== 1 || keys[0] !== 'q') return null;

  const q = parsed.searchParams.get('q');
  if (!q) return null;

  const match = MAPS_COORDINATE_QUERY.exec(q);
  if (!match) return null;

  const [, latitude, longitude, rawLabel] = match;
  if (rawLabel !== undefined) {
    const trimmedLabel = rawLabel.trim();
    if (!trimmedLabel || trimmedLabel !== rawLabel) return null;
    return { latitude, longitude, label: trimmedLabel };
  }

  return { latitude, longitude };
};

export interface ParsedProtocol {
  scheme: string; // The protocol scheme without colon, e.g., 'mailto', 'sms', 'matmsg', 'http'
  path: string; // The target (email, phone, domain, etc.)
  params: Map<string, string>; // Query parameters or matmsg parts
}

/**
 * Extracts a normalized host (stripping leading `www.`, `m.`, or `mobile.`) and non-empty path
 * segments from an `https` URL without fragments.
 */
export const parseHttpsProfilePath = (
  parsed: ParsedProtocol
): { host: string; segments: string[] } | null => {
  if (parsed.scheme !== 'https' || parsed.path.includes('#')) return null;

  const [rawHost, ...rest] = parsed.path.split('/');
  const host = rawHost.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
  const segments = rest.length > 0 && rest[rest.length - 1] === '' ? rest.slice(0, -1) : rest;
  if (segments.includes('')) return null;

  return { host, segments };
};

/**
 * Splits a string by unescaped semicolons, properly handling backslash escaping.
 * Delegates to splitCompoundField to eliminate duplicate delimiter splitting logic.
 * @param str - The raw semicolon-delimited string.
 * @returns An array of string segments.
 */
export const splitByUnescapedSemicolons = (str: string): string[] => {
  return splitCompoundField(str, ';');
};

/**
 * Percent-encodes characters that would otherwise terminate the path of a
 * `tel:` or `sms:` URI. RFC 3966 requires `#` to be sent as `%23`, because a
 * raw `#` starts a URI fragment and dialers cut the number off there.
 * @param dialString - A phone number that has already been through `cleanPhoneNumber`.
 * @returns The dial string, safe to place in a URI path.
 */
export const encodeDialString = (dialString: string): string => {
  return dialString.replace(/%/g, '%25').replace(/#/g, '%23');
};

/**
 * Decodes percent-escapes in a URI component without throwing on malformed input.
 * @param value - The percent-encoded component.
 * @returns The decoded string, or the input unchanged when it is not valid percent-encoding.
 */
export const safeDecodeURIComponent = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * Schemes whose query uses RFC 3986 percent-encoding (RFC 6068 mailto, RFC 5724 sms), where `+`
 * is a literal plus and header names are case-insensitive. Web URLs keep form decoding.
 */
const URI_QUERY_SCHEMES = new Set(['mailto', 'sms', 'smsto']);

/**
 * Parses a mailto or sms query into a map keyed by lower-case header name. A `+` stays a plus
 * (`C++` is not `C  `), and the first value of a repeated header wins.
 * @param query - The text after `?`.
 * @returns The decoded headers.
 */
export const parseUriQuery = (query: string): Map<string, string> => {
  const params = new Map<string, string>();
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const header = safeDecodeURIComponent(eq === -1 ? pair : pair.substring(0, eq)).toLowerCase();
    const value = eq === -1 ? '' : safeDecodeURIComponent(pair.substring(eq + 1));
    if (header && !params.has(header)) params.set(header, value);
  }
  return params;
};

/**
 * Unescapes a MATMSG value parameter string.
 * @param str - The escaped value string.
 * @returns The unescaped value string.
 */
export const unescapeMatmsgValue = (str: string): string => {
  let result = '';
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\') {
      if (i + 1 < str.length) {
        const nextChar = str[i + 1];
        if (nextChar === ';' || nextChar === '\\') {
          result += nextChar;
          i++;
        } else {
          result += '\\';
        }
      } else {
        result += '\\';
      }
    } else {
      result += str[i];
    }
  }
  return result;
};

export const MATMSG_KNOWN_KEYS: ReadonlySet<string> = new Set(['TO', 'SUB', 'BODY']);

/**
 * Strips the `MATMSG:` prefix, splits by unescaped semicolons, and drops trailing empty segments.
 */
export const splitMatmsgSegments = (trimmed: string): string[] => {
  const content = trimmed.substring(7);
  const segments = splitByUnescapedSemicolons(content);
  while (segments.length > 0 && segments[segments.length - 1].trim() === '') {
    segments.pop();
  }
  return segments;
};

/**
 * Safely parses a URI string into its scheme, path, and parameters.
 * Designed to prevent application crashes from malformed input.
 * Does not convert non-web protocols into HTTP URLs.
 */
export const parseProtocol = (raw: string): ParsedProtocol | null => {
  try {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // Special case for MATMSG which uses semicolons and a different format
    if (trimmed.toUpperCase().startsWith('MATMSG:')) {
      const segments = splitMatmsgSegments(trimmed);
      const params = new Map<string, string>();
      let path = '';

      let activeKey: string | null = null;
      let activeValue = '';

      const flushActive = () => {
        if (activeKey !== null) {
          const unescapedValue = unescapeMatmsgValue(activeValue);
          if (activeKey === 'TO') {
            path = unescapedValue;
          } else {
            params.set(activeKey, unescapedValue);
          }
        }
      };

      for (const segment of segments) {
        const colonIndex = segment.indexOf(':');
        let parsedKeyVal: { key: string; value: string } | null = null;
        if (colonIndex > 0) {
          const potentialKey = segment.substring(0, colonIndex).toUpperCase();
          if (MATMSG_KNOWN_KEYS.has(potentialKey)) {
            parsedKeyVal = { key: potentialKey, value: segment.substring(colonIndex + 1) };
          }
        }

        if (parsedKeyVal !== null) {
          flushActive();
          activeKey = parsedKeyVal.key;
          activeValue = parsedKeyVal.value;
        } else {
          if (activeKey !== null && activeKey !== 'TO') {
            activeValue += ';' + segment;
          }
        }
      }
      flushActive();

      return { scheme: 'matmsg', path, params };
    }

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) {
      return null;
    }

    const scheme = trimmed.substring(0, colonIdx).toLowerCase();
    const content = trimmed.substring(colonIdx + 1);

    // For sms with older smsto format: smsto:number:message
    if (scheme === 'smsto') {
      const colonIndex = content.indexOf(':');
      if (colonIndex !== -1) {
        const path = content.substring(0, colonIndex);
        const message = content.substring(colonIndex + 1);
        const params = new Map<string, string>();
        params.set('body', message);
        return { scheme, path, params };
      }
    }

    let path = content;
    let query = '';

    const qIdx = content.indexOf('?');
    if (qIdx !== -1) {
      path = content.substring(0, qIdx);
      query = content.substring(qIdx + 1);
    }

    // Clean up path for standard urls (remove //)
    if ((scheme === 'http' || scheme === 'https') && path.startsWith('//')) {
      path = path.substring(2);
    }

    const params = new Map<string, string>();
    if (query && URI_QUERY_SCHEMES.has(scheme)) {
      parseUriQuery(query).forEach((value, key) => params.set(key, value));
    } else if (query) {
      try {
        const urlParams = new URLSearchParams(query);
        urlParams.forEach((value, key) => {
          params.set(key, value);
        });
      } catch (_e) {
        // Ignore params if URLSearchParams crashes on malformed query
      }
    }

    return {
      scheme,
      path,
      params,
    };
  } catch (_e) {
    // Proactive validation failure: catch all errors to prevent crashes
    return null;
  }
};
