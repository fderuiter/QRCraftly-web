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
 * Generates a deterministic CycloneDX 1.6 JSON SBOM (`qrcraftly-vX.Y.Z.cdx.json`)
 * using only Node.js built-in modules.
 *
 * Parses:
 * - `package.json`
 * - `pnpm-lock.yaml` (resolved npm packages, SHA-512 integrity hashes, dependency graph)
 * - `scripts/vite/shipped-packages.json` (browser-shipped vs build-only dev scoping)
 * - `crates/Cargo.toml` and `crates/Cargo.lock` (first-party Rust workspace crates)
 * - `src/wasm/*.wasm.sha256` (compiled WebAssembly SHA-256 digests)
 * - `MANIFEST.sha256` (shipped static asset SHA-256 digests)
 * - Optional release archive digest (`--archive` or `--archive-sha256`)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execBinary } from '../utils/execHelper.js';
import { parseAssetManifest } from './generate_asset_manifest.js';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const SHA512_HEX_RE = /^[0-9a-f]{128}$/;
const WASM_SHA256_LINE_RE = /^([0-9a-f]{64}) {2}(.+\.wasm)$/;
const INTEGRITY_SHA512_RE = /integrity:\s*sha512-([A-Za-z0-9+/=]+)/;
const SINGLE_SPDX_ID_RE = /^[A-Za-z0-9.-]+$/;
const VENDORED_COMMONJS_HELPERS = '@rollup/plugin-commonjs';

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
 * Unquotes a single- or double-quoted YAML scalar string.
 * @param {string} raw
 * @returns {string}
 */
function unquoteYaml(raw) {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/**
 * Builds a canonical Package URL (PURL) for an npm package.
 * Scoped packages percent-encode the leading `@` as `%40` per the PURL spec.
 * @param {string} name
 * @param {string} [version]
 * @returns {string}
 */
export function buildNpmPurl(name, version) {
  const versionSuffix = version ? `@${encodeURIComponent(version)}` : '';
  if (name.startsWith('@')) {
    const slashIdx = name.indexOf('/');
    if (slashIdx <= 1 || slashIdx === name.length - 1) {
      throw new Error(`Invalid scoped npm package name: ${name}`);
    }
    const scope = name.slice(1, slashIdx);
    const pkgName = name.slice(slashIdx + 1);
    return `pkg:npm/%40${encodeURIComponent(scope)}/${encodeURIComponent(pkgName)}${versionSuffix}`;
  }
  return `pkg:npm/${encodeURIComponent(name)}${versionSuffix}`;
}

/**
 * Converts a Subresource Integrity `sha512-<base64>` value to a 128-character lowercase hex digest.
 * Fails closed if the decoded digest is not exactly 64 bytes (512 bits).
 * @param {string} base64Digest
 * @param {string} packageKey
 * @returns {string}
 */
function decodeSha512Base64ToHex(base64Digest, packageKey) {
  const buf = Buffer.from(base64Digest, 'base64');
  if (buf.length !== 64 || buf.toString('base64') !== base64Digest) {
    throw new Error(`Invalid SHA-512 integrity hash for package "${packageKey}".`);
  }
  const hex = buf.toString('hex');
  if (!SHA512_HEX_RE.test(hex)) {
    throw new Error(`Invalid SHA-512 hex digest for package "${packageKey}".`);
  }
  return hex;
}

/**
 * Splits a pnpm package key like `@scope/pkg@1.2.3` or `react@19.2.8` (after stripping peer suffixes)
 * into `{ name, version }`.
 * @param {string} rawKey
 * @returns {{ name: string; version: string }}
 */
function splitPnpmPackageKey(rawKey) {
  const unquoted = unquoteYaml(rawKey);
  const parenIdx = unquoted.indexOf('(');
  const base = parenIdx === -1 ? unquoted : unquoted.slice(0, parenIdx);
  const atIdx = base.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === base.length - 1) {
    throw new Error(`Malformed pnpm lockfile package key: "${rawKey}"`);
  }
  return {
    name: base.slice(0, atIdx),
    version: base.slice(atIdx + 1),
  };
}

/**
 * Resolves a dependency entry in `pnpm-lock.yaml` (`importers` or `snapshots`) to `name@version`.
 * Handles peer suffixes (`1.2.3(react@19.2.8)`) and package aliases (`real-pkg@1.2.3(...)`).
 * @param {string} depName
 * @param {string} rawVersion
 * @returns {string}
 */
function resolvePnpmDepKey(depName, rawVersion) {
  const unquoted = unquoteYaml(rawVersion);
  const parenIdx = unquoted.indexOf('(');
  const base = parenIdx === -1 ? unquoted : unquoted.slice(0, parenIdx);
  const atIdx = base.lastIndexOf('@');
  if (atIdx > 0 && atIdx < base.length - 1) {
    return base;
  }
  return `${depName}@${base}`;
}

