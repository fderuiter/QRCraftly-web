/**
 * Turns the nightly dependency audit result into one GitHub issue, replacing the
 * SMTP failure email (GitHub issue #1184).
 *
 * - Audit failed, no alert open: opens "Dependency audit failing", assigned to
 *   the owner, with a summary of the failing ecosystem(s) (`pnpm audit --json`,
 *   `pip-audit --format json`, or both) and the run link.
 * - Audit failed, alert already open: comments on it with the new summary.
 * - Audit passed, alert open: comments "Audit passing again" and closes it.
 * - Anything else (passed with no alert, cancelled, skipped): does nothing.
 *
 * The alert is found by a hidden marker in its body, so renaming the issue is safe.
 * Inputs come from the step's `env:` block: AUDIT_OUTCOME (`success` or
 * `failure`), PNPM_AUDIT_REPORT, PYTHON_AUDIT_OUTCOME, PYTHON_AUDIT_REPORT,
 * RUN_URL, and GH_TOKEN.
 */

import fs from 'node:fs';
import { execBinary } from '../utils/execHelper.js';
import { findOpenAlert as findAlert, runGh, syncAlertIssue } from './alert_issue.js';

export { runGh };

export const MARKER = '<!-- dependency-audit -->';
export const TITLE = 'Dependency audit failing';
const LABELS = ['bug', 'area:ci', 'priority:P1'];
const MAX_ROWS = 50;
const SEVERITY_ORDER = ['critical', 'high', 'moderate', 'low', 'info'];

/**
 * @typedef {{ module_name?: string, severity?: string, title?: string, url?: string,
 *   vulnerable_versions?: string, patched_versions?: string }} Advisory
 * @typedef {{ spec?: string, publishedAt?: string, ageHours?: number, thresholdHours?: number }} StaleReleaseAgeExclusion
 * @typedef {{
 *   minimumReleaseAgeExclude?: StaleReleaseAgeExclusion[],
 *   ignoreGhsas?: string[],
 *   ignoreCves?: string[],
 * }} StaleSuppressions
 * @typedef {{ id?: string, fix_versions?: string[] }} PipAuditVuln
 * @typedef {{ name?: string, version?: string, vulns?: PipAuditVuln[] }} PipAuditDependency
 */

/**
 * Escapes text for a Markdown table cell.
 * @param {unknown} value
 * @returns {string}
 */
function cell(value) {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .trim();
}

/**
 * Builds the Markdown section for stale suppressions in `pnpm-workspace.yaml`.
 * @param {StaleSuppressions | undefined} stale
 * @returns {string}
 */
function formatStaleSuppressions(stale) {
  if (!stale || typeof stale !== 'object') return '';
  const releaseAge = Array.isArray(stale.minimumReleaseAgeExclude)
    ? stale.minimumReleaseAgeExclude
    : [];
  const ignoreGhsas = Array.isArray(stale.ignoreGhsas) ? stale.ignoreGhsas : [];
  const ignoreCves = Array.isArray(stale.ignoreCves) ? stale.ignoreCves : [];

  /** @type {string[]} */
  const rows = [];
  for (const entry of releaseAge) {
    const detail =
      typeof entry?.ageHours === 'number' && typeof entry?.thresholdHours === 'number'
        ? `published ${entry.publishedAt ?? 'unknown'} (${entry.ageHours}h > ${entry.thresholdHours}h)`
        : `published ${entry?.publishedAt ?? 'unknown'}`;
    rows.push(
      `| \`minimumReleaseAgeExclude\` | \`${cell(entry?.spec)}\` | ${cell(detail)} |`
    );
  }
  for (const ghsa of ignoreGhsas) {
    rows.push(
      `| \`auditConfig.ignoreGhsas\` | \`${cell(ghsa)}\` | No longer reported against \`pnpm-lock.yaml\` |`
    );
  }
  for (const cve of ignoreCves) {
    rows.push(
      `| \`auditConfig.ignoreCves\` | \`${cell(cve)}\` | No longer reported against \`pnpm-lock.yaml\` |`
    );
  }

  if (rows.length === 0) return '';

  const shown = rows.slice(0, MAX_ROWS);
  const more =
    rows.length > MAX_ROWS
      ? `\n\n${rows.length - MAX_ROWS} more stale suppressions are in the run log.`
      : '';

  return (
    [
      `Stale suppressions in \`pnpm-workspace.yaml\`: ${rows.length}.`,
      '',
      '| Section | Entry | Reason |',
      '| --- | --- | --- |',
      ...shown,
    ].join('\n') + more
  );
}

