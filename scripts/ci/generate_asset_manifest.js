#!/usr/bin/env node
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
 * Generates and parses `MANIFEST.sha256` covering every shipped file in `dist/client`
 * (excluding source maps `*.map` and `.vite` build metadata) using full 64-character
 * lowercase SHA-256 digests in standard `sha256sum` format.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SHA256_LINE_PATTERN = /^([0-9a-f]{64}) {2}(.+)$/;

/**
 * Locale-independent lexicographical comparator matching `LC_ALL=C sort`.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareLex(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Walks a directory recursively in deterministic POSIX-sorted order, excluding `.vite`
 * directories and `*.map` source map files.
 * @param {string} rootDir
 * @param {string} [currentDir]
 * @returns {string[]} POSIX paths relative to `rootDir`, sorted lexicographically.
 */
function collectShippedFiles(rootDir, currentDir = rootDir) {
  /** @type {string[]} */
  const relativeFiles = [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => compareLex(a.name, b.name));

  for (const entry of entries) {
    if (entry.name === '.vite') continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      relativeFiles.push(...collectShippedFiles(rootDir, fullPath));
    } else if (entry.isFile()) {
      if (entry.name.endsWith('.map')) continue;
      relativeFiles.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'));
    }
  }

  return relativeFiles.sort(compareLex);
}

/**
 * Computes the full 64-character lowercase SHA-256 hex digest of a file.
 * @param {string} filePath
 * @returns {string}
 */
function computeFullSha256(filePath) {
  const bytes = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/**
 * Maps a `dist/client`-relative POSIX path to the canonical URL path Cloudflare Static Assets
 * serves with HTTP 200 (`html_handling: "drop-trailing-slash"`).
 * @param {string} relativePath POSIX path relative to `dist/client`.
 * @returns {string} Canonical served URL path starting with `/`.
 */
export function relativePathToServedUrl(relativePath) {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalized === 'index.html') return '/';
  if (normalized.endsWith('/index.html')) return '/' + normalized.slice(0, -'/index.html'.length);
  if (normalized.endsWith('.html')) return '/' + normalized.slice(0, -'.html'.length);
  return '/' + normalized;
}

/**
 * Generates deterministic `sha256sum`-compatible manifest lines for all shipped files in `distDir`.
 * @param {{ distDir?: string; outputPath?: string }} [options]
 * @returns {{ entries: Array<{ path: string; sha256: string }>; content: string; outputPath?: string }}
 */
export function generateAssetManifest({ distDir = path.join(process.cwd(), 'dist', 'client'), outputPath } = {}) {
  const resolvedDist = path.resolve(distDir);
  if (!fs.existsSync(resolvedDist)) {
    throw new Error(`Build directory does not exist: ${resolvedDist}`);
  }

  const relativeFiles = collectShippedFiles(resolvedDist);
  if (relativeFiles.length === 0) {
    throw new Error(`No shipped files found in build directory: ${resolvedDist}`);
  }

  const entries = relativeFiles.map((relativePath) => ({
    path: relativePath,
    sha256: computeFullSha256(path.join(resolvedDist, relativePath)),
  }));

  const content = entries.map(({ sha256, path: relPath }) => `${sha256}  ${relPath}`).join('\n') + '\n';

  if (outputPath) {
    const resolvedOutput = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
    fs.writeFileSync(resolvedOutput, content, 'utf8');
    return { entries, content, outputPath: resolvedOutput };
  }

  return { entries, content };
}

/**
 * Parses a `MANIFEST.sha256` document into both a relative-path map and a canonical served-URL map.
 * Fails closed on empty manifests, malformed lines, or duplicate paths/URLs.
 * @param {string} manifestContent Raw text content of `MANIFEST.sha256`.
 * @returns {{ byRelativePath: Map<string, string>; byUrl: Map<string, string> }}
 */
export function parseAssetManifest(manifestContent) {
  /** @type {Map<string, string>} */
  const byRelativePath = new Map();
  /** @type {Map<string, string>} */
  const byUrl = new Map();

  const lines = manifestContent.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) {
    throw new Error('Asset manifest is empty.');
  }

  for (let i = 0; i < lines.length; i++) {
    const match = SHA256_LINE_PATTERN.exec(lines[i]);
    if (!match) {
      throw new Error(`Malformed asset manifest line ${i + 1}: ${lines[i]}`);
    }
    const [, sha256, relativePath] = match;
    const normalizedPath = relativePath.replace(/\\/g, '/');
    if (byRelativePath.has(normalizedPath)) {
      throw new Error(`Duplicate asset manifest path: ${normalizedPath}`);
    }
    byRelativePath.set(normalizedPath, sha256);

    const url = relativePathToServedUrl(normalizedPath);
    if (byUrl.has(url)) {
      throw new Error(`Duplicate served URL "${url}" in asset manifest (from ${normalizedPath}).`);
    }
    byUrl.set(url, sha256);
  }

  return { byRelativePath, byUrl };
}

/**
 * Parses CLI flags `--dist <dir>` and `--output <file>`.
 * @param {string[]} argv
 * @returns {{ distDir: string; outputPath: string }}
 */
function parseCliArgs(argv) {
  let distDir = process.env.ASSET_MANIFEST_DIST_DIR || path.join(process.cwd(), 'dist', 'client');
  let outputPath = process.env.ASSET_MANIFEST_OUTPUT_PATH || path.join(process.cwd(), 'MANIFEST.sha256');

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dist' && i + 1 < argv.length) {
      distDir = argv[++i];
    } else if (arg === '--output' && i + 1 < argv.length) {
      outputPath = argv[++i];
    }
  }

  return { distDir, outputPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const { distDir, outputPath } = parseCliArgs(process.argv.slice(2));
  const result = generateAssetManifest({ distDir, outputPath });
  console.log(`Wrote ${result.outputPath} with ${result.entries.length} SHA-256 entries.`);
}
