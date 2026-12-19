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

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildLlmsTxt,
  buildSecurityTxt,
  DEVELOPER_DOCS,
  formatSecurityTxtExpires,
  generateDiscoveryFiles,
} from '../scripts/generate_discovery_files';
import { auxiliaryRegistry, contentRegistry } from '../src/data/contentRegistry';
import { guides } from '../src/data/guides';
import { getRepositoryBlobUrl, getRepositoryDiscussionsUrl, REPOSITORY_URL } from '../src/data/repository';
import { execBinary } from './utils/execHelper';

const repoRoot = join(import.meta.dirname, '..');
const scriptPath = join(repoRoot, 'scripts/generate_discovery_files.ts');
const registerUrl = pathToFileURL(join(repoRoot, 'scripts/utils/register-ts.js')).href;

describe('generate_discovery_files', () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'discovery-files-'));
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  describe('security.txt (RFC 9116)', () => {
    it('formats a deterministic RFC 3339 UTC expiration 180 days after the build date', () => {
      const fixedDate = new Date('2026-06-01T12:34:56.789Z');
      expect(formatSecurityTxtExpires(fixedDate)).toBe('2026-11-28T12:34:56Z');
    });

    it('emits deterministic RFC 9116 fields for a given build date and domain', () => {
      const fixedDate = new Date('2026-06-01T00:00:00Z');
      const output = buildSecurityTxt({ buildDate: fixedDate, domain: 'https://qrcraftly.com/' });

      expect(output).toBe(
        [
          'Contact: mailto:fpderuiter+qrcraftly@gmail.com',
          'Expires: 2026-11-28T00:00:00Z',
          'Preferred-Languages: en',
          'Canonical: https://qrcraftly.com/.well-known/security.txt',
          `Policy: ${REPOSITORY_URL}/blob/main/docs/SECURITY.md`,
          '',
        ].join('\n'),
      );
    });

    it('defaults to an Expires timestamp in the future', () => {
      const output = buildSecurityTxt();
      const match = /^Expires:\s+(\S+)$/m.exec(output);
      expect(match).not.toBeNull();
      const expiresDate = new Date(match ? match[1] : '');
      expect(Number.isNaN(expiresDate.getTime())).toBe(false);
      expect(expiresDate.getTime()).toBeGreaterThan(Date.now());
    });
  });

  describe('llms.txt', () => {
    it('synchronizes project summary, AGPL-3.0 license, repository links, tools, auxiliary routes, guides, and developer docs', () => {
      const output = buildLlmsTxt({ domain: 'https://qrcraftly.com' });

      expect(output).toContain('# QRCraftly');
      expect(output).toContain('AGPL-3.0-or-later');
      expect(output).toContain('https://www.gnu.org/licenses/agpl-3.0.html');
      expect(output).toContain(REPOSITORY_URL);
      expect(output).toContain(`- Discussions: ${getRepositoryDiscussionsUrl()}`);
      expect(output).toContain(`- Releases: ${REPOSITORY_URL}/releases`);
      expect(output).toContain('https://qrcraftly.com/.well-known/security.txt');
      expect(output).toContain('100% client-side execution');

      for (const entry of Object.values(contentRegistry)) {
        const expectedUrl = entry.id === 'index' ? 'https://qrcraftly.com' : `https://qrcraftly.com/${entry.id}`;
        expect(output).toContain(`(${expectedUrl})`);
      }

      const toolsSection = output.slice(output.indexOf('## Tools'), output.indexOf('## Project & Trust'));
      const projectSection = output.slice(output.indexOf('## Project & Trust'), output.indexOf('## Guides'));
      const docsSection = output.slice(output.indexOf('## Developer & Architecture Docs'));

      expect(toolsSection).toContain('(https://qrcraftly.com/file-transfer/receive)');
      expect(projectSection).toContain('(https://qrcraftly.com/acknowledgements)');
      expect(projectSection).toContain('(https://qrcraftly.com/support)');
      expect(projectSection).toContain('(https://qrcraftly.com/videos)');

      const expectedDocs = [
        'docs/public/SELF_HOSTING.md',
        'docs/RUST.md',
        'crates/README.md',
        'docs/public/INTEGRATION.md',
        'docs/optical-transfer/README.md',
        'CONTRIBUTING.md',
      ];
      expect(DEVELOPER_DOCS.map((doc) => doc.subpath)).toEqual(expectedDocs);

      for (const subpath of expectedDocs) {
        expect(docsSection).toContain(`(${getRepositoryBlobUrl(subpath)})`);
      }

      for (const guide of guides) {
        expect(output).toContain(`(https://qrcraftly.com/guides/${guide.slug})`);
      }
    });

    it('excludes underscore-prefixed internal routes and never duplicates guide URLs', () => {
      const output = buildLlmsTxt({ domain: 'https://qrcraftly.com' });

      expect(output).not.toContain('_error');
      for (const entry of Object.values(auxiliaryRegistry)) {
        if (entry.id.startsWith('_')) {
          expect(output).not.toContain(`https://qrcraftly.com/${entry.id}`);
        }
      }

      const guidesIndexMatches = output.match(/\(https:\/\/qrcraftly\.com\/guides\)/g) ?? [];
      expect(guidesIndexMatches).toHaveLength(1);

      for (const guide of guides) {
        const target = `(https://qrcraftly.com/guides/${guide.slug})`;
        const occurrences = output.split(target).length - 1;
        expect(occurrences).toBe(1);
      }
    });

    it('references only repository doc paths that exist on disk', () => {
      const output = buildLlmsTxt({ domain: 'https://qrcraftly.com' });
      const blobPrefix = `${REPOSITORY_URL}/blob/main/`;
      const blobUrlPattern = new RegExp(`${blobPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^)\\s]+)`, 'g');
      const referencedPaths = Array.from(output.matchAll(blobUrlPattern), (match) => match[1]);

      expect(referencedPaths.length).toBeGreaterThanOrEqual(DEVELOPER_DOCS.length);
      for (const docPath of referencedPaths) {
        expect(existsSync(join(repoRoot, docPath)), `Expected repository doc to exist: ${docPath}`).toBe(true);
      }
    });
  });

  describe('file emission', () => {
    it('writes llms.txt and .well-known/security.txt into an isolated output directory', () => {
      const outDir = join(tempDir, 'direct');
      const fixedDate = new Date('2026-07-15T08:00:00Z');
      const { llmsPath, securityTxtPath } = generateDiscoveryFiles({
        distDir: outDir,
        buildDate: fixedDate,
        domain: 'https://qrcraftly.com',
      });

      expect(existsSync(llmsPath)).toBe(true);
      expect(existsSync(securityTxtPath)).toBe(true);
      expect(readFileSync(securityTxtPath, 'utf8')).toContain('Expires: 2027-01-11T08:00:00Z');
      expect(readFileSync(llmsPath, 'utf8')).toContain(REPOSITORY_URL);
    });

    it('executes under plain Node with the TS registration hook using DISCOVERY_DIST_DIR', () => {
      const cliDir = join(tempDir, 'cli');
      execBinary(process.execPath, ['--import', registerUrl, scriptPath], {
        env: {
          ...process.env,
          VITE_DOMAIN: 'https://qrcraftly.com',
          NODE_ENV: 'production',
          DISCOVERY_DIST_DIR: cliDir,
        },
      });

      const llmsFile = join(cliDir, 'llms.txt');
      const securityFile = join(cliDir, '.well-known', 'security.txt');
      expect(existsSync(llmsFile)).toBe(true);
      expect(existsSync(securityFile)).toBe(true);

      const securityContent = readFileSync(securityFile, 'utf8');
      expect(securityContent).toContain('Contact: mailto:fpderuiter+qrcraftly@gmail.com');
      expect(securityContent).toContain('Canonical: https://qrcraftly.com/.well-known/security.txt');
    }, 30000);
  });
});
