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

import { describe, it, expect } from 'vitest';
// @ts-expect-error - jsdom type declarations might not be installed
import { JSDOM } from 'jsdom';

if (typeof globalThis.DOMParser === 'undefined') {
  const dom = new JSDOM();
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.XMLSerializer = dom.window.XMLSerializer;
  globalThis.Node = dom.window.Node;
}

import { base64ToUtf8, utf8ToBase64 } from '../encoding';
import { SafeUrlPipeline } from '../url';
import {
  isDangerousUrl,
  safeJsonLdStringify,
  cleanPhoneNumber,
  sanitizeInput,
  validateImageUpload,
  sanitizeSvg,
  validateUrlAndInject,
  validateUrlSchemePolicy,
  UNSUPPORTED_SCHEME_PREFIX,
} from '../security';

describe('Security Utils', () => {
  describe('isDangerousUrl', () => {
    it('detects javascript: protocol', () => {
      expect(isDangerousUrl('javascript:alert(1)')).toBe(true);
      expect(isDangerousUrl('JAVASCRIPT:alert(1)')).toBe(true);
    });

    it('detects vbscript: protocol', () => {
      expect(isDangerousUrl('vbscript:alert(1)')).toBe(true);
    });

    it('detects data: protocol', () => {
      expect(isDangerousUrl('data:text/html,base64...')).toBe(true);
    });

    it('detects file: protocol', () => {
      expect(isDangerousUrl('file:///etc/passwd')).toBe(true);
    });

    it('detects blob: protocol', () => {
      expect(isDangerousUrl('blob:https://example.com/uuid')).toBe(true);
    });

    it('detects filesystem: protocol', () => {
      expect(isDangerousUrl('filesystem:http://example.com/temporary/')).toBe(true);
    });

    it('detects legacy scripting protocols', () => {
      expect(isDangerousUrl('jscript:alert(1)')).toBe(true);
      expect(isDangerousUrl('wscript:alert(1)')).toBe(true);
      expect(isDangerousUrl('mocha:alert(1)')).toBe(true);
    });

    it('detects about: protocol', () => {
      expect(isDangerousUrl('about:blank')).toBe(true);
    });

    it('detects protocols with leading whitespace or control characters', () => {
      expect(isDangerousUrl('  javascript:alert(1)')).toBe(true);
      expect(isDangerousUrl('\njavascript:alert(1)')).toBe(true);
      // \x00 null byte
      expect(isDangerousUrl('\x00javascript:alert(1)')).toBe(true);
    });

    it('detects zero-width characters bypass attempts', () => {
      // Zero Width Space \u200B
      expect(isDangerousUrl('java\u200Bscript:alert(1)')).toBe(true);
      // Zero Width Non-Joiner \u200C
      expect(isDangerousUrl('java\u200Cscript:alert(1)')).toBe(true);
      // Zero Width Joiner \u200D
      expect(isDangerousUrl('java\u200Dscript:alert(1)')).toBe(true);
      // Zero Width No-Break Space \uFEFF
      expect(isDangerousUrl('java\uFEFFscript:alert(1)')).toBe(true);
    });

    it('allows safe protocols', () => {
      expect(isDangerousUrl('https://example.com')).toBe(false);
      expect(isDangerousUrl('http://example.com')).toBe(false);
      expect(isDangerousUrl('mailto:user@example.com')).toBe(false);
      expect(isDangerousUrl('bitcoin:123')).toBe(false);
    });

    it('returns false for undefined url', () => {
      expect(isDangerousUrl(undefined)).toBe(false);
    });
  });

  describe('safeJsonLdStringify', () => {
    it('serializes simple object', () => {
      const data = { name: 'Test', value: 123 };
      expect(safeJsonLdStringify(data)).toBe('{"name":"Test","value":123}');
    });

    it('handles undefined and un-stringifyable inputs gracefully', () => {
      expect(safeJsonLdStringify(undefined)).toBe('{}');
      expect(safeJsonLdStringify(() => {})).toBe('{}');
    });

    it('escapes <, >, and & characters', () => {
        const data = {
            malicious: '<script>alert("xss")</script> & more'
        };
        const result = safeJsonLdStringify(data);
        expect(result).toContain('\\u003cscript\\u003ealert(\\"xss\\")\\u003c/script\\u003e');
        expect(result).toContain('\\u0026');
        expect(result).not.toContain('<');
        expect(result).not.toContain('>');
        expect(result).not.toContain('&');
    });
  });

  describe('cleanPhoneNumber', () => {
      it('removes spaces and colons', () => {
          expect(cleanPhoneNumber('123 456:789')).toBe('123456789');
      });

      it('removes URI control characters and non-whitelisted chars', () => {
          expect(cleanPhoneNumber('123?body=hacked')).toBe('123');
          expect(cleanPhoneNumber('123&foo=bar')).toBe('123');
      });

      it('enforces strict whitelist', () => {
         expect(cleanPhoneNumber('1-800-ABC-DEFG')).toBe('1-800--'); // Letters removed
         expect(cleanPhoneNumber('+1 (555) 123-4567')).toBe('+1(555)123-4567');
         expect(cleanPhoneNumber('<script>alert(1)</script>')).toBe('(1)');
         expect(cleanPhoneNumber('123#*')).toBe('123#*');
      });
  });

  describe('sanitizeInput', () => {
      it('strips query parameters', () => {
          expect(sanitizeInput('test@example.com?foo=bar')).toBe('test@example.com');
          expect(sanitizeInput('bitcoin:addr?amount=1')).toBe('bitcoin:addr');
      });

      it('returns original string if no query parameters', () => {
          expect(sanitizeInput('test@example.com')).toBe('test@example.com');
      });

      it('returns empty string if input is empty', () => {
          expect(sanitizeInput('')).toBe('');
      });
  });

  describe('validateUrlAndInject', () => {
      const urlContainmentProfile = /^(?:https?|ftp):\/\/[^\s\x00-\x1F\x7F-\x9F\u200B-\u200D\u2060\uFEFF]+$/i;

      it('rejects non-allowlisted schemes with numeric payloads', () => {
          expect(validateUrlAndInject('custom:1234', urlContainmentProfile)).toEqual([
              `${UNSUPPORTED_SCHEME_PREFIX}custom`,
          ]);
      });

      it('accepts allowlisted schemes with numeric payloads and valid host:port forms', () => {
          for (const value of ['tel:12345', 'sms:99999', 'localhost:3000', 'example.com:8080/path', 'httpbin.org']) {
              expect(validateUrlAndInject(value, urlContainmentProfile)).toEqual([]);
          }
      });

      it('enforces containment profile for uppercase HTTP, HTTPS, and FTP schemes', () => {
          for (const invalid of ['HTTP://invalid url', 'HTTPS://invalid url', 'FTP://invalid url']) {
              expect(validateUrlAndInject(invalid, urlContainmentProfile)).toEqual(['URL_STRUCTURE_VIOLATION']);
          }
          for (const valid of ['HTTP://example.com', 'HTTPS://example.com/path', 'FTP://example.com/file']) {
              expect(validateUrlAndInject(valid, urlContainmentProfile)).toEqual([]);
          }
      });

      it('rejects raw protocol-relative URLs while preserving single-slash and query inputs', () => {
          for (const protocolRelative of ['//host/path', '//', ' \u0000 //host/path']) {
              expect(validateUrlAndInject(protocolRelative, urlContainmentProfile)).toEqual(['URL_STRUCTURE_VIOLATION']);
          }
          expect(validateUrlAndInject('/path', urlContainmentProfile)).toEqual([]);
          expect(validateUrlAndInject('?query', urlContainmentProfile)).toEqual([]);
      });
  });

  describe('validateUrlSchemePolicy', () => {
      it('returns URI_INJECTION_VIOLATION for dangerous schemes including control-character obfuscation', () => {
          expect(validateUrlSchemePolicy('javascript:void(0)', SafeUrlPipeline.LINK_SCHEME_ALLOWLIST)).toBe(
              'URI_INJECTION_VIOLATION'
          );
          expect(validateUrlSchemePolicy('java\nscript:void(0)', SafeUrlPipeline.LINK_SCHEME_ALLOWLIST)).toBe(
              'URI_INJECTION_VIOLATION'
          );
          expect(validateUrlSchemePolicy('data\n:text/plain,test', SafeUrlPipeline.PAYMENT_SCHEME_ALLOWLIST)).toBe(
              'URI_INJECTION_VIOLATION'
          );
      });

      it('returns UNSUPPORTED_SCHEME_VIOLATION:<scheme> for non-allowlisted OS handlers', () => {
          expect(validateUrlSchemePolicy('smb://files.example.invalid/share', SafeUrlPipeline.LINK_SCHEME_ALLOWLIST)).toBe(
              `${UNSUPPORTED_SCHEME_PREFIX}smb`
          );
          expect(validateUrlSchemePolicy('ms-word:ofe|u|https://evil.example/a.docx', SafeUrlPipeline.PAYMENT_SCHEME_ALLOWLIST)).toBe(
              `${UNSUPPORTED_SCHEME_PREFIX}ms-word`
          );
      });

      it('permits empty, scheme-less, and allowlisted values', () => {
          expect(validateUrlSchemePolicy(undefined, SafeUrlPipeline.LINK_SCHEME_ALLOWLIST)).toBeNull();
          expect(validateUrlSchemePolicy('', SafeUrlPipeline.LINK_SCHEME_ALLOWLIST)).toBeNull();
          expect(validateUrlSchemePolicy('example.com', SafeUrlPipeline.LINK_SCHEME_ALLOWLIST)).toBeNull();
          expect(validateUrlSchemePolicy('localhost:3000', SafeUrlPipeline.LINK_SCHEME_ALLOWLIST)).toBeNull();
          expect(validateUrlSchemePolicy('https://example.com', SafeUrlPipeline.LINK_SCHEME_ALLOWLIST)).toBeNull();
          expect(validateUrlSchemePolicy('lightning:lnbc10u1p0test', SafeUrlPipeline.PAYMENT_SCHEME_ALLOWLIST)).toBeNull();
          expect(validateUrlSchemePolicy('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', SafeUrlPipeline.PAYMENT_SCHEME_ALLOWLIST)).toBeNull();
      });
  });
});

  describe('validateImageUpload', () => {
      it('returns null for valid file types and sizes', () => {
          const validPng = new File([''], 'test.png', { type: 'image/png' });
          expect(validateImageUpload(validPng)).toBeNull();

          const validJpeg = new File([''], 'test.jpg', { type: 'image/jpeg' });
          expect(validateImageUpload(validJpeg)).toBeNull();

          const validWebp = new File([''], 'test.webp', { type: 'image/webp' });
          expect(validateImageUpload(validWebp)).toBeNull();

          const validSvg = new File(['<svg></svg>'], 'test.svg', { type: 'image/svg+xml' });
          expect(validateImageUpload(validSvg)).toBeNull();
      });

      it('returns error for unsupported file types', () => {
          const invalidGif = new File([''], 'test.gif', { type: 'image/gif' });
          expect(validateImageUpload(invalidGif)).toBe('Invalid file type. Only JPEG, PNG, WebP, and SVG are allowed.');

          const invalidTxt = new File(['text'], 'test.txt', { type: 'text/plain' });
          expect(validateImageUpload(invalidTxt)).toBe('Invalid file type. Only JPEG, PNG, WebP, and SVG are allowed.');
      });

      it('returns error for files larger than 2MB', () => {
          const largeFile = new File([''], 'large.png', { type: 'image/png' });
          Object.defineProperty(largeFile, 'size', { value: 2 * 1024 * 1024 + 1 });
          expect(validateImageUpload(largeFile)).toBe('File size exceeds the 2MB limit.');
      });

      it('returns null for files exactly 2MB', () => {
          const borderFile = new File([''], 'border.png', { type: 'image/png' });
          Object.defineProperty(borderFile, 'size', { value: 2 * 1024 * 1024 });
          expect(validateImageUpload(borderFile)).toBeNull();
      });

      it('falls back to lowercase extension only when file.type is empty (#2000)', () => {
          expect(validateImageUpload(new File(['<svg></svg>'], 'logo.svg', { type: '' }))).toBeNull();
          expect(validateImageUpload(new File([''], 'photo.JPG', { type: '' }))).toBeNull();
          expect(validateImageUpload(new File([''], 'photo.jpeg', { type: '' }))).toBeNull();
          expect(validateImageUpload(new File([''], 'photo.png', { type: '' }))).toBeNull();
          expect(validateImageUpload(new File([''], 'photo.webp', { type: '' }))).toBeNull();
          expect(validateImageUpload(new File(['hi'], 'doc.txt', { type: '' }))).toBe('Invalid file type. Only JPEG, PNG, WebP, and SVG are allowed.');
          expect(validateImageUpload(new File(['<svg></svg>'], 'logo.svg', { type: 'text/plain' }))).toBe('Invalid file type. Only JPEG, PNG, WebP, and SVG are allowed.');
      });
  });

  describe('sanitizeSvg', () => {
      it('removes script blocks completely', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert("XSS")</script><rect width="100" height="100" /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('<script>');
          expect(cleaned).not.toContain('alert');
          expect(cleaned).toContain('rect');
      });

      it('removes inline script events', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" onload="alert(1)" onclick="something()" /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('onload');
          expect(cleaned).not.toContain('onclick');
          expect(cleaned).toContain('rect');
      });

      it('neutralises external url() in presentation attributes (#1591)', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(https://evil.example/x.svg#p)"/></svg>`;
          expect(sanitizeSvg(raw)).not.toContain('evil.example');
      });

      it.each(['fill', 'stroke', 'filter', 'mask', 'clip-path', 'marker-start', 'marker-end'])('checks url() in %s by its value (#1591)', (name) => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" ${name}="URL( 'https://evil.example/a.svg#x' )"/></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('evil.example');
          expect(cleaned).toContain('<path');
      });

      it('keeps local and safe data references in presentation attributes (#1591)', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="grad"/></defs><rect fill="url(#grad)" stroke="url(&quot;#grad&quot;)" mask="url(data:image/png;base64,iVBORw0KGgo=)"/></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).toContain('fill="url(#grad)"');
          expect(cleaned).toContain('#grad');
          expect(cleaned).toContain('data:image/png;base64,iVBORw0KGgo=');
      });

      it('drops a presentation attribute whose url() cannot be read (#1591)', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url('https://evil.example/x" width="10"/></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('evil.example');
          expect(cleaned).toContain('width="10"');
      });

      it('fast-paths valid SVG path d data while stripping unsafe CSS or url() injected into d', () => {
          const validD = 'M 0 0 L 10.5,-2.25e1 H 50 V 60 C 1 2, 3 4, 5 6 Q 7 8 9 10 A 1 1 0 0 1 12 12 Z';
          const safeRaw = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${validD}" fill="#000000"/></svg>`;
          expect(sanitizeSvg(safeRaw)).toContain(`d="${validD}"`);

          const urlInjected = `<svg xmlns="http://www.w3.org/2000/svg"><path d="url(https://evil.example/a.svg#x)" fill="#000000"/></svg>`;
          const cleanedUrl = sanitizeSvg(urlInjected);
          expect(cleanedUrl).not.toContain('evil.example');

          const cssInjected = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M 0 0; expression(alert(1))" fill="#000000"/></svg>`;
          const cleanedCss = sanitizeSvg(cssInjected);
          expect(cleanedCss).not.toContain('expression');
          expect(cleanedCss).not.toContain('alert');

          const escapedUrl = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 \\75rl(https://evil.example/x)" fill="#000000"/></svg>`;
          const cleanedEscaped = sanitizeSvg(escapedUrl);
          expect(cleanedEscaped).not.toContain('evil.example');
      });

      it('removes external resource requests from href and xlink:href', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image href="https://example.com/malicious.png" xlink:href="http://attacker.com/evil.png" /><image href="data:image/png;base64,iVBORw0KGgo=" xlink:href="#local-ref" /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('https://example.com/malicious.png');
          expect(cleaned).not.toContain('http://attacker.com/evil.png');
          expect(cleaned).toContain('data:image/png;base64,iVBORw0KGgo=');
          expect(cleaned).toContain('#local-ref');
      });

      it('keeps a base64 raster logo whose encoding happens to spell OnLoad (#1257)', () => {
          // The PNG signature plus one byte is 9 bytes, so the base64 that follows lines up exactly.
          const base64 = btoa('\x89PNG\r\n\x1a\n\0' + atob('OnLoadAA'));
          expect(base64).toContain('OnLoadAA');
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,${base64}" /></svg>`;
          expect(sanitizeSvg(raw)).toContain(`data:image/png;base64,${base64}`);
      });

      it('drops a raster data URI whose bytes are not that image type', () => {
          const base64 = btoa('<svg onload="alert(1)"></svg>');
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,${base64}" /></svg>`;
          expect(sanitizeSvg(raw)).not.toContain(base64);
      });

      it('sanitizes inline styles and style elements for external resource requests', () => {
          // One style containing @import should be entirely discarded
          // One style NOT containing @import should have its url(...) cleaned but local ref preserved
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><style>@import "https://attacker.com/style.css"; rect { fill: url(http://malicious.com/image.png); filter: url(#safe-filter); }</style><style>rect { fill: url(http://malicious.com/image.png); filter: url(#safe-filter); }</style><rect style="background: url('https://evil.com'); filter: url(#another-safe);" /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('https://attacker.com/style.css');
          expect(cleaned).not.toContain('http://malicious.com/image.png');
          expect(cleaned).not.toContain('https://evil.com');
          expect(cleaned).toContain('url(#safe-filter)');
          expect(cleaned).toContain('url(#another-safe)');
      });

      it('preserves presentation attributes, clip paths, linear gradients, and viewBox', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="red" stroke="blue"><defs><linearGradient id="g1"><stop offset="0%" stop-color="red" /></linearGradient><clipPath id="c1"><circle cx="50" cy="50" r="40" /></clipPath></defs></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).toContain('viewBox="0 0 100 100"');
          expect(cleaned).toContain('fill="red"');
          expect(cleaned).toContain('stroke="blue"');
          expect(cleaned).toContain('linearGradient');
          expect(cleaned).toContain('clipPath');
      });

      it('removes elements not in strict safe-element allowlist', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><g><foreignObject width="100" height="100"><iframe src="javascript:alert(1)"></iframe></foreignObject><embed src="evil.swf" /><object data="evil.svg" /><rect width="50" height="50" /></g></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('foreignObject');
          expect(cleaned).not.toContain('iframe');
          expect(cleaned).not.toContain('embed');
          expect(cleaned).not.toContain('object');
          expect(cleaned).toContain('rect');
      });

      it('discards style blocks containing @import entirely', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><style>@IMPORT "evil.css";</style><rect /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('<style>');
          expect(cleaned).toContain('rect');
      });

      it('discards style attributes containing @import entirely', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><rect style="color: red; @import \'evil.css\';" /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('style=');
          expect(cleaned).toContain('rect');
      });

      it('rejects data URIs with non-image MIME types', () => {
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==" /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('href=');
      });

      it('rejects data URIs containing active payload or scripts', () => {
          const maliciousPayload = `<svg><script>alert(1)</script></svg>`;
          const encoded = btoa(maliciousPayload);
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,${encoded}" /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('href=');
      });

      it('preserves valid, safe nested image data URIs', () => {
          const safePng = `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=`;
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><image href="${safePng}" /></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).toContain(safePng);
      });

      it('neutralizes external url() containing nested opposite quotes in style blocks, style attributes, and presentation attributes', () => {
          const cases = [
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>rect { fill: url("https://example.invalid/a'b"); }</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>rect { fill: url('https://example.invalid/a"b'); }</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" style="fill: url(&quot;https://example.invalid/c'd&quot;)"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" style="fill: url('https://example.invalid/c&quot;d')"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="url(&quot;https://example.invalid/e'f&quot;)"/></svg>`,
          ];
          for (const svg of cases) {
              const cleaned = sanitizeSvg(svg);
              expect(cleaned).not.toContain('example.invalid');
              expect(cleaned).toContain('url(#)');
          }
      });

      it('blocks CSS backslash-escaped @import, url(), image-set(), expression(), and javascript:', () => {
          const cases = [
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>@\\69mport "https://example.invalid/m.css";</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>rect { fill: u\\72l(https://example.invalid/e.png); }</style><rect width="10" height="10" style="background: u\\72 l(https://example.invalid/f.png)" fill="u\\72l(https://example.invalid/g.png)"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>rect { background-image: image-\\73et("https://example.invalid/h.png" 1x); }</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>rect { width: expr\\65ssion(alert(1)); }</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" style="background: java\\73cript:alert(1)"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="u\\rl(https://example.invalid/nonhex.png)"/></svg>`,
          ];
          for (const svg of cases) {
              const cleaned = sanitizeSvg(svg);
              expect(cleaned).not.toContain('example.invalid');
              expect(cleaned).not.toContain('alert(1)');
          }
      });

      it('neutralizes or rejects comment-split CSS tokens', () => {
          const cases = [
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>rect { fill: url/*x*/(https://example.invalid/a.png); }</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" style="fill: url/*x*/('https://example.invalid/b.png')"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>@/*x*/import "https://example.invalid/c.css";</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>rect { background-image: image-/*x*/set("https://example.invalid/d.png" 1x); }</style><rect width="10" height="10"/></svg>`,
          ];
          for (const svg of cases) {
              const cleaned = sanitizeSvg(svg);
              expect(cleaned).not.toContain('example.invalid');
          }
      });

      it('fails closed on unclosed comments, escaped quotes, \\0 escapes, non-ASCII escapes, and unreadable url() in style blocks and style attributes', () => {
          const styleBlockCases = [
              `<svg xmlns="http://www.w3.org/2000/svg"><style>/* unclosed comment url(https://example.invalid/a.png)</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: url("https://example.invalid/a\\"b"); }</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: u\\0rl(https://example.invalid/c.png); }</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg"><style>rect { content: "\\00e9"; fill: url(https://example.invalid/d.png); }</style><rect width="10" height="10"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: url('https://example.invalid/unclosed); }</style><rect width="10" height="10"/></svg>`,
          ];
          for (const svg of styleBlockCases) {
              const cleaned = sanitizeSvg(svg);
              expect(cleaned).not.toContain('example.invalid');
              expect(cleaned).not.toContain('<style');
              expect(cleaned).toContain('<rect');
          }

          const styleAttrCases = [
              `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="/* unclosed url(https://example.invalid/a.png)"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill: url('https://example.invalid/a\\'b')"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill: u\\0rl(https://example.invalid/b.png)"/></svg>`,
              `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill: url('https://example.invalid/unclosed)"/></svg>`,
          ];
          for (const svg of styleAttrCases) {
              const cleaned = sanitizeSvg(svg);
              expect(cleaned).not.toContain('example.invalid');
              expect(cleaned).not.toContain('style=');
              expect(cleaned).toContain('<rect');
          }
      });

      it('preserves local url(#grad) and safe data:image/* case-insensitively while rejecting unsafe uppercase DATA: URIs', () => {
          const safePng = `DATA:IMAGE/PNG;BASE64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=`;
          const unsafeData = `DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==`;
          const raw = `<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="grad"/></defs><style>rect { fill: url(#grad); background-image: url("${safePng}"); mask: url("${unsafeData}"); }</style><rect style="fill: url('#grad'); background-image: url(${safePng});"/></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).toContain('url(#grad)');
          expect(cleaned).toContain("url('#grad')");
          expect(cleaned).toContain(safePng);
          expect(cleaned).not.toContain('text/html');
      });

      it('recursively sanitizes nested data:image/svg+xml URIs across all active content and external link bypass vectors', () => {
          const nestedPayloads = [
              {
                  name: 'foreignObject',
                  svg: '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10"><iframe xmlns="http://www.w3.org/1999/xhtml" src="javascript:alert(1)"></iframe></foreignObject><rect width="10" height="10"/></svg>',
                  forbidden: ['foreignObject', 'iframe', 'alert(1)'],
              },
              {
                  name: 'onclick and onbegin',
                  svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" onclick="alert(1)" onbegin="alert(2)"/></svg>',
                  forbidden: ['onclick', 'onbegin', 'alert('],
              },
              {
                  name: 'SMIL animate',
                  svg: '<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" to="javascript:alert(1)"/><rect width="10" height="10"/></svg>',
                  forbidden: ['animate', 'javascript:', 'alert(1)'],
              },
              {
                  name: 'external href',
                  svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image href="https://evil.example/a.png" xlink:href="https://evil.example/b.png"/><rect width="10" height="10"/></svg>',
                  forbidden: ['evil.example'],
              },
              {
                  name: 'CSS @import',
                  svg: '<svg xmlns="http://www.w3.org/2000/svg"><style>@import "https://evil.example/c.css";</style><rect width="10" height="10"/></svg>',
                  forbidden: ['@import', 'evil.example'],
              },
              {
                  name: 'XML-entity scheme',
                  svg: '<svg xmlns="http://www.w3.org/2000/svg"><image href="&#x6A;avascript:alert(1)"/><rect width="10" height="10"/></svg>',
                  forbidden: ['javascript:', 'alert(1)'],
              },
          ];

          for (const { svg: nestedSvg, forbidden } of nestedPayloads) {
              const variants = [
                  `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,${utf8ToBase64(nestedSvg)}"/></svg>`,
                  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="data:image/svg+xml,${encodeURIComponent(nestedSvg)}"/></svg>`,
                  `<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: url("data:image/svg+xml;base64,${utf8ToBase64(nestedSvg)}"); }</style><rect width="10" height="10"/></svg>`,
              ];

              for (const raw of variants) {
                  const cleaned = sanitizeSvg(raw);
                  const match = cleaned.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
                  expect(match).not.toBeNull();
                  const decoded = base64ToUtf8(match![1]);
                  expect(decoded).toContain('<rect');
                  for (const token of forbidden) {
                      expect(decoded.toLowerCase()).not.toContain(token.toLowerCase());
                  }
              }
          }
      });

      it('enforces the maximum nesting depth of 2 for nested data:image/svg+xml URIs', () => {
          const level3 = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>';
          const level2 = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="2" height="2"/><image href="data:image/svg+xml;base64,${utf8ToBase64(level3)}"/></svg>`;
          const level1 = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/><image href="data:image/svg+xml;base64,${utf8ToBase64(level2)}"/></svg>`;
          const outer = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,${utf8ToBase64(level1)}"/></svg>`;

          const cleanedOuter = sanitizeSvg(outer);
          const m1 = cleanedOuter.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
          expect(m1).not.toBeNull();
          const decoded1 = base64ToUtf8(m1![1]);
          expect(decoded1).toContain('width="1"');

          const m2 = decoded1.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
          expect(m2).not.toBeNull();
          const decoded2 = base64ToUtf8(m2![1]);
          expect(decoded2).toContain('width="2"');
          expect(decoded2).not.toContain('data:image/svg+xml');
          expect(decoded2).not.toContain('href=');

          // Allowing maxDepth: 3 preserves level 3 while still enforcing sanitization
          const cleanedWithDepth3 = sanitizeSvg(outer, { maxDepth: 3 });
          const d1 = base64ToUtf8(cleanedWithDepth3.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/)![1]);
          const d2 = base64ToUtf8(d1.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/)![1]);
          const m3 = d2.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
          expect(m3).not.toBeNull();
          expect(base64ToUtf8(m3![1])).toContain('<circle');
      });

      it('round-trips safe nested UTF-8 SVG data URIs as canonical base64', () => {
          const utf8Nested = '<svg xmlns="http://www.w3.org/2000/svg"><text>Café 日本語 🚀</text></svg>';
          const fromBase64 = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,${utf8ToBase64(utf8Nested)}"/></svg>`);
          const fromPlain = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml,${encodeURIComponent(utf8Nested)}"/></svg>`);

          for (const cleaned of [fromBase64, fromPlain]) {
              const match = cleaned.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
              expect(match).not.toBeNull();
              expect(base64ToUtf8(match![1])).toContain('Café 日本語 🚀');
          }
      });

      it('fails closed on malformed base64 and non-base64 raster data URIs across href, xlink:href, style, and presentation attributes', () => {
          const badUris = [
              'data:image/png;base64,!!!not-base64!!!',
              'data:image/jpeg;base64,%%%bad%%%',
              'data:image/jpg;base64,@@@bad@@@',
              'data:image/gif;base64,!!!bad!!!',
              'data:image/webp;base64,!!!bad!!!',
              'data:image/png,plain-not-base64',
              'data:image/svg+xml,%E0%A4%A',
              `data:image/svg+xml;base64,${btoa(String.fromCharCode(0xff, 0xfe))}`,
          ];

          for (const badUri of badUris) {
              const raw = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><style>rect { fill: url("${badUri}"); }</style><image href="${badUri}" xlink:href="${badUri}"/><rect style="background-image: url('${badUri}')" fill="url('${badUri}')"/></svg>`;
              const cleaned = sanitizeSvg(raw);
              expect(cleaned).not.toContain(badUri);
              expect(cleaned).not.toContain('href=');
              expect(cleaned).toContain('url(#)');
          }
      });

      it('strips top-level <?xml-stylesheet?> processing instructions, <!DOCTYPE> declarations, and embedded processing instructions', () => {
          const raw = `<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?><!DOCTYPE svg [<!ENTITY test "val">]><svg xmlns="http://www.w3.org/2000/svg"><?xml-stylesheet type="text/css" href="https://evil.example/y.css"?><rect width="10" height="10"/></svg>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).not.toContain('xml-stylesheet');
          expect(cleaned).not.toContain('DOCTYPE');
          expect(cleaned).not.toContain('evil.example');
          expect(cleaned).not.toContain('<?');
          expect(cleaned).toContain('<rect');
      });

      it('returns the clean fallback <svg> without surviving prologs for non-SVG documents with leading XML prologs', () => {
          const raw = `<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?><!DOCTYPE html><html><body><script>alert(1)</script></body></html>`;
          const cleaned = sanitizeSvg(raw);
          expect(cleaned).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>');
          expect(cleaned).not.toContain('xml-stylesheet');
          expect(cleaned).not.toContain('DOCTYPE');
          expect(cleaned).not.toContain('evil.example');
      });
  });

