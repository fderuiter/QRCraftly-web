#!/usr/bin/env node
/**
 * scripts/ci/tracker_hygiene.js
 *
 * Audits open GitHub issues for public contributor tracker hygiene:
 * - Verifies open `good first issue` and `help wanted` counts meet configured minimums.
 * - Flags open issues whose titles match obsolete private-repository patterns
 *   (for example #1431 and #1432).
 * - Writes a human-readable Markdown report to `$GITHUB_STEP_SUMMARY` when set.
 * - Syncs a single deduplicated maintainer alert issue (`<!-- tracker-hygiene -->`)
 *   via `scripts/ci/alert_issue.js` without ever auto-closing or auto-labeling user issues.
 *
 * Inputs come from the step's `env:` block: GH_TOKEN, RUN_URL, GITHUB_STEP_SUMMARY,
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

const ALERT_LABELS = ['ci', 'area:ci', 'priority:P2'];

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

  const list = Array.isArray(issues) ? issues : [];
  const userIssues = list.filter(
    (issue) => typeof issue.body !== 'string' || !issue.body.includes(TRACKER_HYGIENE_MARKER)
  );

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
 * @returns {string}
 */
export function formatHygieneReport(result) {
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
      'This check never auto-closes or auto-labels user issues. Resolve the findings manually:',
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
 * Fetches open issues via `gh issue list`, audits tracker hygiene, writes `$GITHUB_STEP_SUMMARY`
 * when configured, and syncs the single maintainer alert issue via `scripts/ci/alert_issue.js`.
 *
 * @param {{
 *   runUrl?: string;
 *   gh?: (args: string[]) => string;
 *   summaryPath?: string;
 *   minGoodFirstIssue?: number;
 *   minHelpWanted?: number;
 *   log?: (message: string) => void;
 * }} [options]
 * @returns {{ result: TrackerHygieneResult, alertAction: 'opened' | 'commented' | 'closed' | 'none', report: string }}
 */
export function runTrackerHygiene({
  runUrl = '',
  gh = runGh,
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
  minGoodFirstIssue = DEFAULT_MIN_GOOD_FIRST_ISSUE,
  minHelpWanted = DEFAULT_MIN_HELP_WANTED,
  log = console.log,
} = {}) {
  const raw = gh(['issue', 'list', '--state', 'open', '--limit', '500', '--json', 'number,title,labels,body,url']);
  const parsed = JSON.parse(raw);
  /** @type {GitHubIssue[]} */
  const issues = Array.isArray(parsed) ? parsed : [];

  const result = auditTrackerIssues(issues, { minGoodFirstIssue, minHelpWanted });
  const report = formatHygieneReport(result);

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

  return { result, alertAction, report };
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  runTrackerHygiene({
    runUrl: process.env.RUN_URL ?? '',
    summaryPath: process.env.GITHUB_STEP_SUMMARY,
    minGoodFirstIssue: parseNonNegativeInt(process.env.MIN_GOOD_FIRST_ISSUE, DEFAULT_MIN_GOOD_FIRST_ISSUE),
    minHelpWanted: parseNonNegativeInt(process.env.MIN_HELP_WANTED, DEFAULT_MIN_HELP_WANTED),
  });
}
