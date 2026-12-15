/**
 * Shared Python dependency audit runner for CI workflows (`main.yml` and
 * `audit-moderate.yml`).
 *
 * - Loads temporary CVE suppressions from `scripts/ci/python_audit_ignores.json`.
 * - Runs `pip-audit -r requirements.txt --format json` with `--ignore-vuln` flags.
 * - Optionally writes the filtered JSON report to `--output <path>` (or
 *   `PYTHON_AUDIT_OUTPUT`) for `scripts/ci/audit_issue.js`.
 * - Runs an unignored JSON scan when suppressions are configured so stale CVE
 *   entries are flagged as soon as upstream Semgrep upgrades `mcp` or `wcmatch`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execBinary } from '../utils/execHelper.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
export const DEFAULT_MANIFEST_PATH = path.join(
  import.meta.dirname,
  'python_audit_ignores.json'
);
export const DEFAULT_REQUIREMENTS_PATH = path.join(
  REPO_ROOT,
  'requirements.txt'
);

/**
 * @typedef {{ id: string, package: string, upstreamBlocker: string, reason: string }} IgnoreEntry
 * @typedef {{ status: number, stdout: string, stderr: string }} PipAuditExecResult
 * @typedef {{ id?: string, aliases?: string[], fix_versions?: string[] }} PipAuditVuln
 * @typedef {{ name?: string, version?: string, vulns?: PipAuditVuln[] }} PipAuditDependency
 */

/**
 * Reads and validates the centralized Python CVE suppression manifest.
 * @param {string} [manifestPath]
 * @returns {IgnoreEntry[]}
 */
export function loadIgnoreManifest(manifestPath = DEFAULT_MANIFEST_PATH) {
  const raw = fs.readFileSync(manifestPath, 'utf8');
  /** @type {{ ignores?: unknown }} */
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.ignores)) {
    throw new Error(
      `Invalid Python audit ignore manifest at ${manifestPath}: expected an "ignores" array.`
    );
  }

  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {IgnoreEntry[]} */
  const entries = [];
  for (const item of parsed.ignores) {
    if (!item || typeof item !== 'object') {
      throw new Error(
        `Invalid entry in ${manifestPath}: expected an object with id, package, upstreamBlocker, and reason.`
      );
    }
    const record = /** @type {Record<string, unknown>} */ (item);
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const pkg = typeof record.package === 'string' ? record.package.trim() : '';
    const upstreamBlocker =
      typeof record.upstreamBlocker === 'string'
        ? record.upstreamBlocker.trim()
        : '';
    const reason =
      typeof record.reason === 'string' ? record.reason.trim() : '';

    if (!id || !pkg || !upstreamBlocker || !reason) {
      throw new Error(
        `Invalid entry in ${manifestPath}: id, package, upstreamBlocker, and reason must be non-empty strings.`
      );
    }
    if (seen.has(id)) {
      throw new Error(
        `Duplicate vulnerability ID "${id}" in ${manifestPath}.`
      );
    }
    seen.add(id);
    entries.push({ id, package: pkg, upstreamBlocker, reason });
  }

  return entries;
}

/**
 * Builds the `pip-audit` argument vector for a requirements file and ignore list.
 * @param {{ requirementsPath?: string, ignores?: IgnoreEntry[] }} [options]
 * @returns {string[]}
 */
export function buildPipAuditArgs({
  requirementsPath = DEFAULT_REQUIREMENTS_PATH,
  ignores = [],
} = {}) {
  const args = ['-r', requirementsPath, '--format', 'json'];
  for (const entry of ignores) {
    args.push('--ignore-vuln', entry.id);
  }
  return args;
}

/**
 * Parses `pip-audit --format json` output and returns every reported vulnerability
 * ID and alias. Returns `null` if the output is not valid `pip-audit` JSON.
 * @param {string | null | undefined} reportJson
 * @returns {Set<string> | null}
 */
