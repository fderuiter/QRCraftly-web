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

import fs from 'fs';
import path from 'path';
import { loadEnv } from 'vite';

let env: Record<string, string> = {};
try {
  const mode = process.env.NODE_ENV || 'production';
  env = loadEnv(mode, process.cwd(), '');
} catch (error) {
  // fail-open-audit: allow -- falls back to process.env.VITE_DOMAIN or default domain when Vite loadEnv fails.
  console.warn('[Discovery] Failed to load env via Vite loadEnv:', error);
}

// Dynamically set process.env.VITE_DOMAIN so it is visible globally to all imported modules
const resolvedDomain = (env.VITE_DOMAIN || process.env.VITE_DOMAIN || 'https://qrcraftly.com').replace(/\/+$/, '');
process.env.VITE_DOMAIN = resolvedDomain;

const { auxiliaryRegistry, contentRegistry, SchemaType } = await import('../src/data/contentRegistry');
const { guides } = await import('../src/data/guides');
const { REPOSITORY_URL, getRepositoryBlobUrl, getRepositoryDiscussionsUrl } = await import('../src/data/repository');

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
// Tests point DISCOVERY_DIST_DIR at a temp folder so they never touch a real build.
const DIST_DIR = process.env.DISCOVERY_DIST_DIR
  ? path.resolve(process.env.DISCOVERY_DIST_DIR)
  : path.resolve(import.meta.dirname, '../dist/client');

const SECURITY_CONTACT = 'mailto:fpderuiter+qrcraftly@gmail.com';
const SECURITY_POLICY_URL = `${REPOSITORY_URL}/blob/main/docs/SECURITY.md`;
const AGPL_LICENSE_URL = 'https://www.gnu.org/licenses/agpl-3.0.html';
const SECURITY_EXPIRY_DAYS = 180;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface DeveloperDocEntry {
  readonly title: string;
  readonly subpath: string;
  readonly description: string;
}

const AUXILIARY_TOOL_IDS = new Set(['file-transfer/receive']);

/**
 * Curated manifest of public repository documentation linked in `/llms.txt`.
 */
export const DEVELOPER_DOCS: readonly DeveloperDocEntry[] = [
  {
    title: 'Self-Hosting Guide',
    subpath: 'docs/public/SELF_HOSTING.md',
    description:
      'Deploy QRCraftly from a verified GitHub Release or from source on Nginx, Caddy, Cloudflare, or air-gapped intranets.',
  },
  {
    title: 'Rust & WebAssembly Architecture',
    subpath: 'docs/RUST.md',
    description:
      'How QRCraftly compiles its in-house Rust compute kernels to WebAssembly and verifies committed .wasm artifacts.',
  },
  {
    title: 'Rust Workspace Overview',
    subpath: 'crates/README.md',
    description: 'Layout and verification workflow for the in-house Rust crates compiled to wasm32-unknown-unknown.',
  },
  {
    title: 'Developer Integration & Architecture Manual',
    subpath: 'docs/public/INTEGRATION.md',
    description:
      'Deep module boundaries, TypeScript integration recipes, Web Worker contracts, exports, and optical transfer packages.',
  },
  {
    title: 'Optical Transfer Design',
    subpath: 'docs/optical-transfer/README.md',
    description: 'Architecture, protocol, and evidence rules for air-gapped screen-to-camera file transfer.',
  },
  {
    title: 'Contributing Guide',
    subpath: 'CONTRIBUTING.md',
    description: 'Local setup, branching, testing, and pull request workflow for contributing to QRCraftly.',
  },
];

interface PackageMetadata {
  name?: string;
  version?: string;
  description?: string;
  license?: string;
  bugs?: { url?: string };
}

function readPackageMetadata(): PackageMetadata {
  const raw = fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8');
  return JSON.parse(raw) as PackageMetadata;
}

function normalizeBaseDomain(domain: string): string {
  return domain.replace(/\/+$/, '');
}