/**
 * Builds the Markdown summary of a `pnpm audit --json` report (including any
 * `staleSuppressions` appended by `scripts/ci/pnpm_audit.js`).
 * @param {string | null} reportJson
 * @returns {string}
 */
export function summarizeAudit(reportJson) {
  /** @type {{ advisories?: Record<string, Advisory>, metadata?: { vulnerabilities?: Record<string, number> }, staleSuppressions?: StaleSuppressions }} */
  let report;
  try {
    report = JSON.parse(reportJson ?? '');
  } catch {
    return 'The audit report could not be read. The run log has the details.';
  }

  const counts = report.metadata?.vulnerabilities ?? {};
  const totals = SEVERITY_ORDER.filter(level => (counts[level] ?? 0) > 0)
    .map(level => `${counts[level]} ${level}`)
    .join(', ');

  const advisories = Object.values(report.advisories ?? {}).sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity ?? 'info') - SEVERITY_ORDER.indexOf(b.severity ?? 'info')
  );
  const staleSection = formatStaleSuppressions(report.staleSuppressions);

  if (advisories.length === 0 && !staleSection) {
    return 'The audit failed without listing any advisories. The run log has the details.';
  }

  /** @type {string[]} */
  const sections = [];

  if (advisories.length > 0) {
    const rows = advisories
      .slice(0, MAX_ROWS)
      .map(
        a =>
          `| ${cell(a.module_name)} | ${cell(a.severity)} | ${a.url ? `[${cell(a.title)}](${cell(a.url)})` : cell(a.title)} | ${cell(a.vulnerable_versions)} | ${cell(a.patched_versions)} |`
      );
    const more =
      advisories.length > MAX_ROWS ? `\n\n${advisories.length - MAX_ROWS} more advisories are in the run log.` : '';

    sections.push(
      [
        `Vulnerabilities: ${totals || 'none counted'}.`,
        '',
        '| Package | Severity | Advisory | Vulnerable | Patched |',
        '| --- | --- | --- | --- | --- |',
        ...rows,
      ].join('\n') + more
    );
  }

  if (staleSection) {
    sections.push(staleSection);
  }

  return sections.join('\n\n');
}

/**
 * Builds the Markdown summary of a `pip-audit --format json` report.
 * @param {string | null} reportJson
 * @returns {string}
 */
export function summarizePythonAudit(reportJson) {
  /** @type {{ dependencies?: PipAuditDependency[] }} */
  let report;
  try {
    report = JSON.parse(reportJson ?? '');
  } catch {
    return 'The Python audit report could not be read. The run log has the details.';
  }

  if (!report || !Array.isArray(report.dependencies)) {
    return 'The Python audit report could not be read. The run log has the details.';
  }

  /** @type {Array<{ pkg: string, version: string, id: string, fixVersions: string }>} */
  const vulns = [];
  for (const dep of report.dependencies) {
    if (!Array.isArray(dep?.vulns)) continue;
    for (const vuln of dep.vulns) {
      const fixList = Array.isArray(vuln?.fix_versions)
        ? vuln.fix_versions.filter(v => typeof v === 'string' && v.trim().length > 0)
        : [];
      vulns.push({
        pkg: String(dep.name ?? ''),
        version: String(dep.version ?? ''),
        id: String(vuln?.id ?? ''),
        fixVersions: fixList.length > 0 ? fixList.join(', ') : 'none',
      });
    }
  }

  if (vulns.length === 0) {
    return 'The Python audit failed without listing any vulnerabilities. The run log has the details.';
  }

  const rows = vulns
    .slice(0, MAX_ROWS)
    .map(v => `| ${cell(v.pkg)} | ${cell(v.version)} | ${cell(v.id)} | ${cell(v.fixVersions)} |`);
  const more =
    vulns.length > MAX_ROWS ? `\n\n${vulns.length - MAX_ROWS} more vulnerabilities are in the run log.` : '';

  return (
    [
      `Python vulnerabilities: ${vulns.length}.`,
      '',
      '| Package | Installed | CVE | Fix versions |',
      '| --- | --- | --- | --- |',
      ...rows,
    ].join('\n') + more
  );
}

/**
 * Reads the pnpm audit JSON report from `PNPM_AUDIT_REPORT` when present,
 * falling back to running `pnpm audit --json` directly.
 * @param {string | undefined} [reportPath]
 * @returns {string | null}
 */
