import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AUDIT_LEVEL,
  DEFAULT_GRACE_HOURS,
  DEFAULT_REGISTRY_URL,
  DEFAULT_WORKSPACE_PATH,
  buildPnpmAuditArgs,
  extractReportedAdvisoryIds,
  fetchPackagePublishTime,
  findStaleAuditIgnores,
  findStaleReleaseAgeExclusions,
  loadWorkspaceConfig,
  parseCliArgs,
  parsePackageVersionSpec,
  parsePnpmAuditReport,
  parseWorkspaceConfig,
  runPnpmAudit,
  stripAuditConfig,
} from '../../scripts/ci/pnpm_audit.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnpm-audit-test-'));
  tempDirs.push(dir);
  return dir;
}

function writeWorkspaceFixture(
  dir: string,
  workspaceYaml: string
): { workspacePath: string; packageJsonPath: string; lockfilePath: string } {
  const workspacePath = path.join(dir, 'pnpm-workspace.yaml');
  const packageJsonPath = path.join(dir, 'package.json');
  const lockfilePath = path.join(dir, 'pnpm-lock.yaml');
  fs.writeFileSync(workspacePath, workspaceYaml, 'utf8');
  fs.writeFileSync(packageJsonPath, JSON.stringify({ name: 'fixture', version: '1.0.0' }), 'utf8');
  fs.writeFileSync(lockfilePath, "lockfileVersion: '9.0'\n", 'utf8');
  return { workspacePath, packageJsonPath, lockfilePath };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('parseWorkspaceConfig and loadWorkspaceConfig', () => {
  it('loads the tracked pnpm-workspace.yaml with minimumReleaseAge 1440 and no expired esbuild exclusions', () => {
    const config = loadWorkspaceConfig(DEFAULT_WORKSPACE_PATH);
    expect(config.minimumReleaseAge).toBe(1440);
    expect(config.minimumReleaseAgeExclude).toEqual([]);
  });

  it('parses minimumReleaseAge, minimumReleaseAgeExclude, and auditConfig ignores with quotes and comments', () => {
    const yaml = [
      'packages:',
      "  - '.'",
      'strictDepBuilds: true',
      'minimumReleaseAge: 1440 # 24 hours',
      'minimumReleaseAgeExclude:',
      "  - '@esbuild/linux-x64@0.28.1'",
      '  - "esbuild@0.28.1" # temporary',
      '  - foo@1.2.3',
      'overrides:',
      '  esbuild: 0.28.1',
      'auditConfig:',
      '  # comment inside auditConfig',
      '  ignoreGhsas:',
      '    - GHSA-fc5q-39xc-vjpf # picomatch',
      '  ignoreCves:',
      "    - 'CVE-2026-112366'",
    ].join('\n');

    expect(parseWorkspaceConfig(yaml)).toEqual({
      minimumReleaseAge: 1440,
      minimumReleaseAgeExclude: ['@esbuild/linux-x64@0.28.1', 'esbuild@0.28.1', 'foo@1.2.3'],
      auditConfig: {
        ignoreGhsas: ['GHSA-fc5q-39xc-vjpf'],
        ignoreCves: ['CVE-2026-112366'],
      },
    });
  });

  it('handles empty flow collections and rejects invalid minimumReleaseAge values', () => {
    const emptyYaml = [
      'minimumReleaseAge: 1440',
      'minimumReleaseAgeExclude: []',
      'auditConfig:',
      '  ignoreGhsas: []',
      '  ignoreCves: []',
    ].join('\n');

    expect(parseWorkspaceConfig(emptyYaml)).toEqual({
      minimumReleaseAge: 1440,
      minimumReleaseAgeExclude: [],
      auditConfig: { ignoreGhsas: [], ignoreCves: [] },
    });

    expect(() => parseWorkspaceConfig('minimumReleaseAge: not-a-number\n')).toThrow(
      /Invalid minimumReleaseAge/
    );
  });
});

describe('stripAuditConfig', () => {
  it('removes only the auditConfig block while preserving other top-level sections', () => {
    const yaml = [
      'packages:',
      "  - '.'",
      'minimumReleaseAge: 1440',
      'auditConfig:',
      '  ignoreGhsas:',
      '    - GHSA-fc5q-39xc-vjpf',
      '  ignoreCves:',
      '    - CVE-2026-112366',
      'overrides:',
      '  esbuild: 0.28.1',
    ].join('\n');

    const stripped = stripAuditConfig(yaml);
    expect(stripped).toContain('minimumReleaseAge: 1440');
    expect(stripped).toContain('overrides:\n  esbuild: 0.28.1');
    expect(stripped).not.toContain('auditConfig');
    expect(stripped).not.toContain('GHSA-fc5q-39xc-vjpf');
    expect(stripped).not.toContain('CVE-2026-112366');
  });
});

describe('parsePackageVersionSpec', () => {
  it('parses scoped and unscoped exact package@version specifiers', () => {
    expect(parsePackageVersionSpec('@esbuild/linux-x64@0.28.1')).toEqual({
      name: '@esbuild/linux-x64',
      version: '0.28.1',
      raw: '@esbuild/linux-x64@0.28.1',
    });
    expect(parsePackageVersionSpec('esbuild@0.28.1')).toEqual({
      name: 'esbuild',
      version: '0.28.1',
      raw: 'esbuild@0.28.1',
    });
    expect(parsePackageVersionSpec('pkg@1.2.3-rc.1')).toEqual({
      name: 'pkg',
      version: '1.2.3-rc.1',
      raw: 'pkg@1.2.3-rc.1',
    });
  });

  it('returns null for unpinned or malformed specifiers', () => {
    expect(parsePackageVersionSpec('esbuild')).toBeNull();
    expect(parsePackageVersionSpec('@esbuild/linux-x64')).toBeNull();
    expect(parsePackageVersionSpec('@esbuild/linux-x64@')).toBeNull();
    expect(parsePackageVersionSpec('')).toBeNull();
  });
});

describe('buildPnpmAuditArgs, parsePnpmAuditReport, extractReportedAdvisoryIds, and findStaleAuditIgnores', () => {
  it('builds args with optional --audit-level', () => {
    expect(buildPnpmAuditArgs({ auditLevel: 'high' })).toEqual([
      'audit',
      '--json',
      '--audit-level=high',
    ]);
    expect(buildPnpmAuditArgs({ auditLevel: null })).toEqual(['audit', '--json']);
  });

  it('parses valid reports, rejects malformed JSON, and finds stale ignores', () => {
    expect(parsePnpmAuditReport('not-json')).toBeNull();
    expect(parsePnpmAuditReport(JSON.stringify({ error: { code: 'E500' } }))).toBeNull();
    expect(parsePnpmAuditReport('[]')).toBeNull();

    const report = parsePnpmAuditReport(
      JSON.stringify({
        advisories: {
          '100': {
            module_name: 'picomatch',
            severity: 'high',
            github_advisory_id: 'GHSA-fc5q-39xc-vjpf',
            cves: ['CVE-2026-112366'],
          },
        },
        metadata: { vulnerabilities: { high: 1 } },
      })
    );
    expect(report).not.toBeNull();
    const reported = extractReportedAdvisoryIds(report ?? { advisories: {} });
    expect(reported.has('GHSA-fc5q-39xc-vjpf')).toBe(true);
    expect(reported.has('CVE-2026-112366')).toBe(true);

    expect(
      findStaleAuditIgnores(
        {
          ignoreGhsas: ['GHSA-fc5q-39xc-vjpf', 'GHSA-0000-0000-0000'],
          ignoreCves: ['CVE-2026-112366', 'CVE-2026-999999'],
        },
        reported
      )
    ).toEqual({
      staleGhsas: ['GHSA-0000-0000-0000'],
      staleCves: ['CVE-2026-999999'],
    });
  });
});

describe('fetchPackagePublishTime and findStaleReleaseAgeExclusions', () => {
  it('fetches and caches publish timestamps and fails closed on bad registry responses', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        time: {
          '0.28.1': '2026-06-11T22:47:05.085Z',
          '0.28.2': '2026-12-17T10:00:00.000Z',
        },
      }),
    }));
    const cache = new Map<string, Record<string, unknown>>();

    const t1 = await fetchPackagePublishTime('@esbuild/linux-x64', '0.28.1', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      cache,
    });
    const t2 = await fetchPackagePublishTime('@esbuild/linux-x64', '0.28.2', {
      fetchImpl: fetchMock as unknown as typeof fetch,
      cache,
    });
    expect(t1).toBe('2026-06-11T22:47:05.085Z');
    expect(t2).toBe('2026-12-17T10:00:00.000Z');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://registry.npmjs.org/%40esbuild%2Flinux-x64'
    );

    await expect(
      fetchPackagePublishTime('bad-http', '1.0.0', {
        fetchImpl: (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch,
      })
    ).rejects.toThrow(/HTTP 503/);

    await expect(
      fetchPackagePublishTime('bad-json', '1.0.0', {
        fetchImpl: (async () => ({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token');
          },
        })) as unknown as typeof fetch,
      })
    ).rejects.toThrow(/invalid JSON/);

    await expect(
      fetchPackagePublishTime('missing-ver', '9.9.9', {
        fetchImpl: (async () => ({
          ok: true,
          status: 200,
          json: async () => ({ time: { '1.0.0': '2026-12-01T00:00:00.000Z' } }),
        })) as unknown as typeof fetch,
      })
    ).rejects.toThrow(/no publish timestamp/);

    await expect(
      fetchPackagePublishTime('bad-date', '1.0.0', {
        fetchImpl: (async () => ({
          ok: true,
          status: 200,
          json: async () => ({ time: { '1.0.0': 'not-a-date' } }),
        })) as unknown as typeof fetch,
      })
    ).rejects.toThrow(/unparseable publish timestamp/);
  });

  it('distinguishes fresh vs stale entries across the minimumReleaseAge + grace buffer boundary', async () => {
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    // minimumReleaseAge = 1440m (24h), grace = 48h => 72h threshold.
    const publishTimes: Record<string, string> = {
      'fresh-pkg@1.0.0': '2026-12-16T00:00:00.000Z', // 60h old (within 72h)
      'boundary-pkg@1.0.0': '2026-12-15T12:00:00.000Z', // exactly 72h old (not > 72h)
      'stale-pkg@1.0.0': '2026-12-15T11:00:00.000Z', // 73h old (exceeds 72h)
    };

    const stale = await findStaleReleaseAgeExclusions({
      entries: Object.keys(publishTimes),
      minimumReleaseAgeMinutes: 1440,
      graceHours: 48,
      nowMs,
      fetchPublishTime: async (name, version) => publishTimes[`${name}@${version}`] ?? '',
    });

    expect(stale).toEqual([
      {
        spec: 'stale-pkg@1.0.0',
        name: 'stale-pkg',
        version: '1.0.0',
        publishedAt: '2026-12-15T11:00:00.000Z',
        ageHours: 73,
        thresholdHours: 72,
      },
    ]);

    // With a tighter 12h grace buffer (36h threshold), all three are stale.
    const tighter = await findStaleReleaseAgeExclusions({
      entries: Object.keys(publishTimes),
      minimumReleaseAgeMinutes: 1440,
      graceHours: 12,
      nowMs,
      fetchPublishTime: async (name, version) => publishTimes[`${name}@${version}`] ?? '',
    });
    expect(tighter.map((entry) => entry.spec)).toEqual([
      'fresh-pkg@1.0.0',
      'boundary-pkg@1.0.0',
      'stale-pkg@1.0.0',
    ]);
  });
});

