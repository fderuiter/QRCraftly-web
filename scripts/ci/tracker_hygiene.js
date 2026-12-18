#!/usr/bin/env node
/**
 * scripts/ci/tracker_hygiene.js
 *
 * Audits open GitHub issues for public contributor tracker hygiene:
 * - Verifies open `good first issue` and `help wanted` counts meet configured minimums.
 * - Flags open issues whose titles match obsolete private-repository patterns
 *   (for example #1431 and #1432).
 * - Supports explicit `workflow_dispatch` reconciliation with `dry_run` preview (default `true`)
 *   and allowlisted issue numbers for closing obsolete private-repo issues or applying starter labels.
 *   Scheduled runs never close, edit, or label user issues.
 * - Writes a human-readable Markdown report to `$GITHUB_STEP_SUMMARY` when set.
 * - Syncs a single deduplicated maintainer alert issue (`<!-- tracker-hygiene -->`)
 *   via `scripts/ci/alert_issue.js`.
 *
 * Inputs come from the step's `env:` block: GH_TOKEN, RUN_URL, GITHUB_STEP_SUMMARY,
 * GITHUB_EVENT_NAME, TRACKER_HYGIENE_DRY_RUN, TRACKER_HYGIENE_CLOSE_OBSOLETE,
 * TRACKER_HYGIENE_ADD_GOOD_FIRST_ISSUE, TRACKER_HYGIENE_ADD_HELP_WANTED,
 * and optional MIN_GOOD_FIRST_ISSUE / MIN_HELP_WANTED thresholds (default: 1 each).
 */

import fs from 'node:fs';
import { runGh, syncAlertIssue } from './alert_issue.js';

export const TRACKER_HYGIENE_MARKER = '<!-- tracker-hygiene -->';
export const TRACKER_HYGIENE_TITLE = 'Issue tracker hygiene check failed';
export const GOOD_FIRST_ISSUE_LABEL = 'good first issue';
export const HELP_WANTED_LABEL = 'help wanted';
export const DEFAULT_MIN_GOOD_FIRST_ISSUE = 1;
export const DEFAULT_MIN_HELP_WANTED = 1;
export const OBSOLETE_PRIVATE_REPO_CLOSE_COMMENT =
  'Closing as not planned: the repository remains public under GNU AGPL v3.0 (AGPL-3.0-or-later; see ADR 0055).';

const ALERT_LABELS = ['ci', 'area:ci', 'priority:P2'];
const ISSUE_LIST_ARGS = ['issue', 'list', '--state', 'open', '--limit', '500', '--json', 'number,title,labels,body,url'];

/**
 * Linear-time title patterns matching obsolete private-repository transition issues.
 * Kept narrow so normal privacy features (e.g. "Private file transfers") are not flagged.
 */
export const PRIVATE_REPO_TITLE_PATTERNS = [
  /\bgo\s+private\b/i,
  /\bgoing\s+private\b/i,
  /\bprivate[\s-]repo(?:sitory)?\b/i,
  /\bswitch(?:ing)?\s+(?:the\s+)?repo(?:sitory)?\s+to\s+private\b/i,
  /\bmake\s+(?:the\s+)?repo(?:sitory)?\s+private\b/i,
];

/**
 * @typedef {{ name?: string } | string} IssueLabel
 * @typedef {{
 *   number: number;
 *   title?: string;
 *   body?: string;
 *   url?: string;
 *   labels?: IssueLabel[];
 * }} GitHubIssue
 * @typedef {{
 *   number: number;
 *   title: string;
 *   url: string;
 * }} FlaggedIssue
 * @typedef {{
 *   ok: boolean;
 *   totalOpenIssues: number;
 *   goodFirstIssueCount: number;
 *   helpWantedCount: number;
 *   minGoodFirstIssue: number;
 *   minHelpWanted: number;
 *   privateRepoIssues: FlaggedIssue[];
 *   violations: string[];
 * }} TrackerHygieneResult
 * @typedef {{
 *   closeObsoleteIssues: number[];
 *   addGoodFirstIssue: number[];
 *   addHelpWanted: number[];
 * }} ReconciliationPlan
 * @typedef {{
 *   action: 'close-obsolete' | 'add-label';
 *   issueNumber: number;
 *   label?: string;
 *   status: 'planned' | 'applied' | 'already-labeled';
 * }} ReconciliationActionResult
 * @typedef {{
 *   mode: 'disabled' | 'dry-run' | 'apply';
 *   dryRun: boolean;
 *   eventName: string;
 *   actions: ReconciliationActionResult[];
 *   appliedCount: number;
 * }} ReconciliationSummary
 */

