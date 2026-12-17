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
 * Generates self-hosting web server configs (`dist/deploy/nginx.conf` and `dist/deploy/Caddyfile`)
 * from the post-build `dist/client/_headers`, `public/_redirects`, and `wrangler.jsonc`.
 *
 * Runs right after `scripts/csp_hash_injector.js` in `postbuild` so the emitted configs carry the
 * exact SHA-256 inline-script CSP hashes for the current build. Outputs live under `dist/deploy/`
 * (outside `dist/client/`) so the service worker and emitted-asset audit ignore them.
 */

import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.join(import.meta.dirname, '..');
const DEFAULT_HEADERS_PATH = path.join(REPO_ROOT, 'dist', 'client', '_headers');
const DEFAULT_REDIRECTS_PATH = path.join(REPO_ROOT, 'public', '_redirects');
const DEFAULT_WRANGLER_PATH = path.join(REPO_ROOT, 'wrangler.jsonc');
const DEFAULT_OUTPUT_DIR = path.join(REPO_ROOT, 'dist', 'deploy');

/**
 * Escapes backslashes and double quotes for Nginx and Caddy double-quoted string literals.
 * @param {string} value
 * @returns {string}
 */
function escapeDoubleQuoted(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Strips `//` and `/* ... *\/` comments and trailing commas from a JSONC document without touching
 * string literals.
 * @param {string} input
 * @returns {string}
 */
function stripJsonc(input) {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = i + 1 < input.length ? input[i + 1] : '';

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n' && input[i] !== '\r') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i + 1 < input.length && !(input[i] === '*' && input[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Strip trailing commas before closing `}` or `]` outside strings.
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && (out[k] === ' ' || out[k] === '\t' || out[k] === '\n' || out[k] === '\r')) {
        k += 1;
      }
      if (k < out.length && (out[k] === '}' || out[k] === ']')) {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

/**
 * Parses `wrangler.jsonc` and extracts static asset routing settings.
 * @param {string} content
 * @returns {{ htmlHandling: string, notFoundHandling: string }}
 */
export function parseWranglerConfig(content) {
  const parsed = JSON.parse(stripJsonc(content));
  const assets = parsed && typeof parsed.assets === 'object' && parsed.assets !== null ? parsed.assets : {};
  return {
    htmlHandling: typeof assets.html_handling === 'string' ? assets.html_handling : 'drop-trailing-slash',
    notFoundHandling: typeof assets.not_found_handling === 'string' ? assets.not_found_handling : '404-page',
  };
}

/**
 * Parses a Cloudflare `_headers` file into global (`/*`) headers and path-scoped route rules.
 * Host-scoped rules (such as `https://:subdomain.fpderuiter.workers.dev/*`) are intentionally
 * omitted because they are specific to the maintainer's Cloudflare deployment.
 * @param {string} content
 * @returns {{ globalHeaders: Array<{ name: string, value: string }>, routeRules: Array<{ route: string, headers: Array<{ name: string, value: string }> }> }}
 */
export function parseHeadersFile(content) {
  const globalHeaders = [];
  const routeMap = new Map();
  let currentRoute = null;

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    if (line.startsWith(' ') || line.startsWith('\t')) {
      if (!currentRoute) {
        continue;
      }
      const colonIndex = trimmed.indexOf(':');
      if (colonIndex === -1) {
        continue;
      }
      const name = trimmed.slice(0, colonIndex).trim();
      const value = trimmed.slice(colonIndex + 1).trim();
      if (currentRoute === '/*') {
        globalHeaders.push({ name, value });
      } else if (currentRoute.startsWith('/')) {
        if (!routeMap.has(currentRoute)) {
          routeMap.set(currentRoute, []);
        }
        routeMap.get(currentRoute).push({ name, value });
      }
    } else {
      currentRoute = trimmed;
      if (currentRoute !== '/*' && currentRoute.startsWith('/') && !routeMap.has(currentRoute)) {
        routeMap.set(currentRoute, []);
      }
    }
  }

  const routeRules = [];
  for (const [route, headers] of routeMap.entries()) {
    if (headers.length > 0) {
      routeRules.push({ route, headers });
    }
  }

  return { globalHeaders, routeRules };
}

/**
 * Parses a Cloudflare `_redirects` file into redirect entries.
 * @param {string} content
 * @returns {Array<{ from: string, to: string, status: number }>}
 */
export function parseRedirectsFile(content) {
  const redirects = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) {
      continue;
    }
    const [from, to, rawStatus] = parts;
    const status = rawStatus ? Number(rawStatus) : 301;
    redirects.push({
      from,
      to,
      status: Number.isFinite(status) ? status : 301,
    });
  }
  return redirects;
}

