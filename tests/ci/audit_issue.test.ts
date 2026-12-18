import { describe, expect, it, vi } from 'vitest';
import {
  MARKER,
  TITLE,
  resolveAuditOutcome,
  summarizeAudit,
  summarizePythonAudit,
  syncAuditIssue,
} from '../../scripts/ci/audit_issue.js';

const RUN_URL = 'https://github.com/fderuiter/QRCraftly-web/actions/runs/1';

const REPORT = JSON.stringify({
  advisories: {
    '1': {
      module_name: 'low-pkg',
      severity: 'low',
      title: 'Minor thing',
      url: 'https://example.com/1',
      vulnerable_versions: '<1.0.0',
      patched_versions: '>=1.0.0',
    },
    '2': {
      module_name: 'bad|pkg',
      severity: 'critical',
      title: 'Remote code execution',
      url: 'https://example.com/2',
      vulnerable_versions: '<2.0.0',
      patched_versions: '>=2.0.0',
    },
  },
  metadata: { vulnerabilities: { info: 0, low: 1, moderate: 0, high: 0, critical: 1 } },
});

const PYTHON_REPORT = JSON.stringify({
  dependencies: [
    {
      name: 'mcp',
      version: '1.29.0',
      vulns: [
        { id: 'CVE-2026-59951', fix_versions: ['1.30.0', '2.2.0'] },
      ],
    },
    {
      name: 'wcmatch|extra',
      version: '8.5.2',
      vulns: [
        { id: 'CVE-2026-132276', fix_versions: ['11.2'] },
      ],
    },
    {
      name: 'clean-pkg',
      version: '1.0.0',
      vulns: [],
    },
  ],
  fixes: [],
});

function fakeGh(openIssues: { number: number; body: string }[]) {
  const calls: string[][] = [];
  const gh = (args: string[]): string => {
    calls.push(args);
    if (args[0] === 'issue' && args[1] === 'list') return JSON.stringify(openIssues);
    return '';
  };
  return { gh, calls };
}

const quiet = () => {};

describe('summarizeAudit', () => {
  it('lists advisories worst first, with totals and escaped cells', () => {
    const summary = summarizeAudit(REPORT);
    expect(summary).toContain('Vulnerabilities: 1 critical, 1 low.');
    expect(summary.indexOf('Remote code execution')).toBeLessThan(summary.indexOf('Minor thing'));
    expect(summary).toContain('| bad\\|pkg | critical | [Remote code execution](https://example.com/2) | <2.0.0 | >=2.0.0 |');
  });

  it('escapes backslashes before pipes so a cell cannot break out of the table', () => {
    const report = JSON.stringify({ advisories: { '1': { module_name: 'a\\|b', severity: 'high', title: 't' } } });
    expect(summarizeAudit(report)).toContain('| a\\\\\\|b | high |');
  });

  it('caps the table at 50 rows', () => {
    const advisories = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [String(i), { module_name: `pkg-${i}`, severity: 'moderate', title: 't' }])
    );
    const summary = summarizeAudit(JSON.stringify({ advisories, metadata: { vulnerabilities: { moderate: 60 } } }));
    expect(summary.split(/\r?\n/).filter(line => line.startsWith('| pkg-'))).toHaveLength(50);
    expect(summary).toContain('10 more advisories are in the run log.');
  });

  it('says so when the report is not JSON', () => {
    expect(summarizeAudit('ERR_PNPM_AUDIT_BAD_RESPONSE')).toContain('could not be read');
    expect(summarizeAudit(null)).toContain('could not be read');
  });

  it('surfaces stale pnpm-workspace.yaml suppressions when no active advisories are present', () => {
    const staleOnlyReport = JSON.stringify({
      advisories: {},
      metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } },
      staleSuppressions: {
        minimumReleaseAgeExclude: [
          {
            spec: 'esbuild@0.28.1',
            publishedAt: '2026-06-11T22:47:05.085Z',
            ageHours: 4560,
            thresholdHours: 72,
          },
        ],
        ignoreGhsas: ['GHSA-fc5q-39xc-vjpf'],
        ignoreCves: ['CVE-2026-112366'],
      },
    });
    const summary = summarizeAudit(staleOnlyReport);
    expect(summary).toContain('Stale suppressions in `pnpm-workspace.yaml`: 3.');
    expect(summary).toContain('| `minimumReleaseAgeExclude` | `esbuild@0.28.1` | published 2026-06-11T22:47:05.085Z (4560h > 72h) |');
    expect(summary).toContain('| `auditConfig.ignoreGhsas` | `GHSA-fc5q-39xc-vjpf` | No longer reported against `pnpm-lock.yaml` |');
    expect(summary).toContain('| `auditConfig.ignoreCves` | `CVE-2026-112366` | No longer reported against `pnpm-lock.yaml` |');
    expect(summary).not.toContain('without listing any advisories');
  });

  it('renders both active advisories and stale suppressions when both are present', () => {
    const combinedReport = JSON.stringify({
      ...JSON.parse(REPORT),
      staleSuppressions: {
        minimumReleaseAgeExclude: [],
        ignoreGhsas: ['GHSA-fc5q-39xc-vjpf'],
        ignoreCves: [],
      },
    });
    const summary = summarizeAudit(combinedReport);
    expect(summary).toContain('Vulnerabilities: 1 critical, 1 low.');
    expect(summary).toContain('Remote code execution');
    expect(summary).toContain('Stale suppressions in `pnpm-workspace.yaml`: 1.');
    expect(summary).toContain('GHSA-fc5q-39xc-vjpf');
  });
});

