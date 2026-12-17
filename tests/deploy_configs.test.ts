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

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BASE_CSP_PATTERN, generateHeadersContent, updateCsp } from '../scripts/csp_hash_injector.js';
import {
  generateCaddyfile,
  generateNginxConfig,
  parseHeadersFile,
  parseRedirectsFile,
  parseWranglerConfig,
  run,
} from '../scripts/generate_deploy_configs.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_HEADERS_PATH = path.join(REPO_ROOT, 'public', '_headers');
const PUBLIC_REDIRECTS_PATH = path.join(REPO_ROOT, 'public', '_redirects');
const WRANGLER_PATH = path.join(REPO_ROOT, 'wrangler.jsonc');

const SAMPLE_HASHES = [
  "'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='",
  "'sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='",
];

function buildSamplePostBuildHeaders(): { headersContent: string; expectedCsp: string } {
  const rawPublicHeaders = fs.readFileSync(PUBLIC_HEADERS_PATH, 'utf8');
  const hashedBaseCsp = updateCsp(BASE_CSP_PATTERN, SAMPLE_HASHES);
  const headersContent = generateHeadersContent(rawPublicHeaders, hashedBaseCsp);
  const expectedCsp = `${hashedBaseCsp} frame-ancestors 'none';`;
  return { headersContent, expectedCsp };
}

/**
 * Extracts individual `location ... { ... }` blocks from a generated Nginx config so we can verify
 * that every location setting `add_header` also repeats every global security header.
 */
function extractNginxLocationBlocks(config: string): Array<{ header: string; body: string }> {
  const blocks: Array<{ header: string; body: string }> = [];
  const lines = config.split(/\r?\n/);
  let currentHeader: string | null = null;
  let currentBody: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (currentHeader === null) {
      if (trimmed.startsWith('location ') && trimmed.endsWith('{')) {
        currentHeader = trimmed;
        currentBody = [];
      }
    } else if (trimmed === '}') {
      blocks.push({ header: currentHeader, body: currentBody.join('\n') });
      currentHeader = null;
      currentBody = [];
    } else {
      currentBody.push(trimmed);
    }
  }
  return blocks;
}

