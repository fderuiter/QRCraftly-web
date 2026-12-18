/**
 * Shared Node dependency audit and suppression staleness runner for CI
 * workflows (`main.yml` via `.github/actions/dependency-audits` and
 * `audit-moderate.yml`).
 *
 * - Runs `pnpm audit --json --audit-level=<level>` against the workspace.
 * - Parses `minimumReleaseAge`, `minimumReleaseAgeExclude`, and `auditConfig`
 *   (`ignoreGhsas` and `ignoreCves`) from `pnpm-workspace.yaml`.
 * - Verifies npm registry publish timestamps for `minimumReleaseAgeExclude`
 *   entries and flags any entry older than `minimumReleaseAge` plus a
 *   configurable grace buffer (default 48 hours).
 * - When `auditConfig.ignoreGhsas` or `auditConfig.ignoreCves` is non-empty,
 *   runs an isolated unignored `pnpm audit --json` baseline scan (without
 *   mutating the tracked `pnpm-workspace.yaml`) and flags any entry that is no
 *   longer reported against `pnpm-lock.yaml`.
 * - Optionally writes the JSON audit report (augmented with `staleSuppressions`)
 *   to `--output <path>` (or `PNPM_AUDIT_OUTPUT`) for `scripts/ci/audit_issue.js`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execBinary } from '../utils/execHelper.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
export const DEFAULT_WORKSPACE_PATH = path.join(REPO_ROOT, 'pnpm-workspace.yaml');
export const DEFAULT_PACKAGE_JSON_PATH = path.join(REPO_ROOT, 'package.json');
export const DEFAULT_LOCKFILE_PATH = path.join(REPO_ROOT, 'pnpm-lock.yaml');
export const DEFAULT_AUDIT_LEVEL = 'high';
export const DEFAULT_GRACE_HOURS = 48;
export const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org';
const REGISTRY_TIMEOUT_MS = 15_000;
const VALID_AUDIT_LEVELS = new Set(['low', 'moderate', 'high', 'critical']);

/**
 * @typedef {{
 *   minimumReleaseAge: number | null,
 *   minimumReleaseAgeExclude: string[],
 *   auditConfig: { ignoreGhsas: string[], ignoreCves: string[] },
 * }} WorkspaceAuditSettings
 * @typedef {{ status: number, stdout: string, stderr: string }} PnpmAuditExecResult
 * @typedef {{
 *   module_name?: string,
 *   severity?: string,
 *   title?: string,
 *   url?: string,
 *   github_advisory_id?: string,
 *   cves?: string[],
 *   vulnerable_versions?: string,
 *   patched_versions?: string,
 * }} PnpmAdvisory
 * @typedef {{
 *   advisories?: Record<string, PnpmAdvisory>,
 *   metadata?: { vulnerabilities?: Record<string, number> },
 * }} PnpmAuditReport
 * @typedef {{
 *   spec: string,
 *   name: string,
 *   version: string,
 *   publishedAt: string,
 *   ageHours: number,
 *   thresholdHours: number,
 * }} StaleReleaseAgeEntry
 * @typedef {{
 *   minimumReleaseAgeExclude: StaleReleaseAgeEntry[],
 *   ignoreGhsas: string[],
 *   ignoreCves: string[],
 * }} StaleSuppressions
 */

/**
 * Strips surrounding YAML quotes and trailing inline comments from a scalar value.
 * @param {string} raw
 * @returns {string}
 */
function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"')) {
    const endQuote = trimmed.indexOf('"', 1);
    if (endQuote !== -1) return trimmed.slice(1, endQuote).trim();
  }
  if (trimmed.startsWith("'")) {
    const endQuote = trimmed.indexOf("'", 1);
    if (endQuote !== -1) return trimmed.slice(1, endQuote).trim();
  }
  const commentIndex = trimmed.indexOf(' #');
  return (commentIndex === -1 ? trimmed : trimmed.slice(0, commentIndex)).trim();
}

/**
 * Parses `minimumReleaseAge`, `minimumReleaseAgeExclude`, and `auditConfig`
 * (`ignoreGhsas`, `ignoreCves`) from `pnpm-workspace.yaml` text.
 * @param {string} yamlContent
 * @returns {WorkspaceAuditSettings}
 */