describe('summarizePythonAudit', () => {
  it('lists Python vulnerabilities with escaped Markdown cells and fix versions', () => {
    const summary = summarizePythonAudit(PYTHON_REPORT);
    expect(summary).toContain('Python vulnerabilities: 2.');
    expect(summary).toContain('| Package | Installed | CVE | Fix versions |');
    expect(summary).toContain('| mcp | 1.29.0 | CVE-2026-59951 | 1.30.0, 2.2.0 |');
    expect(summary).toContain('| wcmatch\\|extra | 8.5.2 | CVE-2026-132276 | 11.2 |');
  });

  it('caps the table at 50 rows', () => {
    const dependencies = Array.from({ length: 60 }, (_, i) => ({
      name: `py-pkg-${i}`,
      version: '1.0.0',
      vulns: [{ id: `CVE-2026-${i}`, fix_versions: [] }],
    }));
    const summary = summarizePythonAudit(JSON.stringify({ dependencies }));
    expect(summary.split(/\r?\n/).filter(line => line.startsWith('| py-pkg-'))).toHaveLength(50);
    expect(summary).toContain('10 more vulnerabilities are in the run log.');
    expect(summary).toContain('| py-pkg-0 | 1.0.0 | CVE-2026-0 | none |');
  });

  it('handles empty vulnerability lists and unreadable JSON', () => {
    expect(summarizePythonAudit(JSON.stringify({ dependencies: [] }))).toContain('without listing any vulnerabilities');
    expect(summarizePythonAudit('not-json')).toContain('Python audit report could not be read');
    expect(summarizePythonAudit(null)).toContain('Python audit report could not be read');
  });
});