/**
 * Formats Nginx `add_header` directives with `always` so 200, 301, 307, 308, and 404 responses
 * all carry the full header set.
 * @param {Array<{ name: string, value: string }>} headers
 * @param {string} indent
 * @returns {string[]}
 */
function formatNginxHeaders(headers, indent) {
  return headers.map(({ name, value }) => `${indent}add_header ${name} "${escapeDoubleQuoted(value)}" always;`);
}

/**
 * Converts a Cloudflare `_headers` route pattern into an Nginx `location` directive head.
 * @param {string} route
 * @returns {string}
 */
function toNginxLocation(route) {
  if (route.endsWith('*')) {
    const prefix = route.slice(0, -1);
    return `location ^~ ${prefix}`;
  }
  return `location = ${route}`;
}

/**
 * Generates a self-contained Nginx `server` block matching `_headers`, `_redirects`, and `wrangler.jsonc`.
 * @param {{
 *   globalHeaders: Array<{ name: string, value: string }>,
 *   routeRules: Array<{ route: string, headers: Array<{ name: string, value: string }> }>,
 *   redirects: Array<{ from: string, to: string, status: number }>,
 *   htmlHandling: string,
 *   notFoundHandling: string,
 * }} config
 * @returns {string}
 */
export function generateNginxConfig({ globalHeaders, routeRules, redirects, htmlHandling, notFoundHandling }) {
  const lines = [
    '# Generated by scripts/generate_deploy_configs.js during `pnpm build`.',
    '# Do not edit by hand; rerun `pnpm build` after updating QRCraftly so CSP hashes stay current.',
    '#',
    '# Place this server block behind HTTPS (TLS 1.2+) and update `server_name`, `root`, and TLS',
    '# certificate paths for your host. See docs/public/SELF_HOSTING.md for full instructions.',
    '',
    'server {',
    '    listen 443 ssl http2;',
    '    listen [::]:443 ssl http2;',
    '    server_name qr.example.internal;',
    '',
    '    # ssl_certificate     /etc/ssl/certs/qrcraftly.crt;',
    '    # ssl_certificate_key /etc/ssl/private/qrcraftly.key;',
    '',
    '    root /var/www/qrcraftly/dist/client;',
    '    index index.html;',
    '    absolute_redirect off;',
    '    etag on;',
    '',
    '    # Global security headers (applied to all responses, including redirects and errors).',
    ...formatNginxHeaders(globalHeaders, '    '),
    '',
  ];

  if (redirects.length > 0) {
    lines.push('    # Permanent redirects from public/_redirects.');
    for (const { from, to, status } of redirects) {
      lines.push(`    location = ${from} {`);
      lines.push(`        return ${status} ${to};`);
      lines.push('    }');
    }
    lines.push('');
  }

  lines.push(
    '    # Service worker must revalidate on every check so new builds take effect immediately.',
    '    location = /sw.js {',
    ...formatNginxHeaders(globalHeaders, '        '),
    '        add_header Cache-Control "no-cache" always;',
    '        try_files $uri =404;',
    '    }',
    ''
  );

  if (routeRules.length > 0) {
    lines.push(
      '    # Route-specific cache lifetimes from public/_headers.',
      '    # Nginx drops server-level add_header directives inside any location that defines add_header,',
      '    # so global security headers are repeated in each block below.'
    );
    for (const { route, headers } of routeRules) {
      lines.push(`    ${toNginxLocation(route)} {`);
      lines.push(...formatNginxHeaders(globalHeaders, '        '));
      lines.push(...formatNginxHeaders(headers, '        '));
      lines.push('        try_files $uri =404;');
      lines.push('    }');
    }
    lines.push('');
  }

  if (notFoundHandling === '404-page') {
    lines.push(
      '    # Prerendered 404 page with HTTP 404 status (wrangler.jsonc not_found_handling: 404-page).',
      '    error_page 404 /404.html;',
      '    location = /404.html {',
      '        internal;',
      ...formatNginxHeaders(globalHeaders, '        '),
      '        add_header Cache-Control "no-cache" always;',
      '    }',
      ''
    );
  }

  lines.push('    location / {');
  if (htmlHandling === 'drop-trailing-slash') {
    lines.push('        # Drop trailing slashes to match canonical URLs (wrangler.jsonc html_handling: drop-trailing-slash).');
    lines.push('        rewrite ^/([^/\\\\].*?)/+$ /$1 permanent;');
  }
  lines.push(...formatNginxHeaders(globalHeaders, '        '));
  lines.push('        add_header Cache-Control "no-cache" always;');
  lines.push('        try_files $uri $uri.html $uri/index.html =404;');
  lines.push('    }');
  lines.push('}');
  lines.push('');

  return lines.join('\n');
}

