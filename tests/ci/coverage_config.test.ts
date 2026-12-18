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
 * Guards the Vitest coverage configuration in `vite.config.ts` and the layer floors in
 * `scripts/ci/coverage_thresholds.json` so security/privacy boundary modules and future
 * shipped `src/` directories cannot silently drop out of coverage collection.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import viteConfig from '../../vite.config';
import { buildSummary, globToRegExp } from '../../scripts/ci/coverage_summary.js';

const ROOT = path.resolve(__dirname, '../..');
const THRESHOLDS_PATH = path.join(ROOT, 'scripts', 'ci', 'coverage_thresholds.json');

interface CoverageThresholdsFile {
  [key: string]: number | Record<string, number>;
}

const THRESHOLDS: CoverageThresholdsFile = JSON.parse(fs.readFileSync(THRESHOLDS_PATH, 'utf8'));

function resolveCoverageConfig(shardRun?: string) {
  const previousShard = process.env.VITEST_SHARD_RUN;
  if (shardRun === undefined) delete process.env.VITEST_SHARD_RUN;
  else process.env.VITEST_SHARD_RUN = shardRun;

  try {
    const resolved = typeof viteConfig === 'function' ? viteConfig({ command: 'serve', mode: 'test' }) : viteConfig;
    const coverage = resolved.test?.coverage;
    if (!coverage) throw new Error('Expected test.coverage to be configured in vite.config.ts');
    return coverage;
  } finally {
    if (previousShard === undefined) delete process.env.VITEST_SHARD_RUN;
    else process.env.VITEST_SHARD_RUN = previousShard;
  }
}

function collectSrcFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const relativePath = `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...collectSrcFiles(relativePath));
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) found.push(relativePath);
  }
  return found;
}

function isInCoverageScope(file: string, include: string[], exclude: string[]): boolean {
  return include.some((glob) => path.matchesGlob(file, glob)) && !exclude.some((glob) => path.matchesGlob(file, glob));
}

describe('Vitest coverage configuration', () => {
  const coverage = resolveCoverageConfig();
  const include = coverage.include ?? [];
  const exclude = coverage.exclude ?? [];

  it('includes security, privacy, layout, context, and registry modules in coverage scope', () => {
    const requiredModules = [
      'src/layouts/Head.tsx',
      'src/layouts/LayoutDefault.tsx',
      'src/context/QRContext.tsx',
      'src/context/ThemeContext.tsx',
      'src/registry.tsx',
    ];

    for (const file of requiredModules) {
      expect(fs.existsSync(path.join(ROOT, file)), `${file} must exist on disk`).toBe(true);
      expect(isInCoverageScope(file, include, exclude), `${file} must match test.coverage.include and not be excluded`).toBe(true);
    }
  });

  it('automatically includes future top-level src directories while excluding non-shipped files', () => {
    expect(isInCoverageScope('src/future-boundary/guard.ts', include, exclude)).toBe(true);
    expect(isInCoverageScope('src/future-boundary/View.tsx', include, exclude)).toBe(true);

    expect(isInCoverageScope('src/layouts/Head.test.tsx', include, exclude)).toBe(false);
    expect(isInCoverageScope('src/context/QRContext.test.tsx', include, exclude)).toBe(false);
    expect(isInCoverageScope('src/packages/qr-encode/encode.bench.ts', include, exclude)).toBe(false);
    expect(isInCoverageScope('src/packages/core/tests/helper.ts', include, exclude)).toBe(false);
    expect(isInCoverageScope('src/vite-env.d.ts', include, exclude)).toBe(false);
  });

  it('maps every layer key in coverage_thresholds.json to active shipped source files in coverage scope', () => {
    const srcFiles = collectSrcFiles('src');
    const shippedInScope = srcFiles.filter((file) => isInCoverageScope(file, include, exclude));
    const layerEntries = Object.entries(THRESHOLDS).filter(
      (entry): entry is [string, Record<string, number>] => typeof entry[1] === 'object' && entry[1] !== null,
    );

    expect(layerEntries.length).toBeGreaterThan(0);

    for (const [layerGlob, floors] of layerEntries) {
      const matcher = globToRegExp(layerGlob);
      const matchedBySummary = shippedInScope.filter((file) => matcher.test(file));
      const matchedByGlob = shippedInScope.filter((file) => path.matchesGlob(file, layerGlob));

      expect(matchedBySummary.length, `Layer '${layerGlob}' matched no active files via coverage_summary.js`).toBeGreaterThan(0);
      expect(matchedByGlob.length, `Layer '${layerGlob}' matched no active files via path.matchesGlob`).toBeGreaterThan(0);
      expect(Object.keys(floors).sort()).toEqual(['branches', 'functions', 'lines', 'statements']);
    }
  });

  it('defines dedicated floors for src/layouts/** and src/context/**', () => {
    expect(THRESHOLDS['src/layouts/**']).toEqual(
      expect.objectContaining({
        statements: expect.any(Number),
        branches: expect.any(Number),
        functions: expect.any(Number),
        lines: expect.any(Number),
      }),
    );
    expect(THRESHOLDS['src/context/**']).toEqual(
      expect.objectContaining({
        statements: expect.any(Number),
        branches: expect.any(Number),
        functions: expect.any(Number),
        lines: expect.any(Number),
      }),
    );
  });

  it('disables thresholds during sharded runs and enables them on merged runs', () => {
    const shardCoverage = resolveCoverageConfig('true');
    expect(shardCoverage.thresholds).toEqual({});

    const mergedCoverage = resolveCoverageConfig('false');
    expect(mergedCoverage.thresholds).toEqual(THRESHOLDS);
  });

  it('renders layouts and context rows in coverage_summary.js and reports uncovered lines for changed files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coverage-config-'));
    try {
      const coverageDir = path.join(tmp, 'coverage');
      fs.mkdirSync(coverageDir);
      const headFile = path.join(tmp, 'src', 'layouts', 'Head.tsx');
      const qrContextFile = path.join(tmp, 'src', 'context', 'QRContext.tsx');

      const makeMetric = (covered: number, total: number) => ({
        covered,
        total,
        skipped: 0,
        pct: total === 0 ? 100 : Math.round((covered / total) * 10000) / 100,
      });

      fs.writeFileSync(
        path.join(coverageDir, 'coverage-summary.json'),
        JSON.stringify({
          total: {
            lines: makeMetric(95, 100),
            statements: makeMetric(95, 100),
            functions: makeMetric(95, 100),
            branches: makeMetric(90, 100),
          },
          [headFile]: {
            lines: makeMetric(9, 10),
            statements: makeMetric(9, 10),
            functions: makeMetric(1, 1),
            branches: makeMetric(9, 10),
          },
          [qrContextFile]: {
            lines: makeMetric(19, 20),
            statements: makeMetric(19, 20),
            functions: makeMetric(4, 4),
            branches: makeMetric(19, 20),
          },
        }),
      );
      fs.writeFileSync(
        path.join(coverageDir, 'coverage-final.json'),
        JSON.stringify({
          [headFile]: {
            statementMap: {
              '0': { start: { line: 33, column: 0 }, end: { line: 33, column: 10 } },
              '1': { start: { line: 70, column: 0 }, end: { line: 70, column: 10 } },
            },
            s: { '0': 1, '1': 0 },
          },
          [qrContextFile]: {
            statementMap: {
              '0': { start: { line: 115, column: 0 }, end: { line: 115, column: 10 } },
              '1': { start: { line: 142, column: 0 }, end: { line: 142, column: 10 } },
            },
            s: { '0': 1, '1': 0 },
          },
        }),
      );

      const md = buildSummary({
        coverageDir,
        root: tmp,
        thresholds: THRESHOLDS,
        changed: ['src/layouts/Head.tsx', 'src/context/QRContext.tsx'],
      });

      expect(md).toContain('### Layers');
      expect(md).toContain('| src/layouts/\\*\\* |');
      expect(md).toContain('| src/context/\\*\\* |');
      expect(md).toContain('### Changed files');
      expect(md).toContain('| src/layouts/Head.tsx | 90.00% | 90.00% | 70 |');
      expect(md).toContain('| src/context/QRContext.tsx | 95.00% | 95.00% | 142 |');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