describe('syncAuditIssue', () => {
  it('opens a labelled, assigned alert with the marker when the audit fails', () => {
    const { gh, calls } = fakeGh([{ number: 7, body: 'an unrelated issue' }]);
    const result = syncAuditIssue({ outcome: 'failure', runUrl: RUN_URL, gh, readReport: () => REPORT, log: quiet });

    expect(result).toBe('opened');
    const create = calls.find(args => args[1] === 'create');
    expect(create).toBeDefined();
    const args = create ?? [];
    expect(args[args.indexOf('--title') + 1]).toBe(TITLE);
    const body = args[args.indexOf('--body') + 1];
    expect(body.startsWith(MARKER)).toBe(true);
    expect(body).toContain('Remote code execution');
    expect(body).toContain(RUN_URL);
    expect(args[args.indexOf('--assignee') + 1]).toBe('fderuiter');
    const labels = args.flatMap((arg, i) => (arg === '--label' ? [args[i + 1]] : []));
    expect(labels).toEqual(['bug', 'area:ci', 'priority:P1']);
  });

  it('comments on the open alert instead of opening a second one', () => {
    const { gh, calls } = fakeGh([{ number: 42, body: `${MARKER}\nold` }]);
    const result = syncAuditIssue({ outcome: 'failure', runUrl: RUN_URL, gh, readReport: () => REPORT, log: quiet });

    expect(result).toBe('commented');
    expect(calls.some(args => args[1] === 'create')).toBe(false);
    const comment = calls.find(args => args[1] === 'comment') ?? [];
    expect(comment[2]).toBe('42');
    expect(comment[comment.indexOf('--body') + 1]).toContain(RUN_URL);
  });

  it('closes the open alert as completed when the audit passes again', () => {
    const { gh, calls } = fakeGh([{ number: 42, body: `${MARKER}\nold` }]);
    const result = syncAuditIssue({ outcome: 'success', runUrl: RUN_URL, gh, log: quiet });

    expect(result).toBe('closed');
    const close = calls.find(args => args[1] === 'close') ?? [];
    expect(close.slice(2, 5)).toEqual(['42', '--reason', 'completed']);
    expect(close[close.indexOf('--comment') + 1]).toContain('Audit passing again');
  });

  it('does nothing when the audit passes and no alert is open', () => {
    const { gh, calls } = fakeGh([]);
    expect(syncAuditIssue({ outcome: 'success', runUrl: RUN_URL, gh, log: quiet })).toBe('none');
    expect(calls.map(args => args[1])).toEqual(['list']);
  });

  it('does not touch GitHub when the audit was cancelled or skipped', () => {
    const { gh, calls } = fakeGh([]);
    expect(syncAuditIssue({ outcome: 'cancelled', runUrl: RUN_URL, gh, log: quiet })).toBe('none');
    expect(syncAuditIssue({ outcome: '', runUrl: RUN_URL, gh, log: quiet })).toBe('none');
    expect(calls).toHaveLength(0);
  });

  describe('combined Node and Python audits', () => {
    it('comments on open alert with pip-audit details and skips pnpm audit when only Python fails', () => {
      const { gh, calls } = fakeGh([{ number: 42, body: `${MARKER}\nold` }]);
      const readReport = vi.fn(() => REPORT);
      const readPythonReport = vi.fn(() => PYTHON_REPORT);
      const result = syncAuditIssue({
        outcome: 'success',
        pythonOutcome: 'failure',
        runUrl: RUN_URL,
        gh,
        readReport,
        readPythonReport,
        log: quiet,
      });

      expect(result).toBe('commented');
      expect(readReport).not.toHaveBeenCalled();
      expect(readPythonReport).toHaveBeenCalledTimes(1);
      expect(calls.some(args => args[1] === 'close')).toBe(false);
      const comment = calls.find(args => args[1] === 'comment') ?? [];
      expect(comment[2]).toBe('42');
      const body = comment[comment.indexOf('--body') + 1];
      expect(body).toContain('pip-audit');
      expect(body).not.toContain('pnpm audit');
      expect(body).toContain('CVE-2026-59951');
      expect(body).toContain(RUN_URL);
    });

    it('opens a new alert naming pip-audit without blaming pnpm when only Python fails', () => {
      const { gh, calls } = fakeGh([]);
      const readReport = vi.fn(() => REPORT);
      const readPythonReport = vi.fn(() => PYTHON_REPORT);
      const result = syncAuditIssue({
        outcome: 'success',
        pythonOutcome: 'failure',
        runUrl: RUN_URL,
        gh,
        readReport,
        readPythonReport,
        log: quiet,
      });

      expect(result).toBe('opened');
      expect(readReport).not.toHaveBeenCalled();
      expect(readPythonReport).toHaveBeenCalledTimes(1);
      const create = calls.find(args => args[1] === 'create') ?? [];
      const body = create[create.indexOf('--body') + 1];
      expect(body).toContain('pip-audit');
      expect(body).not.toContain('pnpm audit --audit-level=moderate');
      expect(body).toContain('| mcp | 1.29.0 | CVE-2026-59951 | 1.30.0, 2.2.0 |');
    });

    it('falls back cleanly when Python audit fails and the Python JSON report is unreadable', () => {
      const { gh, calls } = fakeGh([]);
      const readReport = vi.fn(() => REPORT);
      const result = syncAuditIssue({
        outcome: 'success',
        pythonOutcome: 'failure',
        runUrl: RUN_URL,
        gh,
        readReport,
        readPythonReport: () => 'corrupt-json',
        log: quiet,
      });

      expect(result).toBe('opened');
      expect(readReport).not.toHaveBeenCalled();
      const create = calls.find(args => args[1] === 'create') ?? [];
      const body = create[create.indexOf('--body') + 1];
      expect(body).toContain('pip-audit');
      expect(body).not.toContain('pnpm audit --audit-level=moderate');
      expect(body).toContain('The Python audit report could not be read.');
    });

    it('preserves Node-only failure and skips reading the Python report when Python passes', () => {
      const { gh, calls } = fakeGh([{ number: 42, body: `${MARKER}\nold` }]);
      const readReport = vi.fn(() => REPORT);
      const readPythonReport = vi.fn(() => PYTHON_REPORT);
      const result = syncAuditIssue({
        outcome: 'failure',
        pythonOutcome: 'success',
        runUrl: RUN_URL,
        gh,
        readReport,
        readPythonReport,
        log: quiet,
      });

      expect(result).toBe('commented');
      expect(readReport).toHaveBeenCalledTimes(1);
      expect(readPythonReport).not.toHaveBeenCalled();
      expect(calls.some(args => args[1] === 'close')).toBe(false);
      const comment = calls.find(args => args[1] === 'comment') ?? [];
      const body = comment[comment.indexOf('--body') + 1];
      expect(body).toContain('pnpm audit');
      expect(body).not.toContain('pip-audit');
      expect(body).toContain('Remote code execution');
    });

    it('renders separate Node and Python tables when both ecosystems fail', () => {
      const { gh, calls } = fakeGh([]);
      const readReport = vi.fn(() => REPORT);
      const readPythonReport = vi.fn(() => PYTHON_REPORT);
      const result = syncAuditIssue({
        outcome: 'failure',
        pythonOutcome: 'failure',
        runUrl: RUN_URL,
        gh,
        readReport,
        readPythonReport,
        log: quiet,
      });

      expect(result).toBe('opened');
      expect(readReport).toHaveBeenCalledTimes(1);
      expect(readPythonReport).toHaveBeenCalledTimes(1);
      const create = calls.find(args => args[1] === 'create') ?? [];
      const body = create[create.indexOf('--body') + 1];
      expect(body).toContain('pnpm audit --audit-level=moderate');
      expect(body).toContain('pip-audit');
      expect(body).toContain('### Node (`pnpm audit`)');
      expect(body).toContain('### Python (`pip-audit`)');
      expect(body).toContain('Remote code execution');
      expect(body).toContain('CVE-2026-59951');
    });

    it('closes the open alert only when both Node and Python audits pass', () => {
      const { gh, calls } = fakeGh([{ number: 42, body: `${MARKER}\nold` }]);
      const result = syncAuditIssue({
        outcome: 'success',
        pythonOutcome: 'success',
        runUrl: RUN_URL,
        gh,
        log: quiet,
      });

      expect(result).toBe('closed');
      const close = calls.find(args => args[1] === 'close') ?? [];
      expect(close.slice(2, 5)).toEqual(['42', '--reason', 'completed']);
    });

    it('does not close active alert when run is cancelled', () => {
      const { gh, calls } = fakeGh([{ number: 42, body: `${MARKER}\nold` }]);
      const result = syncAuditIssue({
        outcome: 'success',
        pythonOutcome: 'cancelled',
        runUrl: RUN_URL,
        gh,
        log: quiet,
      });

      expect(result).toBe('none');
      expect(calls.some(args => args[1] === 'close')).toBe(false);
      expect(calls.some(args => args[1] === 'comment')).toBe(false);
    });
  });
});