/**
 * Generates a Caddy v2 Caddyfile matching `_headers`, `_redirects`, and `wrangler.jsonc`.
 * @param {{
 *   globalHeaders: Array<{ name: string, value: string }>,
 *   routeRules: Array<{ route: string, headers: Array<{ name: string, value: string }> }>,
 *   redirects: Array<{ from: string, to: string, status: number }>,
 *   htmlHandling: string,
 *   notFoundHandling: string,
 * }} config
 * @returns {string}
 */
export function generateCaddyfile({ globalHeaders, routeRules, redirects, htmlHandling, notFoundHandling }) {
  const lines = [
    '# Generated by scripts/generate_deploy_configs.js during `pnpm build`.',
    '# Do not edit by hand; rerun `pnpm build` after updating QRCraftly so CSP hashes stay current.',
    '#',
    '# Replace the site address and `root` path for your host. Caddy provisions HTTPS automatically',
    '# for public domains, or use `tls internal` for private intranets. See docs/public/SELF_HOSTING.md.',
    '',
    '(qrcraftly_security_headers) {',
    '    header {',
    ...globalHeaders.map(({ name, value }) => `        ${name} "${escapeDoubleQuoted(value)}"`),
    '    }',
    '}',
    '',
    'qr.example.internal {',
    '    root * /var/www/qrcraftly/dist/client',
    '    encode zstd gzip',
    '    import qrcraftly_security_headers',
    '',
  ];

  // Group route cache rules by identical Cache-Control header value for clean Caddy matchers.
  const cacheGroups = new Map();
  const extraRules = [];
  for (const { route, headers } of routeRules) {
    if (headers.length === 1 && headers[0].name.toLowerCase() === 'cache-control') {
      const value = headers[0].value;
      if (!cacheGroups.has(value)) {
        cacheGroups.set(value, []);
      }
      cacheGroups.get(value).push(route);
    } else {
      extraRules.push({ route, headers });
    }
  }

  lines.push('    # HTML and /sw.js revalidate on every load so new builds are seen immediately.');
  lines.push('    @revalidate {');
  lines.push('        path /sw.js *.html');
  lines.push('    }');
  lines.push('');

  let groupIndex = 0;
  for (const [cacheValue, routes] of cacheGroups.entries()) {
    groupIndex += 1;
    if (routes.length === 1) {
      lines.push(`    header ${routes[0]} Cache-Control "${escapeDoubleQuoted(cacheValue)}"`);
    } else {
      const matcherName = `@cache_group_${groupIndex}`;
      lines.push(`    ${matcherName} {`);
      lines.push(`        path ${routes.join(' ')}`);
      lines.push('    }');
      lines.push(`    header ${matcherName} Cache-Control "${escapeDoubleQuoted(cacheValue)}"`);
    }
  }

  for (const { route, headers } of extraRules) {
    lines.push(`    header ${route} {`);
    for (const { name, value } of headers) {
      lines.push(`        ${name} "${escapeDoubleQuoted(value)}"`);
    }
    lines.push('    }');
  }

  lines.push('');
  lines.push('    route {');

  if (redirects.length > 0) {
    lines.push('        # Permanent redirects from public/_redirects.');
    for (const { from, to, status } of redirects) {
      lines.push(`        redir ${from} ${to} ${status}`);
    }
    lines.push('');
  }

  if (htmlHandling === 'drop-trailing-slash') {
    lines.push('        # Drop trailing slashes to match canonical URLs (wrangler.jsonc html_handling: drop-trailing-slash).');
    lines.push('        @trailing_slash {');
    lines.push('            path_regexp trailing ^/([^/\\\\].*?)/+$');
    lines.push('        }');
    lines.push('        redir @trailing_slash /{re.trailing.1} 301');
    lines.push('');
  }

  lines.push('        # Serve prerendered clean URLs without directory trailing-slash redirects.');
  lines.push('        @has_file file {path} {path}.html {path}/index.html');
  lines.push('        handle @has_file {');
  lines.push('            rewrite * {http.matchers.file.relative}');
  lines.push('            header @revalidate Cache-Control "no-cache"');
  lines.push('            file_server');
  lines.push('        }');
  lines.push('        handle {');
  lines.push('            error 404');
  lines.push('        }');
  lines.push('    }');

  if (notFoundHandling === '404-page') {
    lines.push('');
    lines.push('    # Prerendered 404 page with HTTP 404 status (wrangler.jsonc not_found_handling: 404-page).');
    lines.push('    handle_errors {');
    lines.push('        @404 expression `{err.status_code} == 404`');
    lines.push('        handle @404 {');
    lines.push('            import qrcraftly_security_headers');
    lines.push('            header Cache-Control "no-cache"');
    lines.push('            rewrite * /404.html');
    lines.push('            file_server');
    lines.push('        }');
    lines.push('    }');
  }

  lines.push('}');
  lines.push('');

  return lines.join('\n');
}

