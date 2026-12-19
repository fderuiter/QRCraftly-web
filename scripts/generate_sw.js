import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';

// SW_DIST_DIR points the script at another build, which the tests use for fixtures.
const DIST_DIR = process.env.SW_DIST_DIR ? path.resolve(process.env.SW_DIST_DIR) : path.join(import.meta.dirname, '../dist/client');
const OUTPUT_FILE = path.join(DIST_DIR, 'sw.js');

function compareLex(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function getFilesRecursively(dir) {
  let results = [];
  const list = fs.readdirSync(dir).sort(compareLex);
  list.forEach(file => {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat && stat.isDirectory()) {
      results = results.concat(getFilesRecursively(fullPath));
    } else {
      results.push(fullPath);
    }
  });
  return results;
}

function computeHash(filePath) {
  const fileBuffer = fs.readFileSync(filePath);
  const hashSum = crypto.createHash('sha256');
  hashSum.update(fileBuffer);
  return hashSum.digest('hex').substring(0, 8);
}

// WebAssembly modules (ADR 0033) outside the shell, such as the file-transfer modem, are only
// needed by visitors who use the tool that loads them, so the worker caches them on first use.
// The ones the homepage generator needs (the encoder, the scannability reader) are in the shell.
const RUNTIME_CACHED_EXTENSION = '.wasm';

/**
 * Whether a dist/client file outside the shell is cached by the worker on first use.
 * @param {string} relativePath POSIX path relative to dist/client.
 * @returns {boolean} True for the lazily loaded WebAssembly modules.
 */
function isRuntimeCached(relativePath) {
  return relativePath.endsWith(RUNTIME_CACHED_EXTENSION);
}

// What a first visit precaches (#1058): the core homepage shell (HTML, navigation data,
// manifest, primary favicon, stylesheet, and static JS chunks). Generator Web Workers and
// WebAssembly modules are split into a separate warm tier cached on idle from generator routes,
// so content pages (/support, /about, /guides/*) never download them during install, while the
// homepage still draws a code offline after one visit (#1262). Oversized and maskable icons are
// cached on demand when requested.
const SHELL_PAGE = 'index.html';
const SHELL_EXTRAS = [
  'index.pageContext.json',
  'manifest.json',
  'favicon.svg',
];
const PRECACHE_CONCURRENCY = 5;

/**
 * Reads the hashed assets a built file references: `/assets/...` URLs in HTML, and the static
 * (not dynamic) relative imports of a JavaScript module.
 * @param {string} relativePath POSIX path relative to dist/client.
 * @param {string} source File contents.
 * @returns {string[]} POSIX paths relative to dist/client.
 */
