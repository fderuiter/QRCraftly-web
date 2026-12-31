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

/**
 * Checks on the real build in `dist/client` (#1609). The unit run has no build, so these used to
 * pass there without asserting anything; they now run only after a build and fail without one.
 */
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { MAX_SW_WARM_PRECACHE_ENTRIES, readStartupFiles } from '../../scripts/check-bundle-size.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DIST_DIR = path.join(ROOT, 'dist/client');

const readBuilt = (relativePath: string): string => fs.readFileSync(path.join(DIST_DIR, relativePath), 'utf8');

beforeAll(() => {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('No build in dist/client. Fix: run `pnpm run build`, then `pnpm run test:build`.');
  }
});

describe('Built WebAssembly modules (#1595)', () => {
  it('ships each module once, at the URL the page and its workers share', () => {
    const files = (fs.readdirSync(path.join(DIST_DIR, 'assets'), { recursive: true }) as string[]).map((file) => file.replace(/\\/g, '/'));
    const modules = files.filter((file) => file.endsWith('.wasm')).map((file) => path.basename(file).replace(/[.-][\w-]{8}\.wasm$/, ''));
    expect(modules.length).toBeGreaterThan(0);
    expect(new Set(modules).size).toBe(modules.length);
  });
});

describe('Built workers (#1172)', () => {
  const assets = (): string[] => (fs.readdirSync(path.join(DIST_DIR, 'assets'), { recursive: true }) as string[]).map((file) => file.replace(/\\/g, '/'));

  it.each(['worker-matrix-', 'worker-maze-', 'worker-slice-', 'worker-reassembly-', 'worker-tiles-', 'imageResizeWorker-'])('bundles %s as its own script', (prefix) => {
    expect(assets().some((file) => path.basename(file).startsWith(prefix) && file.endsWith('.js'))).toBe(true);
  });

  it('bundles the scanner and scannability workers, which share the file name worker.ts', () => {
    expect(assets().filter((file) => /^worker-[\w-]{8}\.js$/.test(path.basename(file)))).toHaveLength(2);
  });

  it('never ships a worker as its TypeScript source in a data URL', () => {
    // Vite treats `new URL('./x.ts', import.meta.url)` as a plain asset when it does not see the
    // constructor call around it, and inlines the source (see sameOriginWorker in core/security).
    const scripts = assets().filter((file) => file.endsWith('.js'));
    expect(scripts.filter((file) => readBuilt(`assets/${file}`).includes('data:video/mp2t'))).toEqual([]);
  });

  it('keeps qr-payload generators out of the matrix worker bundle', () => {
    const matrixWorker = assets().find((file) => path.basename(file).startsWith('worker-matrix-') && file.endsWith('.js'));
    expect(matrixWorker).toBeDefined();
    if (!matrixWorker) return;

    const workerPath = path.join(DIST_DIR, 'assets', matrixWorker);
    const content = fs.readFileSync(workerPath, 'utf8');
    expect(content).not.toContain('URI_INJECTION_VIOLATION');
    expect(content).not.toContain('BEGIN:VCARD');
    expect(content).not.toContain('EPC_SEPA');
    expect(fs.statSync(workerPath).size).toBeLessThanOrEqual(15 * 1024);
  });

  it('compiles ES workers in a single Rollup pass so shared worker chunks never duplicate', () => {
    const workerEntries = assets().filter(
      (file) => !file.includes('/') && file.endsWith('.js') && (file.startsWith('worker-') || file.startsWith('imageResizeWorker-')),
    );
    expect(workerEntries.length).toBeGreaterThanOrEqual(8);

    // Every shared worker chunk imported by multiple worker entries must resolve to one file
    // (no duplicate hashes for the same shared worker module, e.g. qr-decode, qr-encode, prism-fec).
    const importedChunks = new Map<string, Set<string>>();
    for (const workerFile of workerEntries) {
      const source = readBuilt(`assets/${workerFile}`);
      for (const match of source.matchAll(/(?:from|import)\s*\(?\s*["'](\.\/chunks\/[^"']+\.js)["']/g)) {
        const chunkFile = path.basename(match[1]);
        const stem = chunkFile.replace(/\.[\w-]{8}\.js$/, '');
        // Dynamic imports can share a file basename with a distinct static chunk (e.g. BC-UR encoder vs QR encoder);
        // check exact chunk content hashes across all worker chunks as well as per-chunk importer uniqueness.
        const importers = importedChunks.get(chunkFile) ?? new Set<string>();
        importers.add(workerFile);
        importedChunks.set(chunkFile, importers);
        expect(stem.length).toBeGreaterThan(0);
      }
      // Workers must never embed DOM modulepreload helpers (`document.getElementsByTagName`).
      expect(source).not.toContain('document.getElementsByTagName');
    }

    // No legacy per-worker duplicated manualChunks should exist.
    const workerChunkFiles = [...importedChunks.keys()];
    for (const legacyPrefix of ['worker-qr-decode.', 'worker-qr-encode.', 'worker-prism-fec.']) {
      expect(workerChunkFiles.filter((file) => file.startsWith(legacyPrefix)).length).toBeLessThanOrEqual(1);
    }

    // At least one shared chunk must be reused across multiple worker entries (proving single-pass bundling).
    const sharedAcrossWorkers = [...importedChunks.values()].filter((importers) => importers.size > 1);
    expect(sharedAcrossWorkers.length).toBeGreaterThan(0);

    // No two emitted worker chunks may have identical content under different hashes.
    const seenContents = new Map<string, string>();
    for (const chunkFile of workerChunkFiles) {
      const content = readBuilt(`assets/chunks/${chunkFile}`);
      expect(seenContents.has(content)).toBe(false);
      seenContents.set(content, chunkFile);
    }
  });
});

describe('Built service worker', () => {
  const parseSwManifest = (sw: string, constName: string): Array<{ url: string; revision: string }> => {
    const marker = `const ${constName} = `;
    const start = sw.indexOf(marker);
    expect(start).toBeGreaterThan(-1);
    const listStart = sw.indexOf('[', start + marker.length);
    const listEnd = sw.indexOf('];', listStart);
    expect(listStart).toBeGreaterThan(-1);
    expect(listEnd).toBeGreaterThan(listStart);
    return JSON.parse(sw.slice(listStart, listEnd + 1)) as Array<{ url: string; revision: string }>;
  };

  it('precaches core shell assets, splits generator workers/WASM to warm tier, and runtime-caches manifest PNG icons', () => {
    const sw = readBuilt('sw.js');
    const coreUrls = new Set(parseSwManifest(sw, 'CORE_PRECACHE_ASSETS').map((entry) => entry.url));
    const warmUrls = new Set(parseSwManifest(sw, 'GENERATOR_WARM_ASSETS').map((entry) => entry.url));

    expect(coreUrls.has('/')).toBe(true);
    expect(coreUrls.has('/manifest.json')).toBe(true);
    expect(coreUrls.has('/favicon.svg')).toBe(true);

    expect([...warmUrls].some((url) => url.endsWith('.js'))).toBe(true);
    expect([...warmUrls].some((url) => url.endsWith('.wasm'))).toBe(true);
    expect([...warmUrls].some((url) => url.includes('worker-matrix-'))).toBe(true);
    expect([...warmUrls].some((url) => url.includes('worker-maze-'))).toBe(false);
    expect([...coreUrls].some((url) => url.includes('worker-maze-'))).toBe(false);

    // Warm worker shared modules stay consolidated into a single worker-shared chunk so
    // GENERATOR_WARM_ASSETS maintains entry headroom below MAX_SW_WARM_PRECACHE_ENTRIES
    // without pulling in file-transfer chunks or WASM modules.
    expect(warmUrls.size).toBeLessThan(MAX_SW_WARM_PRECACHE_ENTRIES);
    const warmChunks = [...warmUrls].filter((url) => url.startsWith('/assets/chunks/') && url.endsWith('.js'));
    expect(warmChunks).toHaveLength(1);
    expect(warmChunks[0]).toMatch(/^\/assets\/chunks\/worker-shared\.[\w-]+\.js$/);
    expect([...warmUrls].some((url) => /(?:session|prism-fec|fountain-bcur)/.test(url))).toBe(false);

    // Each warm worker entry imports at most one static shared chunk on startup.
    const warmWorkerEntries = [...warmUrls].filter((url) => /^\/assets\/(?:worker-|imageResizeWorker-)[^/]+\.js$/.test(url));
    expect(warmWorkerEntries.length).toBeGreaterThanOrEqual(2);
    for (const workerUrl of warmWorkerEntries) {
      const source = readBuilt(workerUrl.replace(/^\//, ''));
      const staticChunkImports = [...source.matchAll(/(?:from|import)\s*["'](\.\/chunks\/[^"']+\.js)["']/g)].map((m) => m[1]);
      expect(staticChunkImports.length).toBeLessThanOrEqual(1);
    }

    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.json'), 'utf8')) as { icons: Array<{ src: string }> };
    expect(manifest.icons.length).toBeGreaterThan(0);

    // Oversized/maskable PNG icons stay out of eager precaching and are handled on demand by isRuntimeCachedIcon.
    const iconMatcherMatch = sw.match(/function isRuntimeCachedIcon\(pathname\)\s*\{\s*return (\/.+\/)\.test\(pathname\);/);
    expect(iconMatcherMatch).not.toBeNull();
    const iconPattern = iconMatcherMatch ? new RegExp(iconMatcherMatch[1].slice(1, -1)) : null;
    for (const icon of manifest.icons) {
      expect(coreUrls.has(icon.src)).toBe(false);
      expect(warmUrls.has(icon.src)).toBe(false);
      expect(iconPattern?.test(icon.src)).toBe(true);
    }
  });
});

describe('Pre-rendered pages', () => {
  it.each(['index.html', 'about/index.html', 'arcade/index.html', 'wifi-qr-code/index.html'])('%s has a canonical link and a main landmark', (page) => {
    const html = readBuilt(page);
    expect(html.trimStart().startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toMatch(/<link rel="canonical" href="https:\/\/qrcraftly\.com[^"]*"/);
    expect(html).toContain('<main');
  });
});

describe('Generated self-hosting configs', () => {
  it('emits dist/deploy/nginx.conf and dist/deploy/Caddyfile outside dist/client with the built CSP', () => {
    const deployDir = path.join(ROOT, 'dist', 'deploy');
    const nginxPath = path.join(deployDir, 'nginx.conf');
    const caddyPath = path.join(deployDir, 'Caddyfile');

    expect(fs.existsSync(nginxPath)).toBe(true);
    expect(fs.existsSync(caddyPath)).toBe(true);
    expect(fs.existsSync(path.join(DIST_DIR, 'nginx.conf'))).toBe(false);
    expect(fs.existsSync(path.join(DIST_DIR, 'Caddyfile'))).toBe(false);

    const headersLine = readBuilt('_headers')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.startsWith('Content-Security-Policy:'));
    expect(headersLine).toBeDefined();
    const cspValue = (headersLine ?? '').replace(/^Content-Security-Policy:\s*/, '');
    expect(cspValue).toContain("frame-ancestors 'none'");

    expect(fs.readFileSync(nginxPath, 'utf8')).toContain(cspValue);
    expect(fs.readFileSync(caddyPath, 'utf8')).toContain(cspValue);
  });
});

describe('Built Lucide icon splitting', () => {
  it('keeps single-route and lazy-component icons out of homepage startup chunks', () => {
    const startupScripts = [...readStartupFiles(DIST_DIR, 'index.html')].filter((file) => file.endsWith('.js'));
    expect(startupScripts.length).toBeGreaterThan(0);

    const allScripts = (fs.readdirSync(path.join(DIST_DIR, 'assets'), { recursive: true }) as string[])
      .map((file) => `assets/${file.replace(/\\/g, '/')}`)
      .filter((file) => file.endsWith('.js'));

    // Single-route icons from src/pages/security/+Page.tsx ('cookie', 'cloud-cog') and
    // lazy-component icon from src/components/mockups/MockupView.tsx ('flask-conical').
    const nonStartupIcons = ['cookie', 'cloud-cog', 'flask-conical'] as const;

    for (const iconName of nonStartupIcons) {
      const iconCall = `("${iconName}",`;
      const allMatches = allScripts.filter((file) => readBuilt(file).includes(iconCall));
      const startupMatches = startupScripts.filter((file) => readBuilt(file).includes(iconCall));

      expect(allMatches.length).toBeGreaterThan(0);
      expect(startupMatches).toEqual([]);
    }
  });
});

describe('Built Tailwind CSS scoping', () => {
  it('excludes phantom utility rules from non-shipped files while retaining core semantic utilities', () => {
    const staticDir = path.join(DIST_DIR, 'assets', 'static');
    const stylesheets = fs.readdirSync(staticDir).filter((file) => file.startsWith('src_layouts_index-') && file.endsWith('.css'));

    expect(stylesheets).toHaveLength(1);
    const css = readBuilt(`assets/static/${stylesheets[0]}`);

    // Known phantom rules from tests/eslint/designTokens.test.ts, scripts/tailwind/design_system.js,
    // scripts/capture_readme_assets.ts, and src/pages/dev-sandbox/ (escaped as emitted in CSS).
    expect(css).not.toContain('.ring-indigo-600');
    expect(css).not.toContain('.bg-\\[url\\(a\\:b\\)\\]');
    expect(css).not.toContain('.\\[readme\\:capture\\]');
    expect(css).not.toContain('animate-bounce');

    // Core semantic utilities from src/layouts/index.css must remain present.
    expect(css).toContain('.bg-surface');
    expect(css).toContain('.text-fg-muted');
  });
});