/**
 * Parses `pnpm-lock.yaml` (lockfileVersion 9.x) without external YAML dependencies.
 * Fails closed if the `packages:` section is missing, empty, or any package lacks a valid SHA-512 integrity hash.
 * @param {string} lockfileContent
 * @returns {{
 *   packages: Array<{ key: string; name: string; version: string; sha512: string }>;
 *   rootDependencies: string[];
 *   snapshotDependencies: Map<string, Set<string>>;
 * }}
 */
export function parsePnpmLockfile(lockfileContent) {
  if (typeof lockfileContent !== 'string' || lockfileContent.trim().length === 0) {
    throw new Error('pnpm-lock.yaml is empty.');
  }

  const lines = lockfileContent.split(/\r?\n/);
  let topSection = '';

  // Importers tracking (root `.` importer)
  let inRootImporter = false;
  let importerDepSection = '';
  let currentImporterDep = '';
  /** @type {Set<string>} */
  const rootDeps = new Set();

  // Packages tracking
  /** @type {Map<string, { key: string; name: string; version: string; sha512: string | null }>} */
  const packageMap = new Map();
  /** @type {{ key: string; name: string; version: string; sha512: string | null } | null} */
  let currentPkg = null;

  // Snapshots tracking
  let currentSnapshotKey = '';
  let inSnapshotDeps = false;
  /** @type {Map<string, Set<string>>} */
  const snapshotDependencies = new Map();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

    const indent = line.length - line.trimStart().length;

    if (indent === 0) {
      topSection = trimmed.endsWith(':') ? trimmed.slice(0, -1) : '';
      inRootImporter = false;
      importerDepSection = '';
      currentImporterDep = '';
      currentPkg = null;
      currentSnapshotKey = '';
      inSnapshotDeps = false;
      continue;
    }

    if (topSection === 'importers') {
      if (indent === 2 && trimmed.endsWith(':')) {
        inRootImporter = unquoteYaml(trimmed.slice(0, -1)) === '.';
        importerDepSection = '';
        currentImporterDep = '';
      } else if (inRootImporter && indent === 4 && trimmed.endsWith(':')) {
        const sec = trimmed.slice(0, -1);
        importerDepSection = sec === 'dependencies' || sec === 'devDependencies' || sec === 'optionalDependencies' ? sec : '';
        currentImporterDep = '';
      } else if (inRootImporter && importerDepSection && indent === 6 && trimmed.endsWith(':')) {
        currentImporterDep = unquoteYaml(trimmed.slice(0, -1));
      } else if (inRootImporter && importerDepSection && currentImporterDep && indent === 8) {
        if (trimmed.startsWith('version:')) {
          const rawVer = trimmed.slice('version:'.length).trim();
          rootDeps.add(resolvePnpmDepKey(currentImporterDep, rawVer));
        }
      }
      continue;
    }

    if (topSection === 'packages') {
      if (indent === 2 && trimmed.endsWith(':')) {
        const rawKey = trimmed.slice(0, -1);
        const { name, version } = splitPnpmPackageKey(rawKey);
        const key = `${name}@${version}`;
        if (packageMap.has(key)) {
          throw new Error(`Duplicate package entry in pnpm-lock.yaml: "${key}"`);
        }
        currentPkg = { key, name, version, sha512: null };
        packageMap.set(key, currentPkg);
      } else if (currentPkg && indent === 4 && trimmed.startsWith('resolution:')) {
        const match = INTEGRITY_SHA512_RE.exec(trimmed);
        if (!match) {
          throw new Error(`Missing or non-SHA-512 integrity hash for package "${currentPkg.key}" in pnpm-lock.yaml.`);
        }
        currentPkg.sha512 = decodeSha512Base64ToHex(match[1], currentPkg.key);
      }
      continue;
    }

    if (topSection === 'snapshots') {
      if (indent === 2) {
        const colonIdx = trimmed.lastIndexOf(':');
        if (colonIdx > 0) {
          const rawKey = trimmed.slice(0, colonIdx);
          const { name, version } = splitPnpmPackageKey(rawKey);
          currentSnapshotKey = `${name}@${version}`;
          inSnapshotDeps = false;
          if (!snapshotDependencies.has(currentSnapshotKey)) {
            snapshotDependencies.set(currentSnapshotKey, new Set());
          }
        }
      } else if (currentSnapshotKey && indent === 4 && trimmed.endsWith(':')) {
        const sec = trimmed.slice(0, -1);
        inSnapshotDeps = sec === 'dependencies' || sec === 'optionalDependencies';
      } else if (currentSnapshotKey && inSnapshotDeps && indent === 6) {
        const sepIdx = trimmed.indexOf(': ');
        if (sepIdx > 0) {
          const depName = unquoteYaml(trimmed.slice(0, sepIdx));
          const rawVer = trimmed.slice(sepIdx + 2).trim();
          const depKey = resolvePnpmDepKey(depName, rawVer);
          snapshotDependencies.get(currentSnapshotKey)?.add(depKey);
        }
      }
    }
  }

  if (packageMap.size === 0) {
    throw new Error('No packages found in pnpm-lock.yaml.');
  }

  /** @type {Array<{ key: string; name: string; version: string; sha512: string }>} */
  const packages = [];
  for (const pkg of packageMap.values()) {
    if (!pkg.sha512) {
      throw new Error(`Missing resolution integrity hash for package "${pkg.key}" in pnpm-lock.yaml.`);
    }
    packages.push({ key: pkg.key, name: pkg.name, version: pkg.version, sha512: pkg.sha512 });
  }

  packages.sort((a, b) => compareLex(a.key, b.key));
  const rootDependencies = [...rootDeps].sort(compareLex);

  return { packages, rootDependencies, snapshotDependencies };
}

