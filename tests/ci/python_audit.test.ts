import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MANIFEST_PATH,
  DEFAULT_REQUIREMENTS_PATH,
  buildPipAuditArgs,
  extractReportedVulnIds,
  findStaleIgnores,
  loadIgnoreManifest,
  parseCliArgs,
  runPythonAudit,
} from '../../scripts/ci/python_audit.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'python-audit-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('loadIgnoreManifest', () => {
  it('loads the tracked manifest with the seven active CVEs and required metadata', () => {
    const ignores = loadIgnoreManifest(DEFAULT_MANIFEST_PATH);
    expect(ignores.map((entry) => entry.id)).toEqual([
      'CVE-2026-59951',
      'CVE-2026-116685',
      'CVE-2026-116684',
      'CVE-2026-116686',
      'CVE-2026-115563',
      'CVE-2026-132276',
      'CVE-2026-141598',
    ]);
    for (const entry of ignores) {
      expect(entry.package.length).toBeGreaterThan(0);
      expect(entry.upstreamBlocker.length).toBeGreaterThan(0);
      expect(entry.reason.length).toBeGreaterThan(0);
    }
  });

  it('rejects duplicate vulnerability IDs and missing fields', () => {
    const dir = makeTempDir();
    const dupPath = path.join(dir, 'dup.json');
    fs.writeFileSync(
      dupPath,
      JSON.stringify({
        ignores: [
          {
            id: 'CVE-2026-1',
            package: 'mcp',
            upstreamBlocker: 'semgrep',
            reason: 'r1',
          },
          {
            id: 'CVE-2026-1',
            package: 'mcp',
            upstreamBlocker: 'semgrep',
            reason: 'r2',
          },
        ],
      }),
      'utf8'
    );
    expect(() => loadIgnoreManifest(dupPath)).toThrow(/Duplicate/);

    const badPath = path.join(dir, 'bad.json');
    fs.writeFileSync(
      badPath,
      JSON.stringify({ ignores: [{ id: 'CVE-2026-1', package: 'mcp' }] }),
      'utf8'
    );
    expect(() => loadIgnoreManifest(badPath)).toThrow(/non-empty strings/);
  });
});

describe('buildPipAuditArgs', () => {
  it('builds -r, --format json, and --ignore-vuln flags for each entry', () => {
    const args = buildPipAuditArgs({
      requirementsPath: 'requirements.txt',
      ignores: [
        {
          id: 'CVE-2026-1',
          package: 'mcp',
          upstreamBlocker: 'semgrep',
          reason: 'temp',
        },
        {
          id: 'CVE-2026-2',
          package: 'wcmatch',
          upstreamBlocker: 'semgrep',
          reason: 'temp',
        },
      ],
    });
    expect(args).toEqual([
      '-r',
      'requirements.txt',
      '--format',
      'json',
      '--ignore-vuln',
      'CVE-2026-1',
      '--ignore-vuln',
      'CVE-2026-2',
    ]);
  });
});

describe('extractReportedVulnIds and findStaleIgnores', () => {
  it('collects primary IDs and aliases and identifies stale suppressions', () => {
    const report = JSON.stringify({
      dependencies: [
        {
          name: 'mcp',
          version: '1.29.0',
          vulns: [{ id: 'CVE-2026-59951', aliases: ['GHSA-84m7-p3x7-pcfv'] }],
        },
      ],
    });
    const reported = extractReportedVulnIds(report);
    expect(reported).not.toBeNull();
    expect(reported?.has('CVE-2026-59951')).toBe(true);
    expect(reported?.has('GHSA-84m7-p3x7-pcfv')).toBe(true);

    const stale = findStaleIgnores(
      [
        {
          id: 'CVE-2026-59951',
          package: 'mcp',
          upstreamBlocker: 'semgrep',
          reason: 'active',
        },
        {
          id: 'CVE-2026-132276',
          package: 'wcmatch',
          upstreamBlocker: 'semgrep',
          reason: 'resolved',
        },
      ],
      reported ?? new Set()
    );
    expect(stale.map((entry) => entry.id)).toEqual(['CVE-2026-132276']);
  });

  it('returns null for unreadable JSON', () => {
    expect(extractReportedVulnIds('not json')).toBeNull();
    expect(extractReportedVulnIds(JSON.stringify({}))).toBeNull();
  });
});

describe('parseCliArgs', () => {
  it('reads --output, --manifest, --requirements and PYTHON_AUDIT_OUTPUT env fallback', () => {
    expect(parseCliArgs([], { PYTHON_AUDIT_OUTPUT: 'report.json' })).toEqual({
      outputPath: 'report.json',
      manifestPath: DEFAULT_MANIFEST_PATH,
      requirementsPath: DEFAULT_REQUIREMENTS_PATH,
    });
    expect(
      parseCliArgs([
        '--output',
        'out.json',
        '--manifest=m.json',
        '--requirements',
        'req.txt',
      ])
    ).toEqual({
      outputPath: 'out.json',
      manifestPath: 'm.json',
      requirementsPath: 'req.txt',
    });
  });
});