describe('parseCliArgs', () => {
  it('parses flags, equals syntax, and env fallbacks, and validates values', () => {
    expect(
      parseCliArgs([], {
        PNPM_AUDIT_OUTPUT: 'out.json',
        PNPM_AUDIT_GRACE_HOURS: '24',
      })
    ).toEqual({
      auditLevel: DEFAULT_AUDIT_LEVEL,
      outputPath: 'out.json',
      graceHours: 24,
      workspacePath: DEFAULT_WORKSPACE_PATH,
      registryUrl: DEFAULT_REGISTRY_URL,
    });

    expect(
      parseCliArgs([
        '--audit-level=moderate',
        '--output',
        'report.json',
        '--grace-hours=72',
        '--workspace',
        'custom.yaml',
        '--registry=https://registry.example',
      ])
    ).toEqual({
      auditLevel: 'moderate',
      outputPath: 'report.json',
      graceHours: 72,
      workspacePath: 'custom.yaml',
      registryUrl: 'https://registry.example',
    });

    expect(() => parseCliArgs(['--audit-level=bogus'])).toThrow(/Invalid --audit-level/);
    expect(() => parseCliArgs(['--grace-hours=-5'])).toThrow(/Invalid --grace-hours/);
    expect(DEFAULT_GRACE_HOURS).toBe(48);
  });
});