function readAssetReferences(relativePath, source) {
  const found = [];
  if (relativePath.endsWith('.html')) {
    for (const match of source.matchAll(/(?:href|src)="\/(assets\/[^"?#]+\.(?:js|css))"/g)) found.push(match[1]);
  } else if (relativePath.endsWith('.js')) {
    const dir = path.posix.dirname(relativePath);
    for (const match of source.matchAll(/(?:from|import)\s*["'](\.{1,2}\/[^"']+\.js)["']/g)) {
      found.push(path.posix.normalize(path.posix.join(dir, match[1])));
    }
  }
  return found;
}

/**
 * Reads the workers and WebAssembly modules a built module starts, written by Vite as
 * `new URL("/assets/...", import.meta.url)` (or `self.location.href` inside a worker). They load
 * after startup, so the first-load budget leaves them out, but a page that starts them cannot
 * work offline without them.
 * @param {string} relativePath POSIX path relative to dist/client.
 * @param {string} source File contents.
 * @returns {string[]} POSIX paths relative to dist/client.
 */
function readWorkerReferences(relativePath, source) {
  if (!relativePath.endsWith('.js')) return [];
  const found = [];
  for (const match of source.matchAll(/new URL\(\s*["']\/(assets\/[^"'?#]+\.(?:js|wasm))["']\s*,\s*(?:import\.meta\.url|self\.location\.href)/g)) {
    found.push(match[1]);
  }
  return found;
}

/**
 * Splits the homepage shell into two tiers:
 * - `core`: the homepage HTML, stylesheet, static JS chunks, `index.pageContext.json`,
 *   `manifest.json`, and primary `favicon.svg` precached during service worker install.
 * - `warm`: the Web Workers and WebAssembly modules started by the generator (plus any
 *   worker-only static chunks), warmed after idle from generator routes via `WARM_GENERATOR_CACHE`.
 * Lazily imported chunks, other pages, oversized/maskable icons, and developer-only routes are
 * left to the runtime cache.
 * @param {string[]} files POSIX paths relative to dist/client that exist in the build.
 * @param {(relativePath: string) => string} readText Reads a built text file.
 * @returns {{ core: Set<string>, warm: Set<string> }} Core and warm asset sets as POSIX paths.
 */
function selectShell(files, readText) {
  const available = new Set(files);
  const core = new Set();
  const warm = new Set();
  const coreQueue = [SHELL_PAGE];
  const warmQueue = [];

  while (coreQueue.length > 0) {
    const next = coreQueue.pop();
    if (!available.has(next) || core.has(next)) continue;
    core.add(next);
    if (next.endsWith('.wasm')) continue;
    const source = readText(next);
    for (const ref of readAssetReferences(next, source)) coreQueue.push(ref);
    for (const ref of readWorkerReferences(next, source)) warmQueue.push(ref);
  }
  for (const extra of SHELL_EXTRAS) if (available.has(extra)) core.add(extra);

  // The scannability evaluator is lazy-loaded from the core shell, so its worker is no longer
  // statically referenced by core chunks. Keep the scannability worker (identified by its
  // optical-sim WASM reference) in the generator warm tier for offline scan checks.
  for (const file of available) {
    if (!/^assets\/worker-[^/]+\.js$/.test(file) || core.has(file) || warm.has(file)) continue;
    const source = readText(file);
    if (readWorkerReferences(file, source).some((ref) => ref.includes('optical-sim'))) {
      warmQueue.push(file);
    }
  }

  while (warmQueue.length > 0) {
    const next = warmQueue.pop();
    if (!available.has(next) || core.has(next) || warm.has(next)) continue;
    warm.add(next);
    if (next.endsWith('.wasm')) continue;
    const source = readText(next);
    for (const ref of readAssetReferences(next, source)) warmQueue.push(ref);
    for (const ref of readWorkerReferences(next, source)) warmQueue.push(ref);
  }

  return { core, warm };
}

// Version 2: pages are precached by canonical URL (fix for #1086).
// Version 3: lookups prefer this build's cache and navigations go to the
// network first, so visitors stuck on an older build move on at once (#1259).
const SW_SCHEMA_VERSION = 3;

/**
 * Maps a dist/client file to the URL the service worker precaches it under.
 * Cloudflare Static Assets (html_handling "drop-trailing-slash") serves
 * about/index.html at /about and redirects /about/index.html there, so pages
 * are cached under the URL the host answers with a 200, never a redirect.
 * @param {string} relativePath POSIX path relative to dist/client.
 * @returns {string} Precache URL.
 */
function toPrecacheUrl(relativePath) {
  if (relativePath === 'index.html') return '/';
  if (relativePath.endsWith('/index.html')) return '/' + relativePath.slice(0, -'/index.html'.length);
  if (relativePath.endsWith('.html')) return '/' + relativePath.slice(0, -'.html'.length);
  return '/' + relativePath;
}

/**
 * Reads the source paths of the _redirects rules, without trailing slashes.
 * @param {string} redirectsFile Path to the built _redirects file.
 * @returns {Set<string>} Paths the host redirects.
 */
function readRedirectSources(redirectsFile) {
  if (!fs.existsSync(redirectsFile)) return new Set();
  const sources = fs
    .readFileSync(redirectsFile, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/)[0])
    .map((source) => (source.length > 1 ? source.replace(/\/+$/, '') : source));
  return new Set(sources);
}

/**
 * Builds the service worker source for a given precache manifest.
 *
 * Update model: the new worker installs and then waits. It never calls
 * skipWaiting() on its own, so open tabs keep their current worker and
 * their lazily-loaded chunks. The page shows an "update available" toast
 * and posts SKIP_WAITING when the user accepts. On activate, the current
 * and the previous precache are kept, so a tab still running the previous
 * build can load its hashed chunks; older caches are deleted. Only those
 * hashed /assets/ files are ever answered from another build's cache.
 * Navigations go to the network first and use the cache only offline.
 * @param {Array<{url: string, revision: string}>} coreManifest Core shell files to precache on install.
 * @param {string} buildHash Unique hash of this build.
 * @param {Array<{url: string, revision: string}>} [warmManifest] Generator worker/WASM files warmed on demand.
 * @returns {string} Service worker JavaScript source.
 */
function buildSwContent(coreManifest, buildHash, warmManifest = []) {
  return `/**
 * QRCraftly Service Worker
 * Generated at build time with automated precaching
 */

const CACHE_PREFIX = 'qrcraftly-precache-';
const CACHE_NAME = CACHE_PREFIX + '${buildHash}';
const META_CACHE = 'qrcraftly-meta';
const META_KEY = '/__qrcraftly_cache_history__';
const CACHE_HISTORY_LIMIT = 2;
// Bumped when a worker fix must reach visitors whose current worker can't
// load a page (and so can't show the update prompt). A newer schema takes
// over at once instead of waiting.
const SCHEMA_KEY = '/__qrcraftly_sw_schema__';
const SCHEMA_VERSION = ${SW_SCHEMA_VERSION};
const RUNTIME_CACHED_EXTENSION = ${JSON.stringify(RUNTIME_CACHED_EXTENSION)};
const PRECACHE_CONCURRENCY = ${PRECACHE_CONCURRENCY};
const CORE_PRECACHE_ASSETS = ${JSON.stringify(coreManifest, null, 2)};
const GENERATOR_WARM_ASSETS = ${JSON.stringify(warmManifest, null, 2)};

// Pages are precached under their canonical URL (/about, not
// /about/index.html), because the host answers the .html path with a redirect
// and a redirected response can't be used for a navigation.
function toPageUrl(pathname) {
  let page = pathname.replace(/\\/index\\.html$/, '/').replace(/\\.html$/, '');
  if (page.length > 1 && page.endsWith('/')) page = page.slice(0, -1);
  return page || '/';
}

async function readCacheHistory() {
  try {
    const meta = await caches.open(META_CACHE);
    const response = await meta.match(META_KEY);
    if (!response) return [];
    const history = await response.json();
    return Array.isArray(history) ? history.filter((name) => typeof name === 'string') : [];
  } catch (err) {
    return [];
  }
}

async function readSchemaVersion() {
  try {
    const meta = await caches.open(META_CACHE);
    const response = await meta.match(SCHEMA_KEY);
    if (!response) return 0;
    const version = await response.json();
    return typeof version === 'number' ? version : 0;
  } catch (err) {
    return 0;
  }
}

async function writeSchemaVersion() {
  const meta = await caches.open(META_CACHE);
  await meta.put(SCHEMA_KEY, new Response(JSON.stringify(SCHEMA_VERSION), { headers: { 'Content-Type': 'application/json' } }));
}

async function writeCacheHistory(history) {
  const meta = await caches.open(META_CACHE);
  await meta.put(META_KEY, new Response(JSON.stringify(history), { headers: { 'Content-Type': 'application/json' } }));
}

async function cacheAssetsWithConcurrency(cache, assets, options = {}) {
  const { skipExisting = false, concurrency = PRECACHE_CONCURRENCY } = options;
  if (!assets.length) return;
  let index = 0;
  const workerCount = Math.min(Math.max(1, concurrency), assets.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (index < assets.length) {
      const asset = assets[index++];
      if (skipExisting) {
        try {
          const existing = await cache.match(asset.url, { ignoreSearch: true, ignoreVary: true });
          if (existing) continue;
        } catch (err) {
          // Fall through to caching if match fails.
        }
      }
      await cache.add(asset.url).catch((err) => {
        console.warn('Failed to precache asset:', asset.url, err);
      });
    }
  });
  await Promise.all(workers);
}

let warmGeneratorPromise = null;

function warmGeneratorCache() {
  if (!warmGeneratorPromise) {
    warmGeneratorPromise = (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cacheAssetsWithConcurrency(cache, GENERATOR_WARM_ASSETS, { skipExisting: true });
    })().finally(() => {
      warmGeneratorPromise = null;
    });
  }
  return warmGeneratorPromise;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cacheAssetsWithConcurrency(cache, CORE_PRECACHE_ASSETS);
      const replacesOlderSchema = Boolean(self.registration && self.registration.active) && (await readSchemaVersion()) < SCHEMA_VERSION;
      if (replacesOlderSchema) self.skipWaiting();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data && event.data.type === 'WARM_GENERATOR_CACHE') {
    const work = warmGeneratorCache();
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(work);
    }
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const history = (await readCacheHistory()).filter((name) => name !== CACHE_NAME);
      history.push(CACHE_NAME);
      const keep = new Set(history.slice(-CACHE_HISTORY_LIMIT));
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => name.startsWith(CACHE_PREFIX) && !keep.has(name))
          .map((name) => caches.delete(name))
      );
      await writeCacheHistory(Array.from(keep));
      await writeSchemaVersion();
      await self.clients.claim();
    })()
  );
});

// Looks in this build's cache first. Only content-hashed /assets/ files may
// come from another build's cache: a tab still running the previous build
// needs its chunks, and a hashed name never changes content. Pages, navigation
// data, the manifest and icons always come from this build, because the cache
// API searches caches oldest first and would otherwise hand back the previous
// build's copy (#1259).
async function matchPrecache(pathname) {
  const options = { ignoreSearch: true, ignoreVary: true };
  try {
    const own = await caches.open(CACHE_NAME);
    const hit = await own.match(pathname, options);
    if (hit) return hit;
  } catch (err) {
    // An unavailable cache falls through to the network.
  }
  if (!pathname.startsWith('/assets/')) return undefined;
  return caches.match(pathname, options);
}

// Stores a good answer under a canonical key. Redirects and errors are never kept.
async function remember(key, response) {
  if (response && response.ok && !response.redirected) {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(key, response.clone());
    } catch (err) {
      // A full or unavailable cache must never break the page.
    }
  }
}

async function handleNavigation(request, url) {
  const pageUrl = toPageUrl(url.pathname);
  try {
    // The network first, so the page always matches the assets the server has
    // now (#1259). A good answer is kept for offline use.
    const response = await fetch(request);
    await remember(pageUrl, response);
    return response;
  } catch (err) {
    // Offline: a page seen before, else the cached shell so the app still boots.
    // Browsers reject a redirected response for a navigation.
    const seen = await matchPrecache(pageUrl);
    if (seen && !seen.redirected) return seen;
    const shell = await matchPrecache('/');
    if (shell && !shell.redirected) return shell;
    throw err;
  }
}

function isRuntimeCachedIcon(pathname) {
  return /^\\/(?:icon-[^/]+|apple-touch-icon|favicon[^/]*)\\.(?:png|svg|ico)$/.test(pathname);
}

async function handleRequest(request, url) {
  if (url.pathname.endsWith('.pageContext.json')) {
    // Client-side navigation data: the network first, so it is never stale (#1260), and the
    // last good copy when offline. Never a substitute from another route.
    try {
      const response = await fetch(request);
      await remember(url.pathname, response);
      return response;
    } catch (err) {
      const seen = await matchPrecache(url.pathname);
      if (seen) return seen;
      throw err;
    }
  }
  const cached = await matchPrecache(url.pathname);
  if (cached) return cached;
  if (url.pathname.startsWith('/assets/') || isRuntimeCachedIcon(url.pathname) || url.pathname === '/templates/contact-import.xlsx') {
    // Chunks, workers, WebAssembly modules, templates and non-precached icons are kept the first time
    // they load.
    const response = await fetch(request);
    await remember(url.pathname, response);
    return response;
  }
  return fetch(request);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Requests targeting API routes must bypass local service worker fetch interception
  // and pass directly to the network across all HTTP methods.
  if (url.pathname.startsWith('/api/') || url.pathname === '/api') {
    return;
  }

  // Only handle same-origin GET requests
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request, url));
    return;
  }

  event.respondWith(handleRequest(request, url));
});
`;
}

// Host rule files whose contents change how precached responses are served.
const HOST_RULE_FILES = ['_headers', '_redirects'];

/**
 * Hashes the precache manifest together with the host rule files.
 * @param {{url: string, revision: string}[]} precacheManifest Precached URLs and revisions.
 * @param {(name: string) => string} readRuleFile Reads a host rule file from dist/client, or '' when missing.
 * @returns {string} 12 hex characters.
 */
function computeBuildHash(precacheManifest, readRuleFile) {
  const hash = crypto.createHash('sha256').update(JSON.stringify(precacheManifest));
  for (const name of HOST_RULE_FILES) hash.update('\0' + name + '\0' + readRuleFile(name).replace(/\r\n/g, '\n'));
  return hash.digest('hex').substring(0, 12);
}

/**
 * Finds built assets the precache lists more than once with the same content, which a first
 * visit would download twice (one WebAssembly module emitted under two URLs, #1595). Install
 * files outside `/assets/` keep fixed URLs and may share content on purpose (the favicon is the
 * small app icon).
 * @param {{ url: string, revision: string }[]} manifest Precache entries; the revision is a content hash.
 * @returns {string[][]} Each group of URLs that share content, empty when every asset is unique.
 */
function findDuplicateContent(manifest) {
  const byRevision = new Map();
  for (const { url, revision } of manifest) {
    if (!url.startsWith('/assets/')) continue;
    byRevision.set(revision, [...(byRevision.get(revision) ?? []), url]);
  }
  return [...byRevision.values()].filter((urls) => urls.length > 1);
}

function generateSW() {
  if (!fs.existsSync(DIST_DIR)) {
    console.error('dist/client directory does not exist. Run build first.');
    process.exit(1);
  }

  const allFiles = getFilesRecursively(DIST_DIR);
  const redirectedPaths = readRedirectSources(path.join(DIST_DIR, '_redirects'));
  const coreManifest = [];
  const warmManifest = [];
  const relativeFiles = allFiles.map((file) => path.relative(DIST_DIR, file).replace(/\\/g, '/'));
  const { core, warm } = selectShell(relativeFiles, (relativePath) => fs.readFileSync(path.join(DIST_DIR, relativePath), 'utf8'));

  allFiles.forEach(file => {
    const relativePath = path.relative(DIST_DIR, file).replace(/\\/g, '/');
    const inCore = core.has(relativePath);
    const inWarm = !inCore && warm.has(relativePath);
    if (!inCore && !inWarm) return;

    const hash = computeHash(file);
    // Standardize URL to start with a forward slash
    const url = toPrecacheUrl(relativePath);
    // A page the host redirects (a retired route) would be cached as a redirect.
    if (redirectedPaths.has(url)) return;
    const entry = {
      url,
      revision: hash
    };
    if (inCore) coreManifest.push(entry);
    else warmManifest.push(entry);
  });

  coreManifest.sort((a, b) => compareLex(a.url, b.url));
  warmManifest.sort((a, b) => compareLex(a.url, b.url));

  const combinedManifest = [...coreManifest, ...warmManifest];
  const duplicates = findDuplicateContent(combinedManifest);
  if (duplicates.length > 0) {
    for (const urls of duplicates) console.error(`The precache lists the same file under ${urls.length} URLs: ${urls.join(', ')}`);
    console.error('Load each asset through one URL (see vite.config.ts worker.rollupOptions).');
    process.exit(1);
  }

  // The build hash covers the shell files and the host's rules for them, so a deploy that only
  // changes headers (a CSP or Permissions-Policy fix) or redirects still ships a new worker and
  // replaces the cached homepage (#1261). This runs last in postbuild, after every step that
  // rewrites HTML or _headers.
  const buildHash = computeBuildHash(combinedManifest, (name) => {
    const file = path.join(DIST_DIR, name);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  });

  const swContent = buildSwContent(coreManifest, buildHash, warmManifest);
  fs.writeFileSync(OUTPUT_FILE, swContent, 'utf8');
  console.log(
    '✅ Compiled vanilla service worker written to ' +
      OUTPUT_FILE +
      ' with ' +
      coreManifest.length +
      ' core + ' +
      warmManifest.length +
      ' warm assets mapped (Build Hash: ' +
      buildHash +
      ').'
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  generateSW();
}

export { buildSwContent, toPrecacheUrl, readRedirectSources, isRuntimeCached, selectShell, readAssetReferences, readWorkerReferences, computeBuildHash, findDuplicateContent, getFilesRecursively };