/**
 * Parses `scripts/vite/shipped-packages.json` and validates it is a non-empty array of strings.
 * @param {string} content
 * @returns {Set<string>}
 */
function parseShippedPackages(content) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw new Error(`Invalid JSON in shipped-packages.json: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('shipped-packages.json must be a non-empty JSON array of package names.');
  }
  /** @type {Set<string>} */
  const shipped = new Set();
  for (const item of parsed) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new Error('shipped-packages.json entries must be non-empty strings.');
    }
    shipped.add(item);
  }
  return shipped;
}

/**
 * Extracts `members = [...]` and `[workspace.package]` metadata from `crates/Cargo.toml`.
 * @param {string} content
 * @returns {{ members: string[]; version: string; license: string }}
 */
function parseCargoWorkspaceToml(content) {
  const membersMatch = /^\s*members\s*=\s*\[([^\]]*)\]/m.exec(content);
  if (!membersMatch) {
    throw new Error('crates/Cargo.toml is missing workspace members.');
  }
  const members = [...membersMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (members.length === 0) {
    throw new Error('crates/Cargo.toml has an empty workspace members list.');
  }

  let inWorkspacePkg = false;
  let version = '0.0.0';
  let license = 'AGPL-3.0-or-later';
  for (const line of content.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) {
      inWorkspacePkg = header[1].trim() === 'workspace.package';
      continue;
    }
    if (!inWorkspacePkg) continue;
    const verMatch = /^\s*version\s*=\s*"([^"]+)"/.exec(line);
    if (verMatch) version = verMatch[1];
    const licMatch = /^\s*license\s*=\s*"([^"]+)"/.exec(line);
    if (licMatch) license = licMatch[1];
  }

  return { members, version, license };
}

/**
 * Parses `crates/Cargo.lock` into an array of workspace package records.
 * @param {string} content
 * @returns {Array<{ name: string; version: string; dependencies: string[] }>}
 */
export function parseCargoLock(content) {
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new Error('crates/Cargo.lock is empty.');
  }

  /** @type {Array<{ name: string; version: string; dependencies: string[] }>} */
  const packages = [];
  /** @type {{ name: string; version: string; dependencies: string[] } | null} */
  let current = null;
  let inDeps = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;

    if (line === '[[package]]') {
      if (current) {
        if (!current.name || !current.version) {
          throw new Error('Malformed [[package]] block in crates/Cargo.lock.');
        }
        current.dependencies.sort(compareLex);
        packages.push(current);
      }
      current = { name: '', version: '', dependencies: [] };
      inDeps = false;
      continue;
    }

    if (!current) continue;

    if (inDeps) {
      if (line === ']') {
        inDeps = false;
        continue;
      }
      const depMatch = /^"([^"]+)"/.exec(line);
      if (depMatch) {
        current.dependencies.push(depMatch[1].split(' ')[0]);
      }
      continue;
    }

    const nameMatch = /^name\s*=\s*"([^"]+)"$/.exec(line);
    if (nameMatch) {
      current.name = nameMatch[1];
      continue;
    }
    const verMatch = /^version\s*=\s*"([^"]+)"$/.exec(line);
    if (verMatch) {
      current.version = verMatch[1];
      continue;
    }
    if (/^dependencies\s*=\s*\[$/.test(line)) {
      inDeps = true;
    }
  }

  if (current) {
    if (!current.name || !current.version) {
      throw new Error('Malformed [[package]] block in crates/Cargo.lock.');
    }
    current.dependencies.sort(compareLex);
    packages.push(current);
  }

  if (packages.length === 0) {
    throw new Error('No packages found in crates/Cargo.lock.');
  }

  packages.sort((a, b) => compareLex(a.name, b.name));
  return packages;
}

/**
 * Reads all `*.wasm.sha256` sidecar files in `wasmDir` and maps crate/module name to SHA-256 hex.
 * Fails closed on malformed sidecar files.
 * @param {string} wasmDir
 * @returns {Map<string, { sha256: string; fileName: string }>}
 */
function readWasmSha256Map(wasmDir) {
  if (!fs.existsSync(wasmDir)) {
    throw new Error(`WASM directory does not exist: ${wasmDir}`);
  }
  const files = fs
    .readdirSync(wasmDir)
    .filter((f) => f.endsWith('.wasm.sha256'))
    .sort(compareLex);

  /** @type {Map<string, { sha256: string; fileName: string }>} */
  const map = new Map();
  for (const file of files) {
    const content = fs.readFileSync(path.join(wasmDir, file), 'utf8').trim();
    const match = WASM_SHA256_LINE_RE.exec(content);
    if (!match) {
      throw new Error(`Malformed WASM checksum sidecar "${file}": ${content}`);
    }
    const [, sha256, fileName] = match;
    const moduleName = file.slice(0, -'.wasm.sha256'.length);
    if (fileName !== `${moduleName}.wasm`) {
      throw new Error(`Mismatched WASM filename in "${file}": expected "${moduleName}.wasm", got "${fileName}".`);
    }
    map.set(moduleName, { sha256, fileName });
  }
  return map;
}

/**
 * Derives a deterministic RFC 4122 UUIDv5-formatted `urn:uuid:...` from a canonical seed string.
 * @param {string} seed
 * @returns {string}
 */
function deterministicUrnUuid(seed) {
  const bytes = Buffer.from(crypto.createHash('sha256').update(seed, 'utf8').digest().subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Resolves the release commit SHA and ISO-8601 UTC timestamp from git history (never wall-clock time).
 * @param {string} rootDir
 * @param {string | undefined} commitOverride
 * @param {string | undefined} timestampOverride
 * @returns {{ commit: string; timestamp: string }}
 */
function resolveCommitMetadata(rootDir, commitOverride, timestampOverride) {
  const commit = commitOverride || execBinary('git', ['rev-parse', 'HEAD'], { cwd: rootDir }).trim();
  const rawTimestamp = timestampOverride || execBinary('git', ['show', '-s', '--format=%cI', 'HEAD'], { cwd: rootDir }).trim();
  const parsedDate = new Date(rawTimestamp);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error(`Invalid commit timestamp: "${rawTimestamp}"`);
  }
  return { commit, timestamp: parsedDate.toISOString() };
}

/**
 * Formats an SPDX license string into a CycloneDX 1.6 `licenses` array entry.
 * Single SPDX identifiers (e.g. `MIT`, `ISC`, `Apache-2.0`) become `{ license: { id } }`;
 * compound SPDX expressions (e.g. `MIT OR Apache-2.0`) become `{ expression }`.
 * @param {string} rawLicense
 * @returns {{ license: { id: string } } | { expression: string }}
 */
export function formatSpdxLicense(rawLicense) {
  const trimmed = typeof rawLicense === 'string' ? rawLicense.trim() : '';
  if (trimmed.length === 0) {
    throw new Error('SPDX license string must be non-empty.');
  }
  if (SINGLE_SPDX_ID_RE.test(trimmed)) {
    return { license: { id: trimmed } };
  }
  return { expression: trimmed };
}

/**
 * Extracts a non-empty license string from a parsed `package.json` object.
 * @param {unknown} pkgJson
 * @returns {string | undefined}
 */
function extractPackageLicense(pkgJson) {
  if (!pkgJson || typeof pkgJson !== 'object') return undefined;
  const record = /** @type {Record<string, unknown>} */ (pkgJson);
  if (typeof record.license === 'string') {
    const trimmed = record.license.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (record.license && typeof record.license === 'object') {
    const legacyType = /** @type {Record<string, unknown>} */ (record.license).type;
    if (typeof legacyType === 'string') {
      const trimmed = legacyType.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
  }
  return undefined;
}

/**
 * Reads sorted directory entries from `node_modules/.pnpm` if present.
 * @param {string} rootDir
 * @returns {{ storeDir: string; entrySet: Set<string>; sortedEntries: string[] }}
 */
function readPnpmStoreIndex(rootDir) {
  const storeDir = path.join(rootDir, 'node_modules', '.pnpm');
  if (!fs.existsSync(storeDir)) {
    return { storeDir, entrySet: new Set(), sortedEntries: [] };
  }
  const sortedEntries = fs.readdirSync(storeDir).sort(compareLex);
  return { storeDir, entrySet: new Set(sortedEntries), sortedEntries };
}

/**
 * Resolves the SPDX license string for an npm package from `node_modules/.pnpm`
 * using its exact `name@version` directory prefix.
 * Returns `undefined` when the package is not installed on the current OS or lacks a license field.
 * @param {{ storeDir: string; entrySet: Set<string>; sortedEntries: string[] }} pnpmStore
 * @param {string} name
 * @param {string} version
 * @returns {string | undefined}
 */
function resolvePnpmPackageLicense(pnpmStore, name, version) {
  if (pnpmStore.sortedEntries.length === 0) return undefined;
  const dirPrefix = `${name.replace(/\//g, '+')}@${version}`;
  const matchedEntry = pnpmStore.entrySet.has(dirPrefix)
    ? dirPrefix
    : pnpmStore.sortedEntries.find((entry) => entry.startsWith(`${dirPrefix}_`));
  if (!matchedEntry) return undefined;

  const pkgJsonPath = path.join(pnpmStore.storeDir, matchedEntry, 'node_modules', ...name.split('/'), 'package.json');
  if (!fs.existsSync(pkgJsonPath)) return undefined;

  const parsed = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  return extractPackageLicense(parsed);
}

/**
 * Resolves metadata for a package vendored inside Vite (currently `@rollup/plugin-commonjs`)
 * from `node_modules/vite/package.json` and `node_modules/vite/LICENSE.md`, matching
 * `scripts/vite/thirdPartyLicenses.ts`.
 * @param {string} rootDir
 * @param {string} packageName
 * @returns {{ version: string; license: string; bundledIn: string } | null}
 */
function resolveVendoredVitePackage(rootDir, packageName) {
  const viteDir = path.join(rootDir, 'node_modules', 'vite');
  const vitePkgPath = path.join(viteDir, 'package.json');
  if (!fs.existsSync(vitePkgPath)) return null;

  const vitePkg = JSON.parse(fs.readFileSync(vitePkgPath, 'utf8'));
  const rawVersion =
    vitePkg && vitePkg.devDependencies && typeof vitePkg.devDependencies[packageName] === 'string'
      ? vitePkg.devDependencies[packageName].trim().replace(/^[\^~]/, '')
      : '';
  if (!rawVersion) return null;

  const licenseFiles = fs
    .readdirSync(viteDir)
    .filter((entry) => /^licen[cs]e(\.md)?$/i.test(entry))
    .sort(compareLex);
  if (licenseFiles.length === 0) return null;

  const viteLicense = fs.readFileSync(path.join(viteDir, licenseFiles[0]), 'utf8').replace(/\r\n/g, '\n');
  const section = viteLicense
    .split(/\r?\n(?=## )/)
    .find((part) => part.startsWith('## ') && part.split(/\r?\n/)[0].includes(packageName));
  if (!section) return null;

  const licenseMatch = /^License:\s*(.+)$/m.exec(section);
  const license = licenseMatch ? licenseMatch[1].trim() : '';
  if (!license) return null;

  return {
    version: rawVersion,
    license,
    bundledIn: 'vite',
  };
}

/**
 * Sorts an array of CycloneDX properties lexicographically by `name` then `value`.
 * @param {Array<{ name: string; value: string }>} props
 * @returns {Array<{ name: string; value: string }>}
 */
function sortProperties(props) {
  return [...props].sort((a, b) => compareLex(a.name, b.name) || compareLex(a.value, b.value));
}

/**
 * Generates a deterministic CycloneDX 1.6 JSON SBOM document for QRCraftly.
 * @param {{
 *   rootDir?: string;
 *   manifestPath?: string;
 *   archivePath?: string;
 *   archiveSha256?: string;
 *   outputPath?: string;
 *   commit?: string;
 *   timestamp?: string;
 * }} [options]
 * @returns {{ bom: Record<string, unknown>; content: string; sha256: string; outputPath?: string }}
 */
export function generateSbom({
  rootDir = process.cwd(),
  manifestPath,
  archivePath,
  archiveSha256,
  outputPath,
  commit: commitOverride,
  timestamp: timestampOverride,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);

  const pkgJsonPath = path.join(resolvedRoot, 'package.json');
  const lockfilePath = path.join(resolvedRoot, 'pnpm-lock.yaml');
  const shippedPath = path.join(resolvedRoot, 'scripts', 'vite', 'shipped-packages.json');
  const cargoTomlPath = path.join(resolvedRoot, 'crates', 'Cargo.toml');
  const cargoLockPath = path.join(resolvedRoot, 'crates', 'Cargo.lock');
  const wasmDir = path.join(resolvedRoot, 'src', 'wasm');

  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  if (!pkg || typeof pkg.name !== 'string' || typeof pkg.version !== 'string') {
    throw new Error('package.json must contain string "name" and "version" fields.');
  }

  const { packages: npmPackages, rootDependencies, snapshotDependencies } = parsePnpmLockfile(
    fs.readFileSync(lockfilePath, 'utf8')
  );
  const shippedPackages = parseShippedPackages(fs.readFileSync(shippedPath, 'utf8'));
  const cargoWorkspace = parseCargoWorkspaceToml(fs.readFileSync(cargoTomlPath, 'utf8'));
  const cargoPackages = parseCargoLock(fs.readFileSync(cargoLockPath, 'utf8'));
  const wasmSha256Map = readWasmSha256Map(wasmDir);

  // Verify Cargo workspace member count matches Cargo.lock packages.
  if (cargoPackages.length !== cargoWorkspace.members.length) {
    throw new Error(
      `Cargo.lock package count (${cargoPackages.length}) does not match crates/Cargo.toml workspace members (${cargoWorkspace.members.length}).`
    );
  }

  // Parse MANIFEST.sha256 (required for linking shipped assets).
  const resolvedManifestPath = manifestPath ? path.resolve(manifestPath) : path.join(resolvedRoot, 'MANIFEST.sha256');
  if (!fs.existsSync(resolvedManifestPath)) {
    throw new Error(`Asset manifest does not exist: ${resolvedManifestPath}`);
  }
  const manifestRaw = fs.readFileSync(resolvedManifestPath, 'utf8');
  const manifestSha256 = crypto.createHash('sha256').update(manifestRaw, 'utf8').digest('hex');
  const parsedManifest = parseAssetManifest(manifestRaw);

  // Resolve release archive digest if provided.
  let resolvedArchiveSha256 = archiveSha256;
  let archiveFileName = `qrcraftly-v${pkg.version}.tar.gz`;
  if (archivePath) {
    const resolvedArchivePath = path.resolve(archivePath);
    if (!fs.existsSync(resolvedArchivePath)) {
      throw new Error(`Release archive does not exist: ${resolvedArchivePath}`);
    }
    archiveFileName = path.basename(resolvedArchivePath);
    resolvedArchiveSha256 = crypto.createHash('sha256').update(fs.readFileSync(resolvedArchivePath)).digest('hex');
  }
  if (resolvedArchiveSha256 !== undefined && !SHA256_HEX_RE.test(resolvedArchiveSha256)) {
    throw new Error(`Invalid archive SHA-256 digest: "${resolvedArchiveSha256}"`);
  }

  const { commit, timestamp } = resolveCommitMetadata(resolvedRoot, commitOverride, timestampOverride);

  const rootBomRef = buildNpmPurl(pkg.name, pkg.version);

  // Build npm components
  const pnpmStore = readPnpmStoreIndex(resolvedRoot);
  /** @type {Map<string, string>} */
  const npmKeyToBomRef = new Map();
  /** @type {Set<string>} */
  const resolvedNpmNames = new Set();
  /** @type {Array<Record<string, unknown>>} */
  const components = [];

  for (const npmPkg of npmPackages) {
    const purl = buildNpmPurl(npmPkg.name, npmPkg.version);
    const isShipped = shippedPackages.has(npmPkg.name);
    npmKeyToBomRef.set(npmPkg.key, purl);
    resolvedNpmNames.add(npmPkg.name);

    const rawLicense = resolvePnpmPackageLicense(pnpmStore, npmPkg.name, npmPkg.version);
    if (isShipped && (!npmPkg.version || !rawLicense)) {
      throw new Error(
        `Browser-shipped npm package "${npmPkg.key}" is missing a resolved version or SPDX license in node_modules/.pnpm.`
      );
    }

    components.push({
      type: 'library',
      'bom-ref': purl,
      name: npmPkg.name,
      version: npmPkg.version,
      scope: isShipped ? 'required' : 'excluded',
      ...(rawLicense ? { licenses: [formatSpdxLicense(rawLicense)] } : {}),
      hashes: [{ alg: 'SHA-512', content: npmPkg.sha512 }],
      purl,
      properties: sortProperties([
        { name: 'qrcraftly:ecosystem', value: 'npm' },
        { name: 'qrcraftly:scope', value: isShipped ? 'shipped' : 'dev' },
        { name: 'qrcraftly:shipped', value: isShipped ? 'true' : 'false' },
      ]),
    });
  }

  // Record any browser-shipped packages vendored inside build tools (present in
  // shipped-packages.json but not standalone entries in pnpm-lock.yaml, e.g. @rollup/plugin-commonjs).
  /** @type {Array<{ bomRef: string; bundledIn: string }>} */
  const vendoredComponents = [];
  for (const shippedName of [...shippedPackages].sort(compareLex)) {
    if (resolvedNpmNames.has(shippedName)) continue;
    const vendored =
      shippedName === VENDORED_COMMONJS_HELPERS ? resolveVendoredVitePackage(resolvedRoot, shippedName) : null;
    if (!vendored || !vendored.version || !vendored.license) {
      throw new Error(
        `Browser-shipped vendored npm package "${shippedName}" is missing a resolved version or SPDX license.`
      );
    }
    const purl = buildNpmPurl(shippedName, vendored.version);
    vendoredComponents.push({ bomRef: purl, bundledIn: vendored.bundledIn });
    components.push({
      type: 'library',
      'bom-ref': purl,
      name: shippedName,
      version: vendored.version,
      scope: 'required',
      licenses: [formatSpdxLicense(vendored.license)],
      purl,
      properties: sortProperties([
        { name: 'qrcraftly:bundled-in', value: vendored.bundledIn },
        { name: 'qrcraftly:ecosystem', value: 'npm' },
        { name: 'qrcraftly:scope', value: 'shipped' },
        { name: 'qrcraftly:shipped', value: 'true' },
        { name: 'qrcraftly:vendored', value: 'true' },
      ]),
    });
  }

  // Build first-party Rust workspace crate components
  /** @type {Map<string, string>} */
  const cargoNameToBomRef = new Map();
  for (const crate of cargoPackages) {
    const purl = `pkg:cargo/${encodeURIComponent(crate.name)}@${encodeURIComponent(crate.version)}`;
    cargoNameToBomRef.set(crate.name, purl);

    const wasmEntry = wasmSha256Map.get(crate.name);
    /** @type {Array<{ name: string; value: string }>} */
    const props = [
      { name: 'qrcraftly:ecosystem', value: 'cargo' },
      { name: 'qrcraftly:first-party', value: 'true' },
      { name: 'qrcraftly:shipped', value: wasmEntry ? 'true' : 'false' },
    ];
    if (wasmEntry) {
      props.push({ name: 'qrcraftly:wasm-artifact', value: `src/wasm/${wasmEntry.fileName}` });
      props.push({ name: 'qrcraftly:wasm-sha256', value: wasmEntry.sha256 });
    }

    /** @type {Record<string, unknown>} */
    const component = {
      type: 'library',
      'bom-ref': purl,
      name: crate.name,
      version: crate.version,
      scope: 'required',
      licenses: [{ license: { id: cargoWorkspace.license } }],
      purl,
      properties: sortProperties(props),
    };
    if (wasmEntry) {
      component.hashes = [{ alg: 'SHA-256', content: wasmEntry.sha256 }];
    }
    components.push(component);
  }

  // Build shipped static file components from MANIFEST.sha256
  const manifestEntries = [...parsedManifest.byRelativePath.entries()].sort((a, b) => compareLex(a[0], b[0]));
  for (const [relativePath, sha256] of manifestEntries) {
    const bomRef = `file:${relativePath}`;
    components.push({
      type: 'file',
      'bom-ref': bomRef,
      name: relativePath,
      scope: 'required',
      hashes: [{ alg: 'SHA-256', content: sha256 }],
      properties: sortProperties([
        { name: 'qrcraftly:ecosystem', value: 'asset' },
        { name: 'qrcraftly:manifest', value: 'MANIFEST.sha256' },
      ]),
    });
  }

  // Sort all components deterministically by bom-ref
  components.sort((a, b) => compareLex(String(a['bom-ref']), String(b['bom-ref'])));

  // Build CycloneDX dependency graph
  /** @type {Array<{ ref: string; dependsOn: string[] }>} */
  const dependencies = [];

  /** @type {Map<string, string[]>} */
  const vendoredByParent = new Map();
  /** @type {Set<string>} */
  const matchedVendoredParents = new Set();
  for (const vendored of vendoredComponents) {
    const refs = vendoredByParent.get(vendored.bundledIn) ?? [];
    refs.push(vendored.bomRef);
    vendoredByParent.set(vendored.bundledIn, refs);
  }
  for (const npmPkg of npmPackages) {
    if (npmKeyToBomRef.has(npmPkg.key) && vendoredByParent.has(npmPkg.name)) {
      matchedVendoredParents.add(npmPkg.name);
    }
  }

  const rootDependsOn = new Set();
  for (const depKey of rootDependencies) {
    const depRef = npmKeyToBomRef.get(depKey);
    if (depRef) rootDependsOn.add(depRef);
  }
  for (const crateRef of cargoNameToBomRef.values()) {
    rootDependsOn.add(crateRef);
  }
  for (const vendored of vendoredComponents) {
    if (!matchedVendoredParents.has(vendored.bundledIn)) {
      rootDependsOn.add(vendored.bomRef);
    }
  }
  dependencies.push({
    ref: rootBomRef,
    dependsOn: [...rootDependsOn].sort(compareLex),
  });

  for (const npmPkg of npmPackages) {
    const ref = npmKeyToBomRef.get(npmPkg.key);
    if (!ref) continue;
    const rawDeps = snapshotDependencies.get(npmPkg.key) ?? new Set();
    const extraVendored = vendoredByParent.get(npmPkg.name) ?? [];
    const resolvedDeps = [
      ...[...rawDeps]
        .map((depKey) => npmKeyToBomRef.get(depKey))
        .filter((depRef) => typeof depRef === 'string'),
      ...extraVendored,
    ].sort(compareLex);
    dependencies.push({ ref, dependsOn: [...new Set(resolvedDeps)] });
  }

  for (const vendored of vendoredComponents) {
    dependencies.push({ ref: vendored.bomRef, dependsOn: [] });
  }

  for (const crate of cargoPackages) {
    const ref = cargoNameToBomRef.get(crate.name);
    if (!ref) continue;
    const resolvedDeps = crate.dependencies
      .map((depName) => cargoNameToBomRef.get(depName))
      .filter((depRef) => typeof depRef === 'string')
      .sort(compareLex);
    dependencies.push({ ref, dependsOn: [...new Set(resolvedDeps)] });
  }

  dependencies.sort((a, b) => compareLex(a.ref, b.ref));

  // Build metadata.component
  /** @type {Array<{ name: string; value: string }>} */
  const metadataProps = [
    { name: 'qrcraftly:archive-filename', value: archiveFileName },
    { name: 'qrcraftly:commit', value: commit },
    { name: 'qrcraftly:manifest-file-count', value: String(manifestEntries.length) },
    { name: 'qrcraftly:manifest-sha256', value: manifestSha256 },
  ];
  if (resolvedArchiveSha256) {
    metadataProps.push({ name: 'qrcraftly:archive-sha256', value: resolvedArchiveSha256 });
  }

  /** @type {Array<{ type: string; url: string }>} */
  const externalReferences = [];
  if (typeof pkg.homepage === 'string' && pkg.homepage.length > 0) {
    externalReferences.push({ type: 'website', url: pkg.homepage });
  }
  if (pkg.repository && typeof pkg.repository.url === 'string' && pkg.repository.url.length > 0) {
    externalReferences.push({ type: 'vcs', url: pkg.repository.url });
  }
  if (pkg.bugs && typeof pkg.bugs.url === 'string' && pkg.bugs.url.length > 0) {
    externalReferences.push({ type: 'issue-tracker', url: pkg.bugs.url });
  }
  externalReferences.sort((a, b) => compareLex(a.type, b.type) || compareLex(a.url, b.url));

  /** @type {Record<string, unknown>} */
  const metadataComponent = {
    type: 'application',
    'bom-ref': rootBomRef,
    name: pkg.name,
    version: pkg.version,
    ...(typeof pkg.description === 'string' ? { description: pkg.description } : {}),
    ...(typeof pkg.license === 'string' ? { licenses: [{ license: { id: pkg.license } }] } : {}),
    purl: rootBomRef,
    ...(resolvedArchiveSha256 ? { hashes: [{ alg: 'SHA-256', content: resolvedArchiveSha256 }] } : {}),
    ...(externalReferences.length > 0 ? { externalReferences } : {}),
    properties: sortProperties(metadataProps),
  };

  const serialSeed = [
    'qrcraftly-cdx-1.6',
    pkg.name,
    pkg.version,
    commit,
    manifestSha256,
    resolvedArchiveSha256 ?? '',
  ].join('|');

  const bom = {
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: deterministicUrnUuid(serialSeed),
    version: 1,
    metadata: {
      timestamp,
      tools: {
        components: [
          {
            type: 'application',
            name: 'qrcraftly-generate-sbom',
            version: pkg.version,
          },
        ],
      },
      component: metadataComponent,
    },
    components,
    dependencies,
  };

  const content = JSON.stringify(bom, null, 2) + '\n';
  const sha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex');

  if (outputPath) {
    const resolvedOutput = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
    fs.writeFileSync(resolvedOutput, content, 'utf8');
    return { bom, content, sha256, outputPath: resolvedOutput };
  }

  return { bom, content, sha256 };
}

/**
 * Parses CLI flags for `scripts/ci/generate_sbom.js`.
 * @param {string[]} argv
 * @returns {{
 *   rootDir: string;
 *   manifestPath?: string;
 *   archivePath?: string;
 *   archiveSha256?: string;
 *   outputPath?: string;
 *   commit?: string;
 *   timestamp?: string;
 * }}
 */
function parseCliArgs(argv) {
  /** @type {{
   *   rootDir: string;
   *   manifestPath?: string;
   *   archivePath?: string;
   *   archiveSha256?: string;
   *   outputPath?: string;
   *   commit?: string;
   *   timestamp?: string;
   * }} */
  const opts = { rootDir: process.cwd() };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root' && i + 1 < argv.length) {
      opts.rootDir = argv[++i];
    } else if (arg === '--manifest' && i + 1 < argv.length) {
      opts.manifestPath = argv[++i];
    } else if (arg === '--archive' && i + 1 < argv.length) {
      opts.archivePath = argv[++i];
    } else if (arg === '--archive-sha256' && i + 1 < argv.length) {
      opts.archiveSha256 = argv[++i];
    } else if (arg === '--output' && i + 1 < argv.length) {
      opts.outputPath = argv[++i];
    } else if (arg === '--commit' && i + 1 < argv.length) {
      opts.commit = argv[++i];
    } else if (arg === '--timestamp' && i + 1 < argv.length) {
      opts.timestamp = argv[++i];
    } else {
      throw new Error(`Unknown or incomplete CLI argument: ${arg}`);
    }
  }

  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const args = parseCliArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(path.resolve(args.rootDir), 'package.json'), 'utf8'));
  const outputPath = args.outputPath || path.join(path.resolve(args.rootDir), `qrcraftly-v${pkg.version}.cdx.json`);
  const result = generateSbom({ ...args, outputPath });
  const components = Array.isArray(result.bom.components) ? result.bom.components.length : 0;
  console.log(`Wrote ${result.outputPath} (${components} components, sha256=${result.sha256}).`);
}