export function parseWorkspaceConfig(yamlContent) {
  /** @type {number | null} */
  let minimumReleaseAge = null;
  /** @type {string[]} */
  const minimumReleaseAgeExclude = [];
  /** @type {string[]} */
  const ignoreGhsas = [];
  /** @type {string[]} */
  const ignoreCves = [];

  let topSection = '';
  let auditSubSection = '';

  for (const rawLine of yamlContent.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    if (indent === 0) {
      auditSubSection = '';
      const kv = /^([A-Za-z0-9_-]+):(?:\s*(.*))?$/.exec(trimmed);
      if (!kv) {
        topSection = '';
        continue;
      }
      const [, fieldName, rawVal = ''] = kv;
      const value = unquoteYamlScalar(rawVal);

      if (fieldName === 'minimumReleaseAge') {
        topSection = '';
        if (value.length > 0) {
          const parsed = Number(value);
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error(`Invalid minimumReleaseAge value in pnpm-workspace.yaml: "${value}".`);
          }
          minimumReleaseAge = parsed;
        }
      } else if (fieldName === 'minimumReleaseAgeExclude') {
        topSection = value === '[]' ? '' : 'minimumReleaseAgeExclude';
      } else if (fieldName === 'auditConfig') {
        topSection = value === '{}' ? '' : 'auditConfig';
      } else {
        topSection = '';
      }
      continue;
    }

    if (topSection === 'minimumReleaseAgeExclude') {
      const listMatch = /^-\s+(.+)$/.exec(trimmed);
      if (listMatch) {
        const entry = unquoteYamlScalar(listMatch[1]);
        if (entry) minimumReleaseAgeExclude.push(entry);
      }
      continue;
    }

    if (topSection === 'auditConfig') {
      const subKv = /^([A-Za-z0-9_-]+):(?:\s*(.*))?$/.exec(trimmed);
      if (subKv && !trimmed.startsWith('-')) {
        const [, subName, rawVal = ''] = subKv;
        const value = unquoteYamlScalar(rawVal);
        if (subName === 'ignoreGhsas' || subName === 'ignoreCves') {
          auditSubSection = value === '[]' ? '' : subName;
        } else {
          auditSubSection = '';
        }
        continue;
      }

      const listMatch = /^-\s+(.+)$/.exec(trimmed);
      if (listMatch && auditSubSection) {
        const entry = unquoteYamlScalar(listMatch[1]);
        if (entry) {
          if (auditSubSection === 'ignoreGhsas') ignoreGhsas.push(entry);
          if (auditSubSection === 'ignoreCves') ignoreCves.push(entry);
        }
      }
    }
  }

  return {
    minimumReleaseAge,
    minimumReleaseAgeExclude,
    auditConfig: { ignoreGhsas, ignoreCves },
  };
}

/**
 * Loads and parses `pnpm-workspace.yaml` from disk.
 * @param {string} [workspacePath]
 * @returns {WorkspaceAuditSettings}
 */
export function loadWorkspaceConfig(workspacePath = DEFAULT_WORKSPACE_PATH) {
  const raw = fs.readFileSync(workspacePath, 'utf8');
  return parseWorkspaceConfig(raw);
}

/**
 * Returns a copy of `pnpm-workspace.yaml` with the top-level `auditConfig:`
 * block removed so an isolated baseline audit runs without advisory ignores.
 * @param {string} yamlContent
 * @returns {string}
 */
export function stripAuditConfig(yamlContent) {
  const lines = yamlContent.split(/\r?\n/);
  /** @type {string[]} */
  const kept = [];
  let skipping = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;

    if (indent === 0 && trimmed.length > 0 && !trimmed.startsWith('#')) {
      if (/^auditConfig:(?:\s|$)/.test(trimmed)) {
        skipping = true;
        continue;
      }
      skipping = false;
    }

    if (!skipping) {
      kept.push(line);
    }
  }

  return `${kept.join('\n').trimEnd()}\n`;
}

