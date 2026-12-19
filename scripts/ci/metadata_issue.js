#!/usr/bin/env node
/**
 * scripts/ci/metadata_issue.js
 *
 * Manages one GitHub alert issue for repository metadata / Social preview drift
 * via scripts/ci/alert_issue.js:
 *
 * - Check failed, no alert open: opens "Repository metadata drift detected",
 *   assigned to the owner, with the exact diff and copy-paste remediation steps.
 * - Check failed, alert already open: comments on it with the latest diff.
 * - Check passed, alert open: comments that parity is restored and closes it.
 * - Anything else (passed with no alert, cancelled, skipped): does nothing.
 *
 * Inputs come from the step's `env:` block: METADATA_CHECK_OUTCOME (`success`
 * or `failure`), METADATA_DRIFT_REPORT, REPO, RUN_URL, and GH_TOKEN.
 */

import fs from 'node:fs';
import { runGh, syncAlertIssue } from './alert_issue.js';
import { DEFAULT_REPO } from './repo_metadata.js';

export const METADATA_MARKER = '<!-- repo-metadata-drift -->';
export const METADATA_TITLE = 'Repository metadata drift detected';
const LABELS = ['area:ci', 'priority:P2'];

/**
 * Reads the drift report written by `repo_metadata.js --check-live --report`,
 * returning null when unavailable.
 *
 * @param {string | undefined} reportPath
 * @returns {string | null}
 */
function readDriftReport(reportPath = process.env.METADATA_DRIFT_REPORT) {
  if (!reportPath) return null;
  try {
    const content = fs.readFileSync(reportPath, 'utf8').trim();
    return content.length > 0 ? content : null;
  } catch {
    return null;
  }
}

/**
 * Builds copy-paste remediation steps for applying committed metadata and
 * uploading the custom Social preview image.
 *
 * @param {string} repo
 * @returns {string}
 */
function buildRemediationSteps(repo) {
  const settingsUrl = `https://github.com/${repo}/settings`;
  return [
    '### How to fix',
    '',
    '1. Apply `.github/repo-metadata.json` (`description`, `homepage`, and `topics`) locally with your existing `gh` CLI login (no PAT secret required):',
    '',
    '```bash',
    'pnpm run repo:sync-metadata',
    '```',
    '',
    `2. If the custom Social preview image is missing, upload \`docs/assets/social-preview.png\` at ${settingsUrl} (**Settings -> General -> Social preview -> Edit -> Upload an image**).`,
    '',
    '3. Trigger an immediate parity check to verify and close this issue right away (without waiting for the weekly Monday schedule):',
    '',
    '```bash',
    'gh workflow run sync-repo-metadata.yml --ref main',
    '```',
    '',
    'The next passing metadata parity check closes this issue automatically (or run `pnpm run repo:sync-metadata -- --dispatch-check` when the Social preview image is already uploaded).',
  ].join('\n');
}

/**
 * Opens, updates, or closes the repository metadata drift alert issue.
 *
 * @param {{
 *   outcome: string;
 *   runUrl: string;
 *   repo?: string;
 *   gh?: (args: string[]) => string;
 *   readReport?: () => string | null;
 *   log?: (message: string) => void;
 * }} options
 * @returns {'opened' | 'commented' | 'closed' | 'none'}
 */
export function syncMetadataIssue({
  outcome,
  runUrl,
  repo = DEFAULT_REPO,
  gh = runGh,
  readReport = readDriftReport,
  log = console.log,
}) {
  let cachedReport = /** @type {string | null | undefined} */ (undefined);
  const driftSummary = () => {
    if (cachedReport === undefined) {
      cachedReport = readReport();
    }
    return (
      cachedReport ||
      'Live GitHub repository metadata or the custom Open Graph image does not match `.github/repo-metadata.json`. See the workflow run log for details.'
    );
  };

  const remediation = buildRemediationSteps(repo);

  return syncAlertIssue({
    outcome,
    runUrl,
    gh,
    log,
    copy: {
      name: 'Metadata drift',
      marker: METADATA_MARKER,
      title: METADATA_TITLE,
      labels: LABELS,
      closeBody: (runLine) =>
        `Repository metadata and Social preview are back in sync with \`.github/repo-metadata.json\`.\n\n${runLine}`,
      commentBody: (runLine) =>
        [
          'Live GitHub repository metadata is still out of sync with `.github/repo-metadata.json`.',
          '',
          driftSummary(),
          '',
          remediation,
          '',
          runLine,
        ].join('\n'),
      openBody: (runLine) =>
        [
          'The scheduled repository metadata parity check detected drift between the live GitHub repository settings and `.github/repo-metadata.json` on `main`.',
          '',
          driftSummary(),
          '',
          remediation,
          '',
          runLine,
        ].join('\n'),
    },
  });
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  syncMetadataIssue({
    outcome: process.env.METADATA_CHECK_OUTCOME ?? '',
    runUrl: process.env.RUN_URL ?? '',
    repo: process.env.REPO || DEFAULT_REPO,
  });
}