export function extractReportedVulnIds(reportJson) {
  /** @type {{ dependencies?: PipAuditDependency[] }} */
  let report;
  try {
    report = JSON.parse(reportJson ?? '');
  } catch {
    return null;
  }
  if (!report || !Array.isArray(report.dependencies)) {
    return null;
  }

  /** @type {Set<string>} */
  const ids = new Set();
  for (const dep of report.dependencies) {
    if (!Array.isArray(dep?.vulns)) continue;
    for (const vuln of dep.vulns) {
      if (typeof vuln?.id === 'string' && vuln.id.trim()) {
        ids.add(vuln.id.trim());
      }
      if (Array.isArray(vuln?.aliases)) {
        for (const alias of vuln.aliases) {
          if (typeof alias === 'string' && alias.trim()) {
            ids.add(alias.trim());
          }
        }
      }
    }
  }
  return ids;
}

/**
 * Returns manifest entries whose vulnerability ID is no longer reported by `pip-audit`.
 * @param {IgnoreEntry[]} ignores
 * @param {Set<string>} reportedIds
 * @returns {IgnoreEntry[]}
 */
export function findStaleIgnores(ignores, reportedIds) {
  return ignores.filter((entry) => !reportedIds.has(entry.id));
}

/**
 * Extracts active vulnerabilities from a parsed `pip-audit --format json` report.
 * @param {string | null | undefined} reportJson
 * @returns {Array<{ package: string, version: string, id: string, fixVersions: string[] }> | null}
 */
function extractActiveVulns(reportJson) {
  /** @type {{ dependencies?: PipAuditDependency[] }} */
  let report;
  try {
    report = JSON.parse(reportJson ?? '');
  } catch {
    return null;
  }
  if (!report || !Array.isArray(report.dependencies)) {
    return null;
  }

  /** @type {Array<{ package: string, version: string, id: string, fixVersions: string[] }>} */
  const active = [];
  for (const dep of report.dependencies) {
    if (!Array.isArray(dep?.vulns) || dep.vulns.length === 0) continue;
    for (const vuln of dep.vulns) {
      active.push({
        package: String(dep.name ?? ''),
        version: String(dep.version ?? ''),
        id: String(vuln?.id ?? ''),
        fixVersions: Array.isArray(vuln?.fix_versions)
          ? vuln.fix_versions.map((v) => String(v))
          : [],
      });
    }
  }
  return active;
}

/**
 * Executes `pip-audit` via `execBinary` and returns its exit status and output streams.
 * @param {string[]} args
 * @returns {PipAuditExecResult}
 */
export function runPipAudit(args) {
  try {
    const stdout = execBinary('pip-audit', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
    return { status: 0, stdout: typeof stdout === 'string' ? stdout : '', stderr: '' };
  } catch (error) {
    const failure = /** @type {{ status?: unknown, stdout?: unknown, stderr?: unknown, message?: unknown }} */ (
      error
    );
    const status = typeof failure.status === 'number' ? failure.status : 1;
    const stdout = typeof failure.stdout === 'string' ? failure.stdout : '';
    const stderr =
      typeof failure.stderr === 'string' && failure.stderr.length > 0
        ? failure.stderr
        : typeof failure.message === 'string'
          ? failure.message
          : '';
    return { status, stdout, stderr };
  }
}

/**
 * Parses CLI arguments (`--output`, `--manifest`, `--requirements`).
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ outputPath: string | null, manifestPath: string, requirementsPath: string }}
 */
export function parseCliArgs(argv, env = process.env) {
  let outputPath = env.PYTHON_AUDIT_OUTPUT?.trim() || null;
  let manifestPath = DEFAULT_MANIFEST_PATH;
  let requirementsPath = DEFAULT_REQUIREMENTS_PATH;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--output' && i + 1 < argv.length) {
      outputPath = argv[++i];
    } else if (arg.startsWith('--output=')) {
      outputPath = arg.slice('--output='.length);
    } else if (arg === '--manifest' && i + 1 < argv.length) {
      manifestPath = argv[++i];
    } else if (arg.startsWith('--manifest=')) {
      manifestPath = arg.slice('--manifest='.length);
    } else if (arg === '--requirements' && i + 1 < argv.length) {
      requirementsPath = argv[++i];
    } else if (arg.startsWith('--requirements=')) {
      requirementsPath = arg.slice('--requirements='.length);
    }
  }

  return { outputPath, manifestPath, requirementsPath };
}