/**
 * Reads post-build headers, redirects, and Wrangler config, then writes `nginx.conf` and `Caddyfile`.
 * @param {{
 *   headersPath?: string,
 *   redirectsPath?: string,
 *   wranglerPath?: string,
 *   outputDir?: string,
 * }} [options]
 * @returns {{ nginxPath: string, caddyPath: string, nginxConfig: string, caddyfile: string }}
 */
export function run(options = {}) {
  const headersPath = options.headersPath ?? (process.env.DEPLOY_CONFIG_HEADERS_PATH ? path.resolve(process.env.DEPLOY_CONFIG_HEADERS_PATH) : DEFAULT_HEADERS_PATH);
  const redirectsPath = options.redirectsPath ?? (process.env.DEPLOY_CONFIG_REDIRECTS_PATH ? path.resolve(process.env.DEPLOY_CONFIG_REDIRECTS_PATH) : DEFAULT_REDIRECTS_PATH);
  const wranglerPath = options.wranglerPath ?? (process.env.DEPLOY_CONFIG_WRANGLER_PATH ? path.resolve(process.env.DEPLOY_CONFIG_WRANGLER_PATH) : DEFAULT_WRANGLER_PATH);
  const outputDir = options.outputDir ?? (process.env.DEPLOY_CONFIG_OUTPUT_DIR ? path.resolve(process.env.DEPLOY_CONFIG_OUTPUT_DIR) : DEFAULT_OUTPUT_DIR);

  if (!fs.existsSync(headersPath)) {
    throw new Error(`Missing post-build headers file at ${headersPath}. Run scripts/csp_hash_injector.js first.`);
  }
  if (!fs.existsSync(redirectsPath)) {
    throw new Error(`Missing redirects file at ${redirectsPath}.`);
  }
  if (!fs.existsSync(wranglerPath)) {
    throw new Error(`Missing Wrangler config at ${wranglerPath}.`);
  }

  const { globalHeaders, routeRules } = parseHeadersFile(fs.readFileSync(headersPath, 'utf8'));
  const redirects = parseRedirectsFile(fs.readFileSync(redirectsPath, 'utf8'));
  const { htmlHandling, notFoundHandling } = parseWranglerConfig(fs.readFileSync(wranglerPath, 'utf8'));

  const hasCsp = globalHeaders.some((header) => header.name.toLowerCase() === 'content-security-policy');
  if (!hasCsp) {
    throw new Error(`No global Content-Security-Policy header found in ${headersPath}. Ensure scripts/csp_hash_injector.js ran first.`);
  }

  const configInput = { globalHeaders, routeRules, redirects, htmlHandling, notFoundHandling };
  const nginxConfig = generateNginxConfig(configInput);
  const caddyfile = generateCaddyfile(configInput);

  fs.mkdirSync(outputDir, { recursive: true });
  const nginxPath = path.join(outputDir, 'nginx.conf');
  const caddyPath = path.join(outputDir, 'Caddyfile');

  fs.writeFileSync(nginxPath, nginxConfig, 'utf8');
  fs.writeFileSync(caddyPath, caddyfile, 'utf8');

  console.log(`[Deploy Configs] Wrote ${path.relative(REPO_ROOT, nginxPath)} and ${path.relative(REPO_ROOT, caddyPath)}`);

  return { nginxPath, caddyPath, nginxConfig, caddyfile };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try {
    run();
  } catch (error) {
    console.error(`[Deploy Configs] BUILD FAILURE: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