describe('runPnpmAudit', () => {
  const quiet = () => {};

  it('passes when no advisories exist, exclusions are fresh, and auditConfig ignores are still reported, without mutating pnpm-workspace.yaml', async () => {
    const dir = makeTempDir();
    const workspaceYaml = [
      'packages:',
      "  - '.'",
      'minimumReleaseAge: 1440',
      'minimumReleaseAgeExclude:',
      '  - fresh-pkg@1.0.0',
      'auditConfig:',
      '  ignoreGhsas:',
      '    - GHSA-fc5q-39xc-vjpf',
      '  ignoreCves:',
      '    - CVE-2026-112366',
      '',
    ].join('\n');
    const { workspacePath, packageJsonPath, lockfilePath } = writeWorkspaceFixture(
      dir,
      workspaceYaml
    );
    const outputPath = path.join(dir, 'nested', 'pnpm-audit.json');
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const calls: Array<{ args: string[]; cwd?: string }> = [];

    const result = await runPnpmAudit({
      auditLevel: 'high',
      outputPath,
      graceHours: 48,
      workspacePath,
      packageJsonPath,
      lockfilePath,
      nowMs,
      fetchPublishTime: async () => '2026-12-17T12:00:00.000Z',
      execPnpmAudit: (args, opts) => {
        calls.push({ args, cwd: opts?.cwd });
        if (args.includes('--audit-level=high')) {
          return {
            status: 0,
            stdout: JSON.stringify({ advisories: {}, metadata: { vulnerabilities: {} } }),
            stderr: '',
          };
        }
        // Verify isolated temp workspace has auditConfig stripped.
        const tempWorkspace = fs.readFileSync(
          path.join(opts?.cwd ?? '', 'pnpm-workspace.yaml'),
          'utf8'
        );
        expect(tempWorkspace).not.toContain('auditConfig');
        return {
          status: 1,
          stdout: JSON.stringify({
            advisories: {
              '1': {
                module_name: 'picomatch',
                severity: 'high',
                github_advisory_id: 'GHSA-fc5q-39xc-vjpf',
                cves: ['CVE-2026-112366'],
              },
            },
          }),
          stderr: '',
        };
      },
      log: quiet,
      errorLog: quiet,
    });

    expect(result.exitCode).toBe(0);
    expect(result.activeAdvisories).toEqual([]);
    expect(result.staleSuppressions).toEqual({
      minimumReleaseAgeExclude: [],
      ignoreGhsas: [],
      ignoreCves: [],
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.cwd).not.toBe(dir);
    // Temp directory was cleaned up.
    expect(fs.existsSync(calls[1]?.cwd ?? '')).toBe(false);
    // Tracked pnpm-workspace.yaml was never mutated.
    expect(fs.readFileSync(workspacePath, 'utf8')).toBe(workspaceYaml);
    // Report file was written cleanly.
    const written = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
    expect(written.staleSuppressions).toEqual({
      minimumReleaseAgeExclude: [],
      ignoreGhsas: [],
      ignoreCves: [],
    });
  });

  it('fails with ::error:: annotations and writes staleSuppressions when exclusions expire or ignores become stale', async () => {
    const dir = makeTempDir();
    const workspaceYaml = [
      'packages:',
      "  - '.'",
      'minimumReleaseAge: 1440',
      'minimumReleaseAgeExclude:',
      '  - esbuild@0.28.1',
      'auditConfig:',
      '  ignoreGhsas:',
      '    - GHSA-fc5q-39xc-vjpf',
      '  ignoreCves:',
      '    - CVE-2026-112366',
      '',
    ].join('\n');
    const { workspacePath, packageJsonPath, lockfilePath } = writeWorkspaceFixture(
      dir,
      workspaceYaml
    );
    const outputPath = path.join(dir, 'report.json');
    const errors: string[] = [];

    const result = await runPnpmAudit({
      auditLevel: 'moderate',
      outputPath,
      graceHours: 48,
      workspacePath,
      packageJsonPath,
      lockfilePath,
      nowMs: Date.parse('2026-12-18T12:00:00.000Z'),
      fetchPublishTime: async () => '2026-06-11T22:47:05.085Z',
      execPnpmAudit: () => ({
        status: 0,
        stdout: JSON.stringify({ advisories: {}, metadata: { vulnerabilities: {} } }),
        stderr: '',
      }),
      log: quiet,
      errorLog: (msg) => errors.push(msg),
    });

    expect(result.exitCode).toBe(1);
    expect(result.staleSuppressions.minimumReleaseAgeExclude).toHaveLength(1);
    expect(result.staleSuppressions.minimumReleaseAgeExclude[0]?.spec).toBe('esbuild@0.28.1');
    expect(result.staleSuppressions.ignoreGhsas).toEqual(['GHSA-fc5q-39xc-vjpf']);
    expect(result.staleSuppressions.ignoreCves).toEqual(['CVE-2026-112366']);

    const errorOutput = errors.join('\n');
    expect(errorOutput).toContain('::error::Stale minimumReleaseAgeExclude entry');
    expect(errorOutput).toContain('esbuild@0.28.1');
    expect(errorOutput).toContain('::error::Stale auditConfig.ignoreGhsas entry');
    expect(errorOutput).toContain('GHSA-fc5q-39xc-vjpf');
    expect(errorOutput).toContain('::error::Stale auditConfig.ignoreCves entry');
    expect(errorOutput).toContain('CVE-2026-112366');

    const written = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
    expect(written.staleSuppressions.ignoreGhsas).toEqual(['GHSA-fc5q-39xc-vjpf']);
    expect(written.staleSuppressions.ignoreCves).toEqual(['CVE-2026-112366']);
    expect(written.staleSuppressions.minimumReleaseAgeExclude[0]?.spec).toBe('esbuild@0.28.1');
  });

  it('fails closed on malformed primary audit output, malformed baseline output, or registry errors', async () => {
    const dir = makeTempDir();
    const { workspacePath, packageJsonPath, lockfilePath } = writeWorkspaceFixture(
      dir,
      [
        'packages:',
        "  - '.'",
        'minimumReleaseAge: 1440',
        'minimumReleaseAgeExclude:',
        '  - esbuild@0.28.1',
        'auditConfig:',
        '  ignoreGhsas:',
        '    - GHSA-fc5q-39xc-vjpf',
        '',
      ].join('\n')
    );

    const primaryErrors: string[] = [];
    const badPrimary = await runPnpmAudit({
      workspacePath,
      packageJsonPath,
      lockfilePath,
      execPnpmAudit: () => ({ status: 2, stdout: 'ERR_PNPM_AUDIT', stderr: 'registry down' }),
      log: quiet,
      errorLog: (msg) => primaryErrors.push(msg),
    });
    expect(badPrimary.exitCode).toBe(2);
    expect(primaryErrors.join('\n')).toContain('::error::pnpm audit failed');
    expect(primaryErrors.join('\n')).toContain('registry down');

    const secondaryErrors: string[] = [];
    const badSecondary = await runPnpmAudit({
      workspacePath,
      packageJsonPath,
      lockfilePath,
      fetchPublishTime: async () => {
        throw new Error('npm registry returned HTTP 500');
      },
      execPnpmAudit: (args) => {
        if (args.includes('--audit-level=high')) {
          return { status: 0, stdout: JSON.stringify({ advisories: {} }), stderr: '' };
        }
        return { status: 1, stdout: 'not-json', stderr: 'baseline error' };
      },
      log: quiet,
      errorLog: (msg) => secondaryErrors.push(msg),
    });
    expect(badSecondary.exitCode).toBe(1);
    expect(secondaryErrors.join('\n')).toContain('minimumReleaseAgeExclude staleness check failed');
    expect(secondaryErrors.join('\n')).toContain('HTTP 500');
    expect(secondaryErrors.join('\n')).toContain('unignored baseline scan failed');
    expect(secondaryErrors.join('\n')).toContain('baseline error');
  });
});