describe('deploy config parsers', () => {
  it('parses public/_headers with injected CSP and omits host-scoped workers.dev rules', () => {
    const { headersContent, expectedCsp } = buildSamplePostBuildHeaders();
    const { globalHeaders, routeRules } = parseHeadersFile(headersContent);

    const globalMap = new Map(globalHeaders.map((h) => [h.name.toLowerCase(), h.value]));
    expect(globalMap.get('content-security-policy')).toBe(expectedCsp);
    expect(globalMap.get('x-frame-options')).toBe('DENY');
    expect(globalMap.get('x-content-type-options')).toBe('nosniff');
    expect(globalMap.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(globalMap.get('permissions-policy')).toBe('camera=(self), microphone=(), geolocation=(self), payment=()');
    expect(globalMap.get('strict-transport-security')).toBe('max-age=63072000; includeSubDomains');
    expect(globalMap.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(globalMap.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(globalMap.has('x-robots-tag')).toBe(false);

    const routes = routeRules.map((rule) => rule.route);
    expect(routes).toContain('/version.json');
    expect(routes).toContain('/assets/*');
    expect(routes).toContain('/manifest.json');
    expect(routes.some((route) => route.includes('workers.dev'))).toBe(false);
  });

  it('parses all 301 redirects from public/_redirects', () => {
    const redirects = parseRedirectsFile(fs.readFileSync(PUBLIC_REDIRECTS_PATH, 'utf8'));
    expect(redirects).toEqual([
      { from: '/destroy-the-qr', to: '/arcade?mode=blaster', status: 301 },
      { from: '/destroy-the-qr/', to: '/arcade?mode=blaster', status: 301 },
      { from: '/game', to: '/arcade?mode=simulator', status: 301 },
      { from: '/game/', to: '/arcade?mode=simulator', status: 301 },
      { from: '/dynamic-dashboard', to: '/', status: 301 },
      { from: '/dynamic-dashboard/', to: '/', status: 301 },
      { from: '/privacy', to: '/security', status: 301 },
      { from: '/privacy/', to: '/security', status: 301 },
    ]);
  });

  it('parses wrangler.jsonc static asset routing settings', () => {
    const parsed = parseWranglerConfig(fs.readFileSync(WRANGLER_PATH, 'utf8'));
    expect(parsed).toEqual({
      htmlHandling: 'drop-trailing-slash',
      notFoundHandling: '404-page',
    });
  });
});

describe('generated Nginx and Caddy configs parity', () => {
  const { headersContent, expectedCsp } = buildSamplePostBuildHeaders();
  const { globalHeaders, routeRules } = parseHeadersFile(headersContent);
  const redirects = parseRedirectsFile(fs.readFileSync(PUBLIC_REDIRECTS_PATH, 'utf8'));
  const { htmlHandling, notFoundHandling } = parseWranglerConfig(fs.readFileSync(WRANGLER_PATH, 'utf8'));

  const nginxConfig = generateNginxConfig({ globalHeaders, routeRules, redirects, htmlHandling, notFoundHandling });
  const caddyfile = generateCaddyfile({ globalHeaders, routeRules, redirects, htmlHandling, notFoundHandling });

  it('reproduces every global security header and hashed CSP with frame-ancestors none in both configs', () => {
    for (const { name, value } of globalHeaders) {
      expect(nginxConfig).toContain(`add_header ${name} "${value}" always;`);
      expect(caddyfile).toContain(`${name} "${value}"`);
    }
    expect(nginxConfig).toContain(`add_header Content-Security-Policy "${expectedCsp}" always;`);
    expect(caddyfile).toContain(`Content-Security-Policy "${expectedCsp}"`);
  });

  it('omits the maintainer-specific workers.dev X-Robots-Tag noindex rule from both configs', () => {
    expect(nginxConfig).not.toContain('fpderuiter.workers.dev');
    expect(nginxConfig).not.toContain('X-Robots-Tag');
    expect(caddyfile).not.toContain('fpderuiter.workers.dev');
    expect(caddyfile).not.toContain('X-Robots-Tag');
  });

  it('repeats all global security headers inside every Nginx location that sets add_header', () => {
    const locations = extractNginxLocationBlocks(nginxConfig);
    expect(locations.length).toBeGreaterThan(10);
    for (const loc of locations) {
      if (loc.body.includes('add_header ')) {
        for (const { name, value } of globalHeaders) {
          expect(loc.body, `Nginx ${loc.header} missing ${name}`).toContain(`add_header ${name} "${value}" always;`);
        }
      }
    }
  });

  it('reproduces all cache lifetimes from public/_headers plus revalidation for /sw.js and HTML', () => {
    const dailyRoutes = [
      '/media/*',
      '/og/*',
      '/examples/*',
      '/og-image.png',
      '/icon-*',
      '/favicon.png',
      '/favicon.svg',
      '/favicon-32x32.png',
      '/apple-touch-icon.png',
      '/screenshots/*',
      '/manifest.json',
    ];

    // Nginx cache rules
    expect(nginxConfig).toContain('location = /version.json {');
    expect(nginxConfig).toContain('add_header Cache-Control "no-store" always;');
    expect(nginxConfig).toContain('location ^~ /assets/ {');
    expect(nginxConfig).toContain('add_header Cache-Control "public, max-age=31536000, immutable" always;');
    expect(nginxConfig).toContain('location = /sw.js {');
    expect(nginxConfig).toContain('add_header Cache-Control "no-cache" always;');
    for (const route of dailyRoutes) {
      const expectedLocation = route.endsWith('*') ? `location ^~ ${route.slice(0, -1)} {` : `location = ${route} {`;
      expect(nginxConfig, `Nginx missing location for ${route}`).toContain(expectedLocation);
    }
    expect(nginxConfig).toContain('add_header Cache-Control "public, max-age=86400" always;');

    // Caddy cache rules
    expect(caddyfile).toContain('header /version.json Cache-Control "no-store"');
    expect(caddyfile).toContain('header /assets/* Cache-Control "public, max-age=31536000, immutable"');
    expect(caddyfile).toContain('path /sw.js *.html');
    expect(caddyfile).toContain('header @revalidate Cache-Control "no-cache"');
    expect(caddyfile).toContain('Cache-Control "public, max-age=86400"');
    for (const route of dailyRoutes) {
      expect(caddyfile, `Caddyfile missing daily cache route ${route}`).toContain(route);
    }
  });

  it('reproduces all 301 redirects, trailing-slash dropping, and 404.html handling in both configs', () => {
    for (const { from, to, status } of redirects) {
      expect(nginxConfig).toContain(`location = ${from} {\n        return ${status} ${to};\n    }`);
      expect(caddyfile).toContain(`redir ${from} ${to} ${status}`);
    }

    // Trailing-slash dropping & clean URLs
    expect(nginxConfig).toContain('absolute_redirect off;');
    expect(nginxConfig).toContain('rewrite ^/([^/\\\\].*?)/+$ /$1 permanent;');
    expect(nginxConfig).toContain('try_files $uri $uri.html $uri/index.html =404;');
    expect(caddyfile).toContain('path_regexp trailing ^/([^/\\\\].*?)/+$');
    expect(caddyfile).toContain('redir @trailing_slash /{re.trailing.1} 301');
    expect(caddyfile).toContain('@has_file file {path} {path}.html {path}/index.html');

    // Prerendered 404 page with HTTP 404 status and security headers
    expect(nginxConfig).toContain('error_page 404 /404.html;');
    expect(nginxConfig).toContain('location = /404.html {');
    expect(caddyfile).toContain('handle_errors {');
    expect(caddyfile).toContain('import qrcraftly_security_headers');
    expect(caddyfile).toContain('rewrite * /404.html');
  });

  it('hardens emitted trailing-slash regexes against protocol-relative redirects while preserving valid paths', () => {
    const nginxPattern = /rewrite (\S+) \/\$1 permanent;/.exec(nginxConfig)?.[1];
    const caddyPattern = /path_regexp trailing (\S+)/.exec(caddyfile)?.[1];

    expect(nginxPattern).toBe('^/([^/\\\\].*?)/+$');
    expect(caddyPattern).toBe('^/([^/\\\\].*?)/+$');

    const emittedPatterns = [
      { server: 'nginx', pattern: nginxPattern ?? '' },
      { server: 'caddy', pattern: caddyPattern ?? '' },
    ];

    const validCases: Array<{ input: string; expectedTarget: string }> = [
      { input: '/about/', expectedTarget: '/about' },
      { input: '/a/b/', expectedTarget: '/a/b' },
      { input: '/about//', expectedTarget: '/about' },
    ];

    const nonMatchingPaths = ['/', '//', '//evil.example/', '///evil.example/', '/\\evil.example/'];

    for (const { server, pattern } of emittedPatterns) {
      const regex = new RegExp(pattern);

      for (const { input, expectedTarget } of validCases) {
        const match = regex.exec(input);
        expect(match, `${server} regex should match ${input}`).not.toBeNull();
        const target = `/${match?.[1] ?? ''}`;
        expect(target, `${server} redirect target for ${input}`).toBe(expectedTarget);
        expect(target.startsWith('//'), `${server} target must not be protocol-relative`).toBe(false);
        expect(target.startsWith('/\\'), `${server} target must not start with backslash`).toBe(false);
      }

      for (const input of nonMatchingPaths) {
        expect(regex.exec(input), `${server} regex must not match ${input}`).toBeNull();
      }
    }
  });
});

describe('run() end-to-end output generation', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('writes nginx.conf and Caddyfile to an isolated output directory', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-deploy-'));
    tempDirs.push(tempDir);

    const { headersContent, expectedCsp } = buildSamplePostBuildHeaders();
    const headersPath = path.join(tempDir, '_headers');
    const outputDir = path.join(tempDir, 'deploy');
    fs.writeFileSync(headersPath, headersContent, 'utf8');

    const result = run({
      headersPath,
      redirectsPath: PUBLIC_REDIRECTS_PATH,
      wranglerPath: WRANGLER_PATH,
      outputDir,
    });

    expect(fs.existsSync(result.nginxPath)).toBe(true);
    expect(fs.existsSync(result.caddyPath)).toBe(true);
    expect(fs.readFileSync(result.nginxPath, 'utf8')).toContain(expectedCsp);
    expect(fs.readFileSync(result.caddyPath, 'utf8')).toContain(expectedCsp);
  });

  it('throws if post-build _headers lacks Content-Security-Policy', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-deploy-no-csp-'));
    tempDirs.push(tempDir);

    const outputDir = path.join(tempDir, 'deploy');
    expect(() =>
      run({
        headersPath: PUBLIC_HEADERS_PATH,
        redirectsPath: PUBLIC_REDIRECTS_PATH,
        wranglerPath: WRANGLER_PATH,
        outputDir,
      })
    ).toThrow(/No global Content-Security-Policy header found/);
  });
});
