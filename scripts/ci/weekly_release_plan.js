#!/usr/bin/env node
/**
 * scripts/ci/weekly_release_plan.js
 *
 * Evaluates whether an automated weekly (or manually dispatched) release should
 * proceed, calculates the next Semantic Version and changelog section using
 * scripts/release_engine.js, and writes step outputs and a Markdown run summary.
 *
 * Prevents empty releases by skipping when:
 *   - zero commits have landed since the latest tag,
 *   - no releasable commits (breaking, feat, fix, perf) exist and FORCE_RELEASE != 'true', or
 *   - the computed vX.Y.Z tag already exists.
 *
 * Environment inputs (passed via step-scoped env: blocks in weekly-release.yml):
 *   BUMP_OVERRIDE         'auto' | 'major' | 'minor' | 'patch' (default: 'auto')
 *   FORCE_RELEASE         'true' to allow releasing maintenance-only commits
 *   DRY_RUN               'true' to preview without creating a PR or deploying
 *   DEPLOY_TO_CLOUDFLARE  'true' when direct Wrangler deployment is enabled
 *   GITHUB_OUTPUT         Path to append step outputs (optional)
 *   GITHUB_STEP_SUMMARY   Path to append Markdown summary (optional)
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execBinary } from '../utils/execHelper.js';
import {
  applyBump,
  computeNextBump,
  computeRelease,
  formatChangelogSection,
  hasReleasableChanges,
} from '../release_engine.js';

const VALID_BUMP_OVERRIDES = new Set(['', 'auto', 'major', 'minor', 'patch']);

/**
 * @typedef {import('../release_engine.js').Commit} Commit
 * @typedef {{
 *   shouldRelease: boolean;
 *   reason: string;
 *   latestTag: string | null;
 *   currentVersion: string;
 *   bump: 'major' | 'minor' | 'patch' | null;
 *   nextVersion: string;
 *   tag: string;
 *   commitCount: number;
 *   releasableCount: number;
 *   changelogSection: string;
 * }} WeeklyReleasePlan
 */

/**
 * Evaluates whether a weekly release should proceed and returns the structured plan.
 *
 * @param {{
 *   latestTag: string | null;
 *   currentVersion: { major: number; minor: number; patch: number };
 *   commits: Commit[];
 *   groups: ReturnType<typeof import('../release_engine.js').groupCommits>;
 *   bumpOverride?: string;
 *   force?: boolean;
 *   existingTags?: string[];
 *   date?: string;
 * }} input
 * @returns {WeeklyReleasePlan}
 */
export function evaluateWeeklyRelease({
  latestTag,
  currentVersion,
  commits,
  groups,
  bumpOverride = 'auto',
  force = false,
  existingTags = [],
  date = new Date().toISOString().slice(0, 10),
}) {
  const normalizedOverride = (bumpOverride || 'auto').trim().toLowerCase();
  if (!VALID_BUMP_OVERRIDES.has(normalizedOverride)) {
    throw new Error(`Invalid BUMP_OVERRIDE '${bumpOverride}'. Expected auto, major, minor, or patch.`);
  }

  const currentVersionStr = `${currentVersion.major}.${currentVersion.minor}.${currentVersion.patch}`;
  const releasableCount =
    groups.breaking.length + groups.features.length + groups.fixes.length + groups.performance.length;

  if (commits.length === 0) {
    return {
      shouldRelease: false,
      reason: `No commits since ${latestTag ?? 'repository start'}.`,
      latestTag,
      currentVersion: currentVersionStr,
      bump: null,
      nextVersion: currentVersionStr,
      tag: latestTag ?? `v${currentVersionStr}`,
      commitCount: 0,
      releasableCount: 0,
      changelogSection: '',
    };
  }

  const releasable = hasReleasableChanges(commits);
  if (!releasable && !force) {
    return {
      shouldRelease: false,
      reason: `No releasable changes (breaking, feat, fix, or perf) since ${latestTag ?? 'repository start'}; ${commits.length} maintenance commit(s) skipped.`,
      latestTag,
      currentVersion: currentVersionStr,
      bump: null,
      nextVersion: currentVersionStr,
      tag: latestTag ?? `v${currentVersionStr}`,
      commitCount: commits.length,
      releasableCount: 0,
      changelogSection: '',
    };
  }

  const override =
    normalizedOverride === '' || normalizedOverride === 'auto'
      ? null
      : /** @type {'major' | 'minor' | 'patch'} */ (normalizedOverride);
  const bump = override ?? computeNextBump(commits) ?? 'patch';
  const nextVersion = applyBump(currentVersion, bump);
  const tag = `v${nextVersion}`;
  const changelogSection = formatChangelogSection(nextVersion, date, groups);

  if (existingTags.includes(tag)) {
    return {
      shouldRelease: false,
      reason: `Tag ${tag} already exists; skipping duplicate release.`,
      latestTag,
      currentVersion: currentVersionStr,
      bump,
      nextVersion,
      tag,
      commitCount: commits.length,
      releasableCount,
      changelogSection,
    };
  }

  const reason = releasable
    ? `${releasableCount} releasable commit(s) (${commits.length} total) since ${latestTag ?? 'repository start'}.`
    : `Forced release with ${commits.length} commit(s) since ${latestTag ?? 'repository start'}.`;

  return {
    shouldRelease: true,
    reason,
    latestTag,
    currentVersion: currentVersionStr,
    bump,
    nextVersion,
    tag,
    commitCount: commits.length,
    releasableCount,
    changelogSection,
  };
}