/**
 * Parses an exact pinned `package@version` specifier from `minimumReleaseAgeExclude`.
 * Returns `null` if the specifier does not include both a package name and exact version.
 * @param {string} spec
 * @returns {{ name: string, version: string, raw: string } | null}
 */
export function parsePackageVersionSpec(spec) {
  const trimmed = spec.trim();
  if (!trimmed) return null;

  const lastAt = trimmed.lastIndexOf('@');
  if (trimmed.startsWith('@')) {
    const slashIdx = trimmed.indexOf('/');
    if (slashIdx <= 1 || lastAt <= slashIdx + 1) return null;
  } else if (lastAt <= 0) {
    return null;
  }

  const name = trimmed.slice(0, lastAt).trim();
  const version = trimmed.slice(lastAt + 1).trim();
  if (!name || !version) return null;

  return { name, version, raw: trimmed };
}

/**
 * Builds the `pnpm audit` CLI argument vector.
 * @param {{ auditLevel?: string | null }} [options]
 * @returns {string[]}
 */
export function buildPnpmAuditArgs({ auditLevel = DEFAULT_AUDIT_LEVEL } = {}) {
  const args = ['audit', '--json'];
  if (auditLevel) {
    args.push(`--audit-level=${auditLevel}`);
  }
  return args;
}

/**
 * Parses `pnpm audit --json` stdout and validates that it is a valid audit report.
 * Returns `null` if the output is empty, unparseable, or not an audit report object.
 * @param {string | null | undefined} reportJson
 * @returns {PnpmAuditReport | null}
 */
export function parsePnpmAuditReport(reportJson) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(reportJson ?? '');
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const record = /** @type {Record<string, unknown>} */ (parsed);
  if (
    !record.advisories ||
    typeof record.advisories !== 'object' ||
    Array.isArray(record.advisories)
  ) {
    return null;
  }
  return /** @type {PnpmAuditReport} */ (parsed);
}

/**
 * Extracts all GHSA and CVE identifiers reported in a parsed `pnpm audit --json` report.
 * @param {PnpmAuditReport} report
 * @returns {Set<string>}
 */
export function extractReportedAdvisoryIds(report) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const advisory of Object.values(report.advisories ?? {})) {
    if (!advisory || typeof advisory !== 'object') continue;
    if (typeof advisory.github_advisory_id === 'string' && advisory.github_advisory_id.trim()) {
      ids.add(advisory.github_advisory_id.trim());
    }
    if (typeof advisory.url === 'string') {
      const urlMatch = /(GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})/i.exec(advisory.url);
      if (urlMatch) ids.add(urlMatch[1]);
    }
    if (Array.isArray(advisory.cves)) {
      for (const cve of advisory.cves) {
        if (typeof cve === 'string' && cve.trim()) {
          ids.add(cve.trim());
        }
      }
    }
  }
  return ids;
}

/**
 * Returns `auditConfig.ignoreGhsas` and `auditConfig.ignoreCves` entries that are
 * no longer reported by an unignored `pnpm audit --json` baseline scan.
 * @param {{ ignoreGhsas: string[], ignoreCves: string[] }} auditConfig
 * @param {Set<string>} reportedIds
 * @returns {{ staleGhsas: string[], staleCves: string[] }}
 */
export function findStaleAuditIgnores(auditConfig, reportedIds) {
  const staleGhsas = auditConfig.ignoreGhsas.filter((id) => !reportedIds.has(id));
  const staleCves = auditConfig.ignoreCves.filter((id) => !reportedIds.has(id));
  return { staleGhsas, staleCves };
}

/**
 * Fetches the ISO-8601 publish timestamp for a package version from the npm registry.
 * Fails closed by throwing an error on HTTP failures, invalid JSON, or missing timestamps.
 * @param {string} packageName
 * @param {string} version
 * @param {{
 *   registryUrl?: string,
 *   fetchImpl?: typeof fetch,
 *   cache?: Map<string, Record<string, unknown>>,
 * }} [options]
 * @returns {Promise<string>}
 */