/**
 * Parses a non-negative integer from an environment variable string, falling back when unset or invalid.
 * @param {string | undefined} raw
 * @param {number} fallback
 * @returns {number}
 */
export function parseNonNegativeInt(raw, fallback) {
  if (raw === undefined || raw === null || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw.trim())) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Parses a boolean `dry_run` flag from an environment variable string.
 * Defaults to `fallback` (true) when unset or blank; throws on unrecognized values.
 * @param {string | boolean | undefined} raw
 * @param {boolean} [fallback]
 * @returns {boolean}
 */
export function parseDryRun(raw, fallback = true) {
  if (typeof raw === 'boolean') return raw;
  if (raw === undefined || raw === null || raw.trim() === '') return fallback;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(`Invalid dry_run value "${raw}": expected "true" or "false".`);
}

/**
 * Parses and validates a comma-separated list of positive GitHub issue numbers.
 * Rejects empty entries, non-numeric tokens, zero/negative values, and duplicates.
 * @param {string | undefined} raw
 * @param {string} [fieldName]
 * @returns {number[]}
 */
export function parseIssueNumberList(raw, fieldName = 'issue list') {
  if (raw === undefined || raw === null || raw.trim() === '') return [];

  const tokens = raw.split(',');
  /** @type {number[]} */
  const numbers = [];
  const seen = new Set();

  for (const part of tokens) {
    const trimmed = part.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      throw new Error(`Invalid issue number "${trimmed}" in ${fieldName}: expected comma-separated positive integers.`);
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new Error(`Invalid issue number "${trimmed}" in ${fieldName}: expected a safe positive integer.`);
    }
    if (seen.has(parsed)) {
      throw new Error(`Duplicate issue number #${parsed} in ${fieldName}.`);
    }
    seen.add(parsed);
    numbers.push(parsed);
  }

  return numbers;
}

/**
 * Returns true if an issue title matches an obsolete private-repository pattern.
 * @param {string | undefined} title
 * @returns {boolean}
 */
export function isPrivateRepoTitle(title) {
  if (typeof title !== 'string' || title.trim().length === 0) return false;
  return PRIVATE_REPO_TITLE_PATTERNS.some((pattern) => pattern.test(title));
}

/**
 * Extracts normalized lowercase label names from a GitHub issue object.
 * @param {GitHubIssue} issue
 * @returns {string[]}
 */
function getLabelNames(issue) {
  if (!Array.isArray(issue.labels)) return [];
  return issue.labels
    .map((label) => (typeof label === 'string' ? label : label?.name ?? ''))
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0);
}

/**
 * Returns open user issues, excluding the deduplicated tracker-hygiene alert issue.
 * @param {GitHubIssue[]} issues
 * @returns {GitHubIssue[]}
 */
function filterUserIssues(issues) {
  const list = Array.isArray(issues) ? issues : [];
  return list.filter((issue) => typeof issue.body !== 'string' || !issue.body.includes(TRACKER_HYGIENE_MARKER));
}

/**
 * Audits a list of open GitHub issues against starter queue minimums and private-repo title rules.
 * Excludes the tracker-hygiene alert issue itself (identified by `TRACKER_HYGIENE_MARKER` in its body).
 *
 * @param {GitHubIssue[]} issues
 * @param {{ minGoodFirstIssue?: number, minHelpWanted?: number }} [options]
 * @returns {TrackerHygieneResult}
 */