/**
 * Formats step outputs for $GITHUB_OUTPUT.
 *
 * @param {WeeklyReleasePlan} plan
 * @returns {string}
 */
export function formatWeeklyReleaseOutputs(plan) {
  return [
    `should_release=${plan.shouldRelease}`,
    `version=${plan.nextVersion}`,
    `tag=${plan.tag}`,
    `bump=${plan.bump ?? ''}`,
    `latest_tag=${plan.latestTag ?? ''}`,
    `commit_count=${plan.commitCount}`,
    `reason=${plan.reason.replace(/\r?\n/g, ' ')}`,
    '',
  ].join('\n');
}

/**
 * Formats a human-readable Markdown report for $GITHUB_STEP_SUMMARY.
 *
 * @param {WeeklyReleasePlan} plan
 * @param {{ dryRun?: boolean; deployToCloudflare?: boolean }} [options]
 * @returns {string}
 */
export function formatWeeklyReleaseSummary(plan, { dryRun = false, deployToCloudflare = false } = {}) {
  const lines = [
    plan.shouldRelease
      ? `## Weekly Release Plan: \`${plan.tag}\`${dryRun ? ' (Dry Run)' : ''}`
      : '## Weekly Release Plan: Skipped',
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| Latest tag | \`${plan.latestTag ?? '(none)'}\` |`,
    `| Next version | \`${plan.tag}\` |`,
    `| Bump | \`${plan.bump ?? 'none'}\` |`,
    `| Commits since last tag | ${plan.commitCount} (${plan.releasableCount} releasable) |`,
    `| Should release | ${plan.shouldRelease ? 'Yes' : 'No'} |`,
    `| Mode | ${dryRun ? 'Dry run (no PR or deploy)' : deployToCloudflare ? 'Release PR + direct Wrangler deploy' : 'Release PR (Cloudflare Workers Builds)'} |`,
    `| Reason | ${plan.reason} |`,
    '',
  ];

  if (plan.changelogSection) {
    lines.push('### Proposed Changelog', '', plan.changelogSection, '');
  }

  return lines.join('\n');
}

/**
 * Lists existing v* tags in the repository.
 *
 * @returns {string[]}
 */
function listExistingTags() {
  try {
    return execBinary('git', ['tag', '-l', 'v*'])
      .split(/\r?\n/)
      .map((tag) => tag.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function main() {
  const bumpOverride = process.env.BUMP_OVERRIDE ?? 'auto';
  const force = process.env.FORCE_RELEASE === 'true';
  const dryRun = process.env.DRY_RUN === 'true';
  const deployToCloudflare = process.env.DEPLOY_TO_CLOUDFLARE === 'true';

  const release = computeRelease(null);
  const plan = evaluateWeeklyRelease({
    latestTag: release.latestTag,
    currentVersion: release.currentVersion,
    commits: release.commits,
    groups: release.groups,
    bumpOverride,
    force,
    existingTags: listExistingTags(),
    date: release.date,
  });

  console.log(`Weekly release plan: should_release=${plan.shouldRelease} (${plan.reason})`);
  if (plan.shouldRelease) {
    console.log(`Next version: ${plan.tag} (bump: ${plan.bump})`);
  }

  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) {
    fs.appendFileSync(outputPath, formatWeeklyReleaseOutputs(plan), 'utf8');
  }

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  const summary = formatWeeklyReleaseSummary(plan, { dryRun, deployToCloudflare });
  if (summaryPath) {
    fs.appendFileSync(summaryPath, summary, 'utf8');
  } else {
    console.log('\n' + summary);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main();
}