export async function fetchPackagePublishTime(
  packageName,
  version,
  {
    registryUrl = DEFAULT_REGISTRY_URL,
    fetchImpl = globalThis.fetch,
    cache = new Map(),
  } = {}
) {
  let metadata = cache.get(packageName);
  if (!metadata) {
    const baseUrl = registryUrl.replace(/\/+$/, '');
    const url = `${baseUrl}/${encodeURIComponent(packageName)}`;
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: 'application/json' },
        signal: globalThis.AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to fetch npm registry metadata for ${packageName}: ${message}`);
    }

    if (!response.ok) {
      throw new Error(
        `npm registry returned HTTP ${response.status} for ${packageName} (${url}).`
      );
    }

    /** @type {unknown} */
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(`npm registry returned invalid JSON for ${packageName} (${url}).`);
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error(`npm registry returned malformed metadata for ${packageName} (${url}).`);
    }

    metadata = /** @type {Record<string, unknown>} */ (body);
    cache.set(packageName, metadata);
  }

  const timeMap = metadata.time;
  if (!timeMap || typeof timeMap !== 'object' || Array.isArray(timeMap)) {
    throw new Error(`npm registry metadata for ${packageName} is missing a "time" map.`);
  }

  const publishedAt = /** @type {Record<string, unknown>} */ (timeMap)[version];
  if (typeof publishedAt !== 'string' || !publishedAt.trim()) {
    throw new Error(
      `npm registry metadata for ${packageName} has no publish timestamp for version "${version}".`
    );
  }

  if (Number.isNaN(Date.parse(publishedAt))) {
    throw new Error(
      `npm registry returned an unparseable publish timestamp "${publishedAt}" for ${packageName}@${version}.`
    );
  }

  return publishedAt;
}

/**
 * Checks all `minimumReleaseAgeExclude` entries against npm registry publish times
 * and returns any entry whose age exceeds `minimumReleaseAge` plus `graceHours`.
 * @param {{
 *   entries: string[],
 *   minimumReleaseAgeMinutes: number | null,
 *   graceHours?: number,
 *   nowMs?: number,
 *   registryUrl?: string,
 *   fetchPublishTime?: (packageName: string, version: string) => Promise<string>,
 *   fetchImpl?: typeof fetch,
 * }} options
 * @returns {Promise<StaleReleaseAgeEntry[]>}
 */
export async function findStaleReleaseAgeExclusions({
  entries,
  minimumReleaseAgeMinutes,
  graceHours = DEFAULT_GRACE_HOURS,
  nowMs = Date.now(),
  registryUrl = DEFAULT_REGISTRY_URL,
  fetchPublishTime,
  fetchImpl = globalThis.fetch,
}) {
  if (entries.length === 0) return [];

  if (minimumReleaseAgeMinutes === null || !Number.isFinite(minimumReleaseAgeMinutes)) {
    throw new Error(
      'minimumReleaseAgeExclude is configured in pnpm-workspace.yaml, but minimumReleaseAge is missing.'
    );
  }

  const thresholdMs = minimumReleaseAgeMinutes * 60_000 + graceHours * 3_600_000;
  const thresholdHours = Number((thresholdMs / 3_600_000).toFixed(1));
  /** @type {Map<string, Record<string, unknown>>} */
  const cache = new Map();
  const resolveTime =
    fetchPublishTime ??
    ((pkg, ver) => fetchPackagePublishTime(pkg, ver, { registryUrl, fetchImpl, cache }));

  /** @type {StaleReleaseAgeEntry[]} */
  const stale = [];

  for (const spec of entries) {
    const parsed = parsePackageVersionSpec(spec);
    if (!parsed) {
      throw new Error(
        `Unsupported minimumReleaseAgeExclude entry "${spec}" in pnpm-workspace.yaml: expected an exact "package@version" specifier.`
      );
    }

    const publishedAt = await resolveTime(parsed.name, parsed.version);
    const publishedMs = Date.parse(publishedAt);
    if (Number.isNaN(publishedMs)) {
      throw new Error(
        `Unparseable publish timestamp "${publishedAt}" for ${parsed.name}@${parsed.version}.`
      );
    }

    const ageMs = nowMs - publishedMs;
    if (ageMs > thresholdMs) {
      stale.push({
        spec: parsed.raw,
        name: parsed.name,
        version: parsed.version,
        publishedAt,
        ageHours: Math.floor(ageMs / 3_600_000),
        thresholdHours,
      });
    }
  }

  return stale;
}

/**
 * Executes `pnpm` via `execBinary` and returns its exit status and output streams.
 * @param {string[]} args
 * @param {{ cwd?: string }} [options]
 * @returns {PnpmAuditExecResult}
 */
export function runPnpmCommand(args, { cwd = REPO_ROOT } = {}) {
  try {
    const stdout = execBinary('pnpm', args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
    return { status: 0, stdout: typeof stdout === 'string' ? stdout : '', stderr: '' };
  } catch (error) {
    const failure =
      /** @type {{ status?: unknown, stdout?: unknown, stderr?: unknown, message?: unknown }} */ (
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
 * Runs an isolated unignored `pnpm audit --json` baseline scan in a temporary
 * directory without modifying the tracked `pnpm-workspace.yaml`.
 * @param {{
 *   workspacePath?: string,
 *   packageJsonPath?: string,
 *   lockfilePath?: string,
 *   execPnpmAudit?: (args: string[], options?: { cwd?: string }) => PnpmAuditExecResult,
 * }} [options]
 * @returns {PnpmAuditExecResult}
 */
export function runUnignoredBaselineAudit({
  workspacePath = DEFAULT_WORKSPACE_PATH,
  packageJsonPath = DEFAULT_PACKAGE_JSON_PATH,
  lockfilePath = DEFAULT_LOCKFILE_PATH,
  execPnpmAudit = runPnpmCommand,
} = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnpm-audit-baseline-'));
  try {
    fs.copyFileSync(packageJsonPath, path.join(tempDir, 'package.json'));
    fs.copyFileSync(lockfilePath, path.join(tempDir, 'pnpm-lock.yaml'));
    const workspaceRaw = fs.readFileSync(workspacePath, 'utf8');
    fs.writeFileSync(
      path.join(tempDir, 'pnpm-workspace.yaml'),
      stripAuditConfig(workspaceRaw),
      'utf8'
    );
    return execPnpmAudit(buildPnpmAuditArgs({ auditLevel: null }), { cwd: tempDir });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Parses CLI arguments (`--audit-level`, `--output`, `--grace-hours`, `--workspace`, `--registry`).
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{
 *   auditLevel: string,
 *   outputPath: string | null,
 *   graceHours: number,
 *   workspacePath: string,
 *   registryUrl: string,
 * }}
 */
export function parseCliArgs(argv, env = process.env) {
  let auditLevel = DEFAULT_AUDIT_LEVEL;
  let outputPath = env.PNPM_AUDIT_OUTPUT?.trim() || null;
  let graceHoursRaw = env.PNPM_AUDIT_GRACE_HOURS?.trim() || String(DEFAULT_GRACE_HOURS);
  let workspacePath = DEFAULT_WORKSPACE_PATH;
  let registryUrl = DEFAULT_REGISTRY_URL;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--audit-level' && i + 1 < argv.length) {
      auditLevel = argv[++i];
    } else if (arg.startsWith('--audit-level=')) {
      auditLevel = arg.slice('--audit-level='.length);
    } else if (arg === '--output' && i + 1 < argv.length) {
      outputPath = argv[++i];
    } else if (arg.startsWith('--output=')) {
      outputPath = arg.slice('--output='.length);
    } else if (arg === '--grace-hours' && i + 1 < argv.length) {
      graceHoursRaw = argv[++i];
    } else if (arg.startsWith('--grace-hours=')) {
      graceHoursRaw = arg.slice('--grace-hours='.length);
    } else if (arg === '--workspace' && i + 1 < argv.length) {
      workspacePath = argv[++i];
    } else if (arg.startsWith('--workspace=')) {
      workspacePath = arg.slice('--workspace='.length);
    } else if (arg === '--registry' && i + 1 < argv.length) {
      registryUrl = argv[++i];
    } else if (arg.startsWith('--registry=')) {
      registryUrl = arg.slice('--registry='.length);
    }
  }

  if (!VALID_AUDIT_LEVELS.has(auditLevel)) {
    throw new Error(
      `Invalid --audit-level "${auditLevel}": expected one of ${Array.from(VALID_AUDIT_LEVELS).join(', ')}.`
    );
  }

  const graceHours = Number(graceHoursRaw);
  if (!Number.isFinite(graceHours) || graceHours < 0) {
    throw new Error(
      `Invalid --grace-hours "${graceHoursRaw}": expected a non-negative number.`
    );
  }

  return { auditLevel, outputPath, graceHours, workspacePath, registryUrl };
}

/**
 * Runs the pnpm dependency audit and checks for stale `minimumReleaseAgeExclude`
 * and `auditConfig` suppressions in `pnpm-workspace.yaml`.
 * @param {{
 *   auditLevel?: string,
 *   outputPath?: string | null,
 *   graceHours?: number,
 *   workspacePath?: string,
 *   packageJsonPath?: string,
 *   lockfilePath?: string,
 *   registryUrl?: string,
 *   nowMs?: number,
 *   execPnpmAudit?: (args: string[], options?: { cwd?: string }) => PnpmAuditExecResult,
 *   fetchPublishTime?: (packageName: string, version: string) => Promise<string>,
 *   fetchImpl?: typeof fetch,
 *   log?: (message: string) => void,
 *   errorLog?: (message: string) => void,
 * }} [options]
 * @returns {Promise<{
 *   exitCode: number,
 *   activeAdvisories: PnpmAdvisory[],
 *   staleSuppressions: StaleSuppressions,
 *   reportJson: string,
 * }>}
 */
export async function runPnpmAudit({
  auditLevel = DEFAULT_AUDIT_LEVEL,
  outputPath = null,
  graceHours = DEFAULT_GRACE_HOURS,
  workspacePath = DEFAULT_WORKSPACE_PATH,
  packageJsonPath = DEFAULT_PACKAGE_JSON_PATH,
  lockfilePath = DEFAULT_LOCKFILE_PATH,
  registryUrl = DEFAULT_REGISTRY_URL,
  nowMs = Date.now(),
  execPnpmAudit = runPnpmCommand,
  fetchPublishTime,
  fetchImpl = globalThis.fetch,
  log = console.log,
  errorLog = console.error,
} = {}) {
  const workspaceDir = path.dirname(path.resolve(workspacePath));
  const resolvedPackageJson =
    packageJsonPath === DEFAULT_PACKAGE_JSON_PATH && workspacePath !== DEFAULT_WORKSPACE_PATH
      ? path.join(workspaceDir, 'package.json')
      : packageJsonPath;
  const resolvedLockfile =
    lockfilePath === DEFAULT_LOCKFILE_PATH && workspacePath !== DEFAULT_WORKSPACE_PATH
      ? path.join(workspaceDir, 'pnpm-lock.yaml')
      : lockfilePath;

  /** @type {StaleSuppressions} */
  const staleSuppressions = {
    minimumReleaseAgeExclude: [],
    ignoreGhsas: [],
    ignoreCves: [],
  };

  let workspaceConfig;
  try {
    workspaceConfig = loadWorkspaceConfig(workspacePath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errorLog(`::error::Failed to parse ${workspacePath}: ${message}`);
    return { exitCode: 1, activeAdvisories: [], staleSuppressions, reportJson: '' };
  }

  const primaryArgs = buildPnpmAuditArgs({ auditLevel });
  const primary = execPnpmAudit(primaryArgs, { cwd: workspaceDir });
  const primaryReport = parsePnpmAuditReport(primary.stdout);

  if (primaryReport === null) {
    errorLog(
      `::error::pnpm audit failed without producing a valid JSON report (exit ${primary.status}).`
    );
    if (primary.stderr.trim()) {
      errorLog(primary.stderr.trim());
    }
    return {
      exitCode: primary.status || 1,
      activeAdvisories: [],
      staleSuppressions,
      reportJson: primary.stdout,
    };
  }

  const activeAdvisories = Object.values(primaryReport.advisories ?? {});
  if (activeAdvisories.length > 0) {
    errorLog(
      `::error::pnpm audit (--audit-level=${auditLevel}) found ${activeAdvisories.length} active advisory(ies):`
    );
    for (const advisory of activeAdvisories) {
      const id = advisory.github_advisory_id ?? advisory.url ?? 'unknown';
      errorLog(
        `  - ${advisory.module_name ?? 'unknown'} (${advisory.severity ?? 'unknown'}): ${advisory.title ?? id} [${id}]`
      );
    }
  } else {
    log(`Node dependency audit passed (--audit-level=${auditLevel}).`);
  }

  let checkError = false;

  if (workspaceConfig.minimumReleaseAgeExclude.length > 0) {
    try {
      staleSuppressions.minimumReleaseAgeExclude = await findStaleReleaseAgeExclusions({
        entries: workspaceConfig.minimumReleaseAgeExclude,
        minimumReleaseAgeMinutes: workspaceConfig.minimumReleaseAge,
        graceHours,
        nowMs,
        registryUrl,
        fetchPublishTime,
        fetchImpl,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errorLog(`::error::minimumReleaseAgeExclude staleness check failed: ${message}`);
      checkError = true;
    }

    for (const entry of staleSuppressions.minimumReleaseAgeExclude) {
      errorLog(
        `::error::Stale minimumReleaseAgeExclude entry in pnpm-workspace.yaml: ${entry.spec} (published ${entry.publishedAt}, age ${entry.ageHours}h exceeds ${entry.thresholdHours}h threshold). Remove it from minimumReleaseAgeExclude in pnpm-workspace.yaml.`
      );
    }
  }

  const hasAuditIgnores =
    workspaceConfig.auditConfig.ignoreGhsas.length > 0 ||
    workspaceConfig.auditConfig.ignoreCves.length > 0;

  if (hasAuditIgnores) {
    const baseline = runUnignoredBaselineAudit({
      workspacePath,
      packageJsonPath: resolvedPackageJson,
      lockfilePath: resolvedLockfile,
      execPnpmAudit,
    });
    const baselineReport = parsePnpmAuditReport(baseline.stdout);
    if (baselineReport === null) {
      errorLog(
        `::error::pnpm audit unignored baseline scan failed without producing a valid JSON report (exit ${baseline.status}).`
      );
      if (baseline.stderr.trim()) {
        errorLog(baseline.stderr.trim());
      }
      checkError = true;
    } else {
      const reportedIds = extractReportedAdvisoryIds(baselineReport);
      const { staleGhsas, staleCves } = findStaleAuditIgnores(
        workspaceConfig.auditConfig,
        reportedIds
      );
      staleSuppressions.ignoreGhsas = staleGhsas;
      staleSuppressions.ignoreCves = staleCves;

      for (const ghsa of staleGhsas) {
        errorLog(
          `::error::Stale auditConfig.ignoreGhsas entry in pnpm-workspace.yaml: ${ghsa} is no longer reported against pnpm-lock.yaml. Remove it from auditConfig.ignoreGhsas in pnpm-workspace.yaml.`
        );
      }
      for (const cve of staleCves) {
        errorLog(
          `::error::Stale auditConfig.ignoreCves entry in pnpm-workspace.yaml: ${cve} is no longer reported against pnpm-lock.yaml. Remove it from auditConfig.ignoreCves in pnpm-workspace.yaml.`
        );
      }
    }
  }

  const hasStaleSuppressions =
    staleSuppressions.minimumReleaseAgeExclude.length > 0 ||
    staleSuppressions.ignoreGhsas.length > 0 ||
    staleSuppressions.ignoreCves.length > 0;

  const combinedReport = JSON.stringify(
    {
      ...primaryReport,
      staleSuppressions,
    },
    null,
    2
  );

  if (outputPath) {
    fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
    fs.writeFileSync(outputPath, combinedReport, 'utf8');
  }

  const exitCode =
    primary.status !== 0 || activeAdvisories.length > 0 || hasStaleSuppressions || checkError
      ? 1
      : 0;

  return {
    exitCode,
    activeAdvisories,
    staleSuppressions,
    reportJson: combinedReport,
  };
}

if (
  process.argv[1] &&
  import.meta.filename === fs.realpathSync(process.argv[1])
) {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`::error::${message}`);
    process.exit(1);
  }
  const result = await runPnpmAudit(cli);
  if (result.exitCode !== 0) {
    process.exit(result.exitCode);
  }
}