function readAuditReport(reportPath = process.env.PNPM_AUDIT_REPORT) {
  if (reportPath) {
    try {
      return fs.readFileSync(reportPath, 'utf8');
    } catch {
      // Fall back to invoking pnpm audit directly when the report file is absent.
    }
  }
  try {
    return execBinary('pnpm', ['audit', '--json'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const stdout = /** @type {{ stdout?: unknown }} */ (error).stdout;
    return typeof stdout === 'string' ? stdout : null;
  }
}

/**
 * Reads a `pip-audit --format json` report from disk, returning null if unavailable.
 * @param {string | undefined} reportPath
 * @returns {string | null}
 */
function readPythonAuditReport(reportPath = process.env.PYTHON_AUDIT_REPORT) {
  if (!reportPath) return null;
  try {
    return fs.readFileSync(reportPath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Resolves the overall outcome from Node and Python audit outcomes.
 * @param {string} [nodeOutcome]
 * @param {string} [pythonOutcome]
 * @returns {string}
 */
export function resolveAuditOutcome(nodeOutcome, pythonOutcome) {
  if (nodeOutcome === 'failure' || pythonOutcome === 'failure') {
    return 'failure';
  }
  if (nodeOutcome === 'cancelled' || pythonOutcome === 'cancelled') {
    return 'cancelled';
  }
  if (nodeOutcome === 'success' && (!pythonOutcome || pythonOutcome === 'success')) {
    return 'success';
  }
  if (pythonOutcome === 'success' && (!nodeOutcome || nodeOutcome === 'success')) {
    return 'success';
  }
  return nodeOutcome || pythonOutcome || '';
}

/**
 * Finds the open audit alert's number, or null.
 * @param {(args: string[]) => string} gh
 * @param {string} [marker] Hidden marker that identifies the alert issue.
 * @returns {number | null}
 */
export function findOpenAlert(gh, marker = MARKER) {
  return findAlert(gh, marker);
}

/**
 * Opens, updates or closes the alert issue for one audit outcome.
 * @param {{ outcome?: string, pythonOutcome?: string, runUrl: string, gh?: (args: string[]) => string,
 *   readReport?: () => string | null, readPythonReport?: () => string | null,
 *   log?: (message: string) => void }} options
 * @returns {'opened' | 'commented' | 'closed' | 'none'}
 */
export function syncAuditIssue({
  outcome,
  pythonOutcome,
  runUrl,
  gh = runGh,
  readReport = readAuditReport,
  readPythonReport = readPythonAuditReport,
  log = console.log,
}) {
  const resolvedOutcome = resolveAuditOutcome(outcome, pythonOutcome);
  const nodeFailed = outcome === 'failure';
  const pythonFailed = pythonOutcome === 'failure';

  // Read only the failing ecosystem report(s), and only once.
  let summary = null;
  const failureSummary = () => {
    if (summary !== null) return summary;
    if (nodeFailed && pythonFailed) {
      summary = [
        '### Node (`pnpm audit`)',
        '',
        summarizeAudit(readReport()),
        '',
        '### Python (`pip-audit`)',
        '',
        summarizePythonAudit(readPythonReport()),
      ].join('\n');
    } else if (pythonFailed) {
      summary = summarizePythonAudit(readPythonReport());
    } else {
      summary = summarizeAudit(readReport());
    }
    return summary;
  };

  const openLead =
    nodeFailed && pythonFailed
      ? 'The nightly `pnpm audit --audit-level=moderate` and `pip-audit` checks both found vulnerabilities.'
      : pythonFailed
        ? 'The nightly `pip-audit` check found at least one Python dependency vulnerability.'
        : 'The nightly `pnpm audit --audit-level=moderate` found at least one moderate or higher vulnerability.';

  const commentLead =
    nodeFailed && pythonFailed
      ? 'The nightly `pnpm audit` and `pip-audit` dependency audits are still failing.'
      : pythonFailed
        ? 'The nightly `pip-audit` dependency audit is still failing.'
        : 'The nightly `pnpm audit` dependency audit is still failing.';

  return syncAlertIssue({
    outcome: resolvedOutcome,
    runUrl,
    gh,
    log,
    copy: {
      name: 'Audit',
      marker: MARKER,
      title: TITLE,
      labels: LABELS,
      closeBody: runLine => `Audit passing again.\n\n${runLine}`,
      commentBody: runLine => `${commentLead}\n\n${failureSummary()}\n\n${runLine}`,
      openBody: runLine =>
        [
          openLead,
          '',
          failureSummary(),
          '',
          runLine,
          '',
          'Update or override the affected packages. The next passing run closes this issue.',
        ].join('\n'),
    },
  });
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  syncAuditIssue({
    outcome: process.env.AUDIT_OUTCOME ?? '',
    pythonOutcome: process.env.PYTHON_AUDIT_OUTCOME ?? '',
    runUrl: process.env.RUN_URL ?? '',
  });
}