/**
 * Runs the Python dependency audit with centralized suppressions and staleness checks.
 * @param {{
 *   manifestPath?: string,
 *   requirementsPath?: string,
 *   outputPath?: string | null,
 *   execPipAudit?: (args: string[]) => PipAuditExecResult,
 *   log?: (message: string) => void,
 *   errorLog?: (message: string) => void,
 * }} [options]
 * @returns {{
 *   exitCode: number,
 *   activeVulns: Array<{ package: string, version: string, id: string, fixVersions: string[] }>,
 *   staleIgnores: IgnoreEntry[],
 *   reportJson: string,
 * }}
 */
export function runPythonAudit({
  manifestPath = DEFAULT_MANIFEST_PATH,
  requirementsPath = DEFAULT_REQUIREMENTS_PATH,
  outputPath = null,
  execPipAudit = runPipAudit,
  log = console.log,
  errorLog = console.error,
} = {}) {
  const ignores = loadIgnoreManifest(manifestPath);
  const filteredArgs = buildPipAuditArgs({ requirementsPath, ignores });
  const primary = execPipAudit(filteredArgs);

  const activeVulns = extractActiveVulns(primary.stdout);
  if (outputPath && primary.stdout.trim().length > 0) {
    fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
    fs.writeFileSync(outputPath, primary.stdout, 'utf8');
  }

  if (activeVulns === null) {
    errorLog(
      `::error::pip-audit failed without producing a valid JSON report (exit ${primary.status}).`
    );
    if (primary.stderr.trim()) {
      errorLog(primary.stderr.trim());
    }
    return {
      exitCode: primary.status || 1,
      activeVulns: [],
      staleIgnores: [],
      reportJson: primary.stdout,
    };
  }

  if (activeVulns.length > 0) {
    errorLog(
      `::error::pip-audit found ${activeVulns.length} unignored Python vulnerability(ies):`
    );
    for (const vuln of activeVulns) {
      const fixes =
        vuln.fixVersions.length > 0 ? vuln.fixVersions.join(', ') : 'none';
      errorLog(
        `  - ${vuln.package}==${vuln.version}: ${vuln.id} (fix: ${fixes})`
      );
    }
  } else {
    log(
      `Python dependency audit passed (${ignores.length} suppressed CVE(s) from manifest).`
    );
  }

  /** @type {IgnoreEntry[]} */
  let staleIgnores = [];
  if (ignores.length > 0) {
    const unignoredArgs = buildPipAuditArgs({ requirementsPath, ignores: [] });
    const baseline = execPipAudit(unignoredArgs);
    const reportedIds = extractReportedVulnIds(baseline.stdout);
    if (reportedIds === null) {
      errorLog(
        `::error::pip-audit staleness scan failed without producing a valid JSON report (exit ${baseline.status}).`
      );
      if (baseline.stderr.trim()) {
        errorLog(baseline.stderr.trim());
      }
      return {
        exitCode: baseline.status || 1,
        activeVulns,
        staleIgnores: [],
        reportJson: primary.stdout,
      };
    }

    staleIgnores = findStaleIgnores(ignores, reportedIds);
    if (staleIgnores.length > 0) {
      errorLog(
        `::error::Stale Python audit suppression(s) in scripts/ci/python_audit_ignores.json are no longer reported against requirements.txt:`
      );
      for (const entry of staleIgnores) {
        errorLog(
          `  - ${entry.id} (${entry.package}): ${entry.upstreamBlocker}`
        );
      }
      errorLog(
        'Remove resolved CVE entries from scripts/ci/python_audit_ignores.json.'
      );
    }
  }

  const exitCode =
    primary.status !== 0 || activeVulns.length > 0 || staleIgnores.length > 0
      ? 1
      : 0;
  return {
    exitCode,
    activeVulns,
    staleIgnores,
    reportJson: primary.stdout,
  };
}

if (
  process.argv[1] &&
  import.meta.filename === fs.realpathSync(process.argv[1])
) {
  const cli = parseCliArgs(process.argv.slice(2));
  const result = runPythonAudit(cli);
  if (result.exitCode !== 0) {
    process.exit(result.exitCode);
  }
}