export function auditTrackerIssues(issues, options = {}) {
  const minGoodFirstIssue = options.minGoodFirstIssue ?? DEFAULT_MIN_GOOD_FIRST_ISSUE;
  const minHelpWanted = options.minHelpWanted ?? DEFAULT_MIN_HELP_WANTED;

  const userIssues = filterUserIssues(issues);

  let goodFirstIssueCount = 0;
  let helpWantedCount = 0;
  /** @type {FlaggedIssue[]} */
  const privateRepoIssues = [];

  for (const issue of userIssues) {
    const labels = getLabelNames(issue);
    if (labels.includes(GOOD_FIRST_ISSUE_LABEL)) {
      goodFirstIssueCount += 1;
    }
    if (labels.includes(HELP_WANTED_LABEL)) {
      helpWantedCount += 1;
    }
    if (isPrivateRepoTitle(issue.title)) {
      privateRepoIssues.push({
        number: issue.number,
        title: String(issue.title ?? '').trim(),
        url: typeof issue.url === 'string' ? issue.url : '',
      });
    }
  }

  /** @type {string[]} */
  const violations = [];
  if (goodFirstIssueCount < minGoodFirstIssue) {
    violations.push(
      `Open \`${GOOD_FIRST_ISSUE_LABEL}\` count is ${goodFirstIssueCount} (minimum required: ${minGoodFirstIssue}).`
    );
  }
  if (helpWantedCount < minHelpWanted) {
    violations.push(
      `Open \`${HELP_WANTED_LABEL}\` count is ${helpWantedCount} (minimum required: ${minHelpWanted}).`
    );
  }
  if (privateRepoIssues.length > 0) {
    const refs = privateRepoIssues.map((issue) => `#${issue.number}`).join(', ');
    violations.push(
      `Found ${privateRepoIssues.length} open issue(s) referencing obsolete private-repository plans: ${refs}.`
    );
  }

  return {
    ok: violations.length === 0,
    totalOpenIssues: userIssues.length,
    goodFirstIssueCount,
    helpWantedCount,
    minGoodFirstIssue,
    minHelpWanted,
    privateRepoIssues,
    violations,
  };
}

/**
 * Reconciles explicitly allowlisted user issues during `workflow_dispatch` runs.
 * Never mutates user issues during scheduled runs or when `dryRun` is `true`.
 * Pre-validates every target before performing any mutation.
 *
 * @param {GitHubIssue[]} issues
 * @param {ReconciliationPlan} plan
 * @param {{
 *   eventName?: string;
 *   dryRun?: boolean;
 *   gh?: (args: string[]) => string;
 *   log?: (message: string) => void;
 * }} [options]
 * @returns {ReconciliationSummary}
 */