function resolveRouteUrl(domain: string, id: string): string {
  const base = normalizeBaseDomain(domain);
  if (id === 'index' || id === '' || id === '/') return base;
  const cleanId = id.startsWith('/') ? id : `/${id}`;
  return `${base}${cleanId}`;
}

/**
 * Resolves the default build date for RFC 9116 `security.txt` expiration. Honors `SOURCE_DATE_EPOCH`
 * (integer epoch seconds) when set, and otherwise truncates the current UTC timestamp to midnight
 * (`YYYY-MM-DDT00:00:00Z`) so consecutive builds on the same day emit byte-identical output.
 * @returns Deterministic default build date.
 */
function resolveDefaultBuildDate(): Date {
  const epochRaw = process.env.SOURCE_DATE_EPOCH?.trim();
  if (epochRaw && /^\d+$/.test(epochRaw)) {
    return new Date(Number(epochRaw) * 1000);
  }
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Formats an RFC 3339 UTC expiration timestamp `days` after `buildDate` for RFC 9116 `security.txt`.
 * @param buildDate - Reference build timestamp.
 * @param days - Number of days until expiration (defaults to 180).
 * @returns UTC timestamp in `YYYY-MM-DDTHH:MM:SSZ` format.
 */
export function formatSecurityTxtExpires(
  buildDate: Date = resolveDefaultBuildDate(),
  days: number = SECURITY_EXPIRY_DAYS,
): string {
  const expiresAt = new Date(buildDate.getTime() + days * MS_PER_DAY);
  return expiresAt.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Builds the RFC 9116 `/.well-known/security.txt` payload.
 * @param options - Optional build date and canonical domain overrides.
 * @returns Plain-text RFC 9116 security.txt content with LF line endings.
 */
export function buildSecurityTxt({
  buildDate = resolveDefaultBuildDate(),
  domain = resolvedDomain,
}: {
  buildDate?: Date;
  domain?: string;
} = {}): string {
  const canonicalUrl = `${normalizeBaseDomain(domain)}/.well-known/security.txt`;
  const expires = formatSecurityTxtExpires(buildDate, SECURITY_EXPIRY_DAYS);

  return [
    `Contact: ${SECURITY_CONTACT}`,
    `Expires: ${expires}`,
    'Preferred-Languages: en',
    `Canonical: ${canonicalUrl}`,
    `Policy: ${SECURITY_POLICY_URL}`,
    '',
  ].join('\n');
}

/**
 * Builds the `/llms.txt` discovery document from `contentRegistry`, `auxiliaryRegistry`, `guides`, `repository`, and `package.json`.
 * @param options - Optional canonical domain override.
 * @returns Structured Markdown plain-text content with LF line endings.
 */
export function buildLlmsTxt({ domain = resolvedDomain }: { domain?: string } = {}): string {
  const baseDomain = normalizeBaseDomain(domain);
  const pkg = readPackageMetadata();
  const version = pkg.version || '0.0.0';
  const description =
    pkg.description ||
    'Privacy-first, offline-capable React web app powered by Rust and WebAssembly for QR code generation, QR scanning, and optical file transfer.';
  const licenseId = pkg.license || 'AGPL-3.0-or-later';
  const issuesUrl = pkg.bugs?.url || `${REPOSITORY_URL}/issues`;
  const discussionsUrl = getRepositoryDiscussionsUrl();
  const releasesUrl = `${REPOSITORY_URL}/releases`;

  const allEntries = Object.values(contentRegistry);
  const liveAuxiliaryEntries = Object.values(auxiliaryRegistry).filter(
    (entry) => !entry.id.startsWith('_') && entry.id !== 'guides' && !entry.id.startsWith('guides/'),
  );
  const auxiliaryToolEntries = liveAuxiliaryEntries.filter((entry) => AUXILIARY_TOOL_IDS.has(entry.id));
  const auxiliaryProjectEntries = liveAuxiliaryEntries.filter((entry) => !AUXILIARY_TOOL_IDS.has(entry.id));

  const toolEntries = [
    ...allEntries.filter((entry) => entry.schemaType !== SchemaType.AboutPage),
    ...auxiliaryToolEntries,
  ].sort((a, b) => {
    if (a.id === 'index') return -1;
    if (b.id === 'index') return 1;
    return a.id.localeCompare(b.id);
  });
  const projectEntries = [
    ...allEntries.filter((entry) => entry.schemaType === SchemaType.AboutPage),
    ...auxiliaryProjectEntries,
  ].sort((a, b) => a.id.localeCompare(b.id));

  const lines: string[] = [
    '# QRCraftly',
    '',
    `> ${description}`,
    '',
    `- Website: ${baseDomain}`,
    `- Version: ${version}`,
    `- License: GNU Affero General Public License v3.0 (${licenseId}) — ${AGPL_LICENSE_URL}`,
    `- Source Code: ${REPOSITORY_URL}`,
    `- Discussions: ${discussionsUrl}`,
    `- Releases: ${releasesUrl}`,
    `- Issue Tracker: ${issuesUrl}`,
    `- Security Policy: ${SECURITY_POLICY_URL}`,
    `- Security Metadata: ${baseDomain}/.well-known/security.txt`,
    '',
    '## Privacy & Architecture',
    '',
    '- 100% client-side execution: QR generation, scanning, scannability checks, bulk CSV/XLSX batching, and optical file transfer run locally in the browser using TypeScript, Rust, and WebAssembly.',
    '- Static QR codes only: encoded payloads live directly inside the QR matrix with no redirect servers, no accounts, and no expiration.',
    '- Zero tracking and no ads: no analytics, no telemetry, no third-party scripts, and offline-capable Progressive Web App support.',
    '',
    '## Tools',
    '',
    ...toolEntries.map((entry) => `- [${entry.name}](${resolveRouteUrl(baseDomain, entry.id)}): ${entry.description}`),
    '',
    '## Project & Trust',
    '',
    ...projectEntries.map((entry) => `- [${entry.name}](${resolveRouteUrl(baseDomain, entry.id)}): ${entry.description}`),
    '',
    '## Guides',
    '',
    `- [QR Code Guides](${baseDomain}/guides): Plain-language guides on QR code reliability, printing, security, and developer integration.`,
    ...guides.map((guide) => `- [${guide.title}](${baseDomain}/guides/${guide.slug}): ${guide.description}`),
    '',
    '## Developer & Architecture Docs',
    '',
    ...DEVELOPER_DOCS.map((doc) => `- [${doc.title}](${getRepositoryBlobUrl(doc.subpath)}): ${doc.description}`),
    '',
  ];

  return lines.join('\n');
}

/**
 * Generates `llms.txt` and `.well-known/security.txt` inside the target build output directory.
 * @param options - Optional output directory, build date, and canonical domain overrides.
 * @returns Paths to the written discovery files.
 */
export function generateDiscoveryFiles({
  distDir = DIST_DIR,
  buildDate = resolveDefaultBuildDate(),
  domain = resolvedDomain,
}: {
  distDir?: string;
  buildDate?: Date;
  domain?: string;
} = {}): { llmsPath: string; securityTxtPath: string } {
  fs.mkdirSync(distDir, { recursive: true });
  const wellKnownDir = path.join(distDir, '.well-known');
  fs.mkdirSync(wellKnownDir, { recursive: true });

  const llmsPath = path.join(distDir, 'llms.txt');
  const securityTxtPath = path.join(wellKnownDir, 'security.txt');

  fs.writeFileSync(llmsPath, buildLlmsTxt({ domain }), 'utf8');
  fs.writeFileSync(securityTxtPath, buildSecurityTxt({ buildDate, domain }), 'utf8');

  console.log(`[Discovery] Generated ${llmsPath} and ${securityTxtPath}.`);
  return { llmsPath, securityTxtPath };
}

// Only execute if run directly
const isMain = process.argv[1] ? path.resolve(process.argv[1]) === path.resolve(import.meta.filename) : false;

if (isMain) {
  generateDiscoveryFiles();
}