describe('resolveAuditOutcome', () => {
  it('preserves failure when either tool fails', () => {
    expect(resolveAuditOutcome('failure', 'success')).toBe('failure');
    expect(resolveAuditOutcome('success', 'failure')).toBe('failure');
    expect(resolveAuditOutcome('failure', 'failure')).toBe('failure');
    expect(resolveAuditOutcome('failure', undefined)).toBe('failure');
    expect(resolveAuditOutcome(undefined, 'failure')).toBe('failure');
  });

  it('preserves failure even if another tool was cancelled', () => {
    expect(resolveAuditOutcome('failure', 'cancelled')).toBe('failure');
    expect(resolveAuditOutcome('cancelled', 'failure')).toBe('failure');
  });

  it('returns cancelled when cancelled and not failing', () => {
    expect(resolveAuditOutcome('cancelled', 'success')).toBe('cancelled');
    expect(resolveAuditOutcome('success', 'cancelled')).toBe('cancelled');
    expect(resolveAuditOutcome('cancelled', 'cancelled')).toBe('cancelled');
    expect(resolveAuditOutcome('cancelled', undefined)).toBe('cancelled');
  });

  it('returns success when both tools pass or when single tool passes', () => {
    expect(resolveAuditOutcome('success', 'success')).toBe('success');
    expect(resolveAuditOutcome('success', undefined)).toBe('success');
    expect(resolveAuditOutcome(undefined, 'success')).toBe('success');
  });
});