export function reconcileTrackerIssues(
  issues,
  plan,
  { eventName = '', dryRun = true, gh = runGh, log = console.log } = {}
) {
  const closeObsoleteIssues = plan.closeObsoleteIssues ?? [];
  const addGoodFirstIssue = plan.addGoodFirstIssue ?? [];
  const addHelpWanted = plan.addHelpWanted ?? [];
  const hasRequestedActions =
    closeObsoleteIssues.length > 0 || addGoodFirstIssue.length > 0 || addHelpWanted.length > 0;

  if (eventName !== 'workflow_dispatch') {
    if (hasRequestedActions) {
      log(
        `Skipping reconciliation on "${eventName || 'unknown'}" event: issue mutations are only permitted on workflow_dispatch.`
      );
    }
    return { mode: 'disabled', dryRun: true, eventName, actions: [], appliedCount: 0 };
  }

  if (!hasRequestedActions) {
    return { mode: dryRun ? 'dry-run' : 'apply', dryRun, eventName, actions: [], appliedCount: 0 };
  }

  const userIssuesByNumber = new Map(filterUserIssues(issues).map((issue) => [issue.number, issue]));
  const closeSet = new Set(closeObsoleteIssues);

  for (const num of closeObsoleteIssues) {
    const target = userIssuesByNumber.get(num);
    if (!target) {
      throw new Error(`Refusing to close #${num}: issue is not an open user issue.`);
    }
    if (!isPrivateRepoTitle(target.title)) {
      throw new Error(
        `Refusing to close #${num} ("${String(target.title ?? '').trim()}"): title does not match obsolete private-repository patterns.`
      );
    }
  }

  /** @type {Array<{ issueNumber: number; label: string }>} */
  const labelRequests = [
    ...addGoodFirstIssue.map((issueNumber) => ({ issueNumber, label: GOOD_FIRST_ISSUE_LABEL })),
    ...addHelpWanted.map((issueNumber) => ({ issueNumber, label: HELP_WANTED_LABEL })),
  ];

  for (const request of labelRequests) {
    if (closeSet.has(request.issueNumber)) {
      throw new Error(
        `Refusing to label #${request.issueNumber} with "${request.label}": issue is also listed in close_obsolete_issues.`
      );
    }
    if (!userIssuesByNumber.has(request.issueNumber)) {
      throw new Error(
        `Refusing to label #${request.issueNumber} with "${request.label}": issue is not an open user issue.`
      );
    }
  }

  /** @type {ReconciliationActionResult[]} */
  const actions = [];
  let appliedCount = 0;

  for (const num of closeObsoleteIssues) {
    if (dryRun) {
      log(`[dry-run] Would close #${num} as not planned.`);
      actions.push({ action: 'close-obsolete', issueNumber: num, status: 'planned' });
      continue;
    }
    gh(['issue', 'close', String(num), '--reason', 'not planned', '--comment', OBSOLETE_PRIVATE_REPO_CLOSE_COMMENT]);
    log(`Closed obsolete private-repository issue #${num} as not planned.`);
    actions.push({ action: 'close-obsolete', issueNumber: num, status: 'applied' });
    appliedCount += 1;
  }

  for (const request of labelRequests) {
    const target = userIssuesByNumber.get(request.issueNumber);
    const existingLabels = target ? getLabelNames(target) : [];
    if (existingLabels.includes(request.label)) {
      log(`Issue #${request.issueNumber} already carries "${request.label}"; skipping.`);
      actions.push({
        action: 'add-label',
        issueNumber: request.issueNumber,
        label: request.label,
        status: 'already-labeled',
      });
      continue;
    }
    if (dryRun) {
      log(`[dry-run] Would add label "${request.label}" to #${request.issueNumber}.`);
      actions.push({
        action: 'add-label',
        issueNumber: request.issueNumber,
        label: request.label,
        status: 'planned',
      });
      continue;
    }
    gh(['issue', 'edit', String(request.issueNumber), '--add-label', request.label]);
    log(`Added label "${request.label}" to #${request.issueNumber}.`);
    actions.push({
      action: 'add-label',
      issueNumber: request.issueNumber,
      label: request.label,
      status: 'applied',
    });
    appliedCount += 1;
  }

  return {
    mode: dryRun ? 'dry-run' : 'apply',
    dryRun,
    eventName,
    actions,
    appliedCount,
  };
}

/**
 * Escapes text for safe inclusion in a Markdown table cell.
 * @param {string} value
 * @returns {string}
 */