describe('runPythonAudit', () => {
  const quiet = () => {};

  function writeManifest(
    dir: string,
    ignores: Array<{
      id: string;
      package: string;
      upstreamBlocker: string;
      reason: string;
    }>
  ): string {
    const manifestPath = path.join(dir, 'ignores.json');
    fs.writeFileSync(manifestPath, JSON.stringify({ ignores }), 'utf8');
    return manifestPath;
  }

  it('passes when all suppressed CVEs are still reported, writes JSON output, and exits 0', () => {
    const dir = makeTempDir();
    const manifestPath = writeManifest(dir, [
      {
        id: 'CVE-2026-59951',
        package: 'mcp',
        upstreamBlocker: 'semgrep',
        reason: 'temp',
      },
    ]);
    const outputPath = path.join(dir, 'nested', 'pip-audit.json');
    const calls: string[][] = [];
    const filteredReport = JSON.stringify({
      dependencies: [{ name: 'mcp', version: '1.29.0', vulns: [] }],
      fixes: [],
    });
    const unignoredReport = JSON.stringify({
      dependencies: [
        {
          name: 'mcp',
          version: '1.29.0',
          vulns: [{ id: 'CVE-2026-59951', fix_versions: ['1.30.0'] }],
        },
      ],
      fixes: [],
    });

    const result = runPythonAudit({
      manifestPath,
      requirementsPath: 'requirements.txt',
      outputPath,
      execPipAudit: (args) => {
        calls.push(args);
        if (args.includes('--ignore-vuln')) {
          return { status: 0, stdout: filteredReport, stderr: '' };
        }
        return { status: 1, stdout: unignoredReport, stderr: '' };
      },
      log: quiet,
      errorLog: quiet,
    });

    expect(result.exitCode).toBe(0);
    expect(result.activeVulns).toEqual([]);
    expect(result.staleIgnores).toEqual([]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('--ignore-vuln');
    expect(calls[0]).toContain('CVE-2026-59951');
    expect(calls[1]).not.toContain('--ignore-vuln');
    expect(fs.readFileSync(outputPath, 'utf8')).toBe(filteredReport);
  });

  it('fails and writes the filtered JSON report when an unignored vulnerability is found', () => {
    const dir = makeTempDir();
    const manifestPath = writeManifest(dir, [
      {
        id: 'CVE-2026-59951',
        package: 'mcp',
        upstreamBlocker: 'semgrep',
        reason: 'temp',
      },
    ]);
    const outputPath = path.join(dir, 'report.json');
    const errors: string[] = [];
    const filteredReport = JSON.stringify({
      dependencies: [
        {
          name: 'urllib3',
          version: '2.0.0',
          vulns: [{ id: 'CVE-2026-99999', fix_versions: ['2.1.0'] }],
        },
      ],
    });
    const unignoredReport = JSON.stringify({
      dependencies: [
        {
          name: 'mcp',
          version: '1.29.0',
          vulns: [{ id: 'CVE-2026-59951', fix_versions: ['1.30.0'] }],
        },
        {
          name: 'urllib3',
          version: '2.0.0',
          vulns: [{ id: 'CVE-2026-99999', fix_versions: ['2.1.0'] }],
        },
      ],
    });

    const result = runPythonAudit({
      manifestPath,
      requirementsPath: 'requirements.txt',
      outputPath,
      execPipAudit: (args) => ({
        status: 1,
        stdout: args.includes('--ignore-vuln')
          ? filteredReport
          : unignoredReport,
        stderr: '',
      }),
      log: quiet,
      errorLog: (msg) => errors.push(msg),
    });

    expect(result.exitCode).toBe(1);
    expect(result.activeVulns).toHaveLength(1);
    expect(result.activeVulns[0]?.id).toBe('CVE-2026-99999');
    expect(result.staleIgnores).toEqual([]);
    expect(fs.readFileSync(outputPath, 'utf8')).toBe(filteredReport);
    expect(errors.join('\n')).toContain('CVE-2026-99999');
  });

  it('fails and flags stale suppressions when pip-audit no longer reports an ignored CVE', () => {
    const dir = makeTempDir();
    const manifestPath = writeManifest(dir, [
      {
        id: 'CVE-2026-59951',
        package: 'mcp',
        upstreamBlocker: 'semgrep',
        reason: 'temp',
      },
      {
        id: 'CVE-2026-132276',
        package: 'wcmatch',
        upstreamBlocker: 'semgrep',
        reason: 'temp',
      },
    ]);
    const errors: string[] = [];
    const filteredReport = JSON.stringify({ dependencies: [] });
    const unignoredReport = JSON.stringify({
      dependencies: [
        {
          name: 'mcp',
          version: '1.29.0',
          vulns: [{ id: 'CVE-2026-59951', fix_versions: ['1.30.0'] }],
        },
      ],
    });

    const result = runPythonAudit({
      manifestPath,
      requirementsPath: 'requirements.txt',
      execPipAudit: (args) => ({
        status: args.includes('--ignore-vuln') ? 0 : 1,
        stdout: args.includes('--ignore-vuln')
          ? filteredReport
          : unignoredReport,
        stderr: '',
      }),
      log: quiet,
      errorLog: (msg) => errors.push(msg),
    });

    expect(result.exitCode).toBe(1);
    expect(result.staleIgnores.map((entry) => entry.id)).toEqual([
      'CVE-2026-132276',
    ]);
    expect(errors.join('\n')).toContain('Stale Python audit suppression');
    expect(errors.join('\n')).toContain('CVE-2026-132276');
  });

  it('fails cleanly when pip-audit does not emit valid JSON', () => {
    const dir = makeTempDir();
    const manifestPath = writeManifest(dir, []);
    const errors: string[] = [];

    const result = runPythonAudit({
      manifestPath,
      requirementsPath: 'requirements.txt',
      execPipAudit: () => ({
        status: 2,
        stdout: '',
        stderr: 'connection refused',
      }),
      log: quiet,
      errorLog: (msg) => errors.push(msg),
    });

    expect(result.exitCode).toBe(2);
    expect(errors.join('\n')).toContain('connection refused');
  });
});