function escapeCell(value) {
  return value.replace(/\r?\n/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').trim();
}

/**
 * Formats a human-readable Markdown report for `$GITHUB_STEP_SUMMARY` and alert issue bodies.
 * @param {TrackerHygieneResult} result
 * @param {ReconciliationSummary} [reconciliation]
 * @returns {string}
 */
export function formatHygieneReport(result, reconciliation) {
  const lines = [
    '## Issue Tracker Hygiene Report',
    '',
    `Status: **${result.ok ? 'PASS' : 'ACTION NEEDED'}** (audited ${result.totalOpenIssues} open issue(s))`,
    '',
    '| Check | Current | Threshold | Status |',
    '| --- | --- | --- | --- |',
    `| \`${GOOD_FIRST_ISSUE_LABEL}\` | ${result.goodFirstIssueCount} | >= ${result.minGoodFirstIssue} | ${result.goodFirstIssueCount >= result.minGoodFirstIssue ? 'PASS' : 'FAIL'} |`,
    `| \`${HELP_WANTED_LABEL}\` | ${result.helpWantedCount} | >= ${result.minHelpWanted} | ${result.helpWantedCount >= result.minHelpWanted ? 'PASS' : 'FAIL'} |`,
    `| Obsolete private-repo issues | ${result.privateRepoIssues.length} | 0 | ${result.privateRepoIssues.length === 0 ? 'PASS' : 'FAIL'} |`,
  ];

  if (reconciliation && reconciliation.mode !== 'disabled' && reconciliation.actions.length > 0) {
    const modeLabel = reconciliation.dryRun ? 'DRY RUN (no user issues mutated)' : 'APPLIED';
    lines.push('', `### Reconciliation summary (${modeLabel})`, '');
    lines.push('| Issue | Action | Status |', '| --- | --- | --- |');
    for (const item of reconciliation.actions) {
      const actionDesc =
        item.action === 'close-obsolete'
          ? 'Close as `not planned`'
          : `Add label \`${escapeCell(item.label ?? '')}\``;
      lines.push(`| #${item.issueNumber} | ${actionDesc} | ${item.status} |`);
    }
  }

  if (result.privateRepoIssues.length > 0) {
    lines.push('', '### Flagged private-repository issues', '');
    for (const issue of result.privateRepoIssues) {
      const ref = issue.url ? `[#${issue.number}](${issue.url})` : `#${issue.number}`;
      lines.push(`- ${ref}: ${escapeCell(issue.title)}`);
    }
  }

  if (!result.ok) {
    lines.push(
      '',
      '### Maintainer remediation steps',
      '',
      'Scheduled runs never auto-close or auto-label user issues. Resolve the findings manually or trigger the `Tracker Hygiene` workflow via `workflow_dispatch` (preview with `dry_run: true`, then apply with `dry_run: false` and explicit issue numbers):',
      ''
    );
    if (result.goodFirstIssueCount < result.minGoodFirstIssue || result.helpWantedCount < result.minHelpWanted) {
      lines.push(
        '1. Label well-scoped open issues for external contributors (see `docs/agents/triage-labels.md`):',
        '',
        '```bash',
        'gh issue edit <number> --add-label "good first issue"',
        'gh issue edit <number> --add-label "help wanted"',
        '```',
        ''
      );
    }
    if (result.privateRepoIssues.length > 0) {
      lines.push(
        '2. Close or update obsolete private-repository issues so the public tracker matches the AGPL-3.0-or-later repository status:',
        '',
        '```bash',
        ...result.privateRepoIssues.map((issue) =>
          issue.number === 1431
            ? 'gh issue close 1431 --reason "not planned" --comment "Closing as not planned: the repository remains public under AGPL-3.0-or-later (see PR #1883)."'
            : `gh issue view ${issue.number}`
        ),
        '```'
      );
    }
  }

  return lines.join('\n');
}

/**
 * Fetches open issues via `gh issue list`.
 * @param {(args: string[]) => string} gh
 * @returns {GitHubIssue[]}
 */
function fetchOpenIssues(gh) {
  const raw = gh(ISSUE_LIST_ARGS);
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [];
}

/**
 * Fetches open issues via `gh issue list`, optionally runs `workflow_dispatch` reconciliation,
 * audits tracker hygiene, writes `$GITHUB_STEP_SUMMARY` when configured, and syncs the single
 * maintainer alert issue via `scripts/ci/alert_issue.js`.
 *
 * @param {{
 *   runUrl?: string;
 *   gh?: (args: string[]) => string;
 *   summaryPath?: string;
 *   minGoodFirstIssue?: number;
 *   minHelpWanted?: number;
 *   eventName?: string;
 *   dryRun?: boolean;
 *   closeObsoleteIssues?: number[];
 *   addGoodFirstIssue?: number[];
 *   addHelpWanted?: number[];
 *   log?: (message: string) => void;
 * }} [options]
 * @returns {{
 *   result: TrackerHygieneResult;
 *   reconciliation: ReconciliationSummary;
 *   alertAction: 'opened' | 'commented' | 'closed' | 'none';
 *   report: string;
 * }}
 */
export function runTrackerHygiene({
  runUrl = '',
  gh = runGh,
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
  minGoodFirstIssue = DEFAULT_MIN_GOOD_FIRST_ISSUE,
  minHelpWanted = DEFAULT_MIN_HELP_WANTED,
  eventName = '',
  dryRun = true,
  closeObsoleteIssues = [],
  addGoodFirstIssue = [],
  addHelpWanted = [],
  log = console.log,
} = {}) {
  const initialIssues = fetchOpenIssues(gh);
  const reconciliation = reconcileTrackerIssues(
    initialIssues,
    { closeObsoleteIssues, addGoodFirstIssue, addHelpWanted },
    { eventName, dryRun, gh, log }
  );

  const auditedIssues = reconciliation.appliedCount > 0 ? fetchOpenIssues(gh) : initialIssues;
  const result = auditTrackerIssues(auditedIssues, { minGoodFirstIssue, minHelpWanted });
  const report = formatHygieneReport(result, reconciliation);

  if (summaryPath) {
    fs.appendFileSync(summaryPath, `${report}\n`, 'utf8');
  }

  const alertAction = syncAlertIssue({
    outcome: result.ok ? 'success' : 'failure',
    runUrl,
    gh,
    log,
    copy: {
      name: 'Tracker hygiene',
      marker: TRACKER_HYGIENE_MARKER,
      title: TRACKER_HYGIENE_TITLE,
      labels: ALERT_LABELS,
      closeBody: (runLine) =>
        `Issue tracker hygiene checks are passing again (starter queues populated and no obsolete private-repo issues open).\n\n${runLine}`,
      commentBody: (runLine) =>
        [
          'The scheduled issue tracker hygiene check still has open findings.',
          '',
          report,
          '',
          runLine,
        ].join('\n'),
      openBody: (runLine) =>
        [
          'The scheduled issue tracker hygiene check found items that need maintainer attention.',
          '',
          report,
          '',
          runLine,
          '',
          'The next passing run closes this alert automatically.',
        ].join('\n'),
    },
  });

  return { result, reconciliation, alertAction, report };
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  const eventName = process.env.GITHUB_EVENT_NAME ?? '';
  const dryRun = parseDryRun(process.env.TRACKER_HYGIENE_DRY_RUN, true);
  const closeObsoleteIssues = parseIssueNumberList(
    process.env.TRACKER_HYGIENE_CLOSE_OBSOLETE,
    'close_obsolete_issues'
  );
  const addGoodFirstIssue = parseIssueNumberList(
    process.env.TRACKER_HYGIENE_ADD_GOOD_FIRST_ISSUE,
    'add_good_first_issue'
  );
  const addHelpWanted = parseIssueNumberList(process.env.TRACKER_HYGIENE_ADD_HELP_WANTED, 'add_help_wanted');

  runTrackerHygiene({
    runUrl: process.env.RUN_URL ?? '',
    summaryPath: process.env.GITHUB_STEP_SUMMARY,
    minGoodFirstIssue: parseNonNegativeInt(process.env.MIN_GOOD_FIRST_ISSUE, DEFAULT_MIN_GOOD_FIRST_ISSUE),
    minHelpWanted: parseNonNegativeInt(process.env.MIN_HELP_WANTED, DEFAULT_MIN_HELP_WANTED),
    eventName,
    dryRun,
    closeObsoleteIssues,
    addGoodFirstIssue,
    addHelpWanted,
  });
}
