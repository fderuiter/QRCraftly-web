import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateWeeklyRelease,
  formatWeeklyReleaseOutputs,
  formatWeeklyReleaseSummary,
} from '../../scripts/ci/weekly_release_plan.js';
import { groupCommits } from '../../scripts/release_engine.js';

const repoRoot = process.cwd();
const WORKFLOW = fs.readFileSync(path.join(repoRoot, '.github/workflows/release.yml'), 'utf8');

const mkCommit = (subject: string, body = '') => ({
  subject,
  body,
  hash: 'a1b2c3d4e5f6',
  author: 'test',
});

describe('evaluateWeeklyRelease (scripts/ci/weekly_release_plan.js)', () => {
  const baseVersion = { major: 0, minor: 15, patch: 0 };

  it('skips when there are no commits since the latest tag', () => {
    const plan = evaluateWeeklyRelease({
      latestTag: 'v0.15.0',
      currentVersion: baseVersion,
      commits: [],
      groups: groupCommits([]),
      date: '2026-12-08',
    });

    expect(plan.shouldRelease).toBe(false);
    expect(plan.commitCount).toBe(0);
    expect(plan.releasableCount).toBe(0);
    expect(plan.reason).toContain('No commits since v0.15.0');
  });

  it('skips maintenance-only commits when force is false', () => {
    const commits = [
      mkCommit('docs(readme): clarify setup'),
      mkCommit('chore(deps): bump prettier'),
      mkCommit('refactor(core): tidy helper'),
    ];
    const plan = evaluateWeeklyRelease({
      latestTag: 'v0.15.0',
      currentVersion: baseVersion,
      commits,
      groups: groupCommits(commits),
      date: '2026-12-08',
    });

    expect(plan.shouldRelease).toBe(false);
    expect(plan.commitCount).toBe(3);
    expect(plan.releasableCount).toBe(0);
    expect(plan.reason).toContain('No releasable changes');
  });

  it('allows maintenance-only commits when force is true', () => {
    const commits = [mkCommit('chore(deps): bump wrangler')];
    const plan = evaluateWeeklyRelease({
      latestTag: 'v0.15.0',
      currentVersion: baseVersion,
      commits,
      groups: groupCommits(commits),
      force: true,
      date: '2026-12-08',
    });

    expect(plan.shouldRelease).toBe(true);
    expect(plan.bump).toBe('patch');
    expect(plan.nextVersion).toBe('0.15.1');
    expect(plan.tag).toBe('v0.15.1');
    expect(plan.changelogSection).toContain('## [0.15.1] - 2026-12-08');
  });

  it('computes minor bump for feat commits and includes changelog section', () => {
    const commits = [
      mkCommit('feat(qr): add custom finder styles'),
      mkCommit('fix(scanner): handle blank frames'),
    ];
    const plan = evaluateWeeklyRelease({
      latestTag: 'v0.15.0',
      currentVersion: baseVersion,
      commits,
      groups: groupCommits(commits),
      date: '2026-12-08',
    });

    expect(plan.shouldRelease).toBe(true);
    expect(plan.bump).toBe('minor');
    expect(plan.nextVersion).toBe('0.16.0');
    expect(plan.tag).toBe('v0.16.0');
    expect(plan.releasableCount).toBe(2);
    expect(plan.changelogSection).toContain('### Features');
    expect(plan.changelogSection).toContain('### Bug Fixes');
  });

  it('computes patch bump for fix and perf commits', () => {
    const commits = [mkCommit('perf(scannability): precompute sRGB table')];
    const plan = evaluateWeeklyRelease({
      latestTag: 'v0.15.0',
      currentVersion: baseVersion,
      commits,
      groups: groupCommits(commits),
      date: '2026-12-08',
    });

    expect(plan.shouldRelease).toBe(true);
    expect(plan.bump).toBe('patch');
    expect(plan.nextVersion).toBe('0.15.1');
  });

  it('respects explicit bumpOverride and rejects invalid values', () => {
    const commits = [mkCommit('feat!: drop legacy format')];
    const plan = evaluateWeeklyRelease({
      latestTag: 'v0.15.0',
      currentVersion: baseVersion,
      commits,
      groups: groupCommits(commits),
      bumpOverride: 'minor',
      date: '2026-12-08',
    });

    expect(plan.shouldRelease).toBe(true);
    expect(plan.bump).toBe('minor');
    expect(plan.nextVersion).toBe('0.16.0');

    expect(() =>
      evaluateWeeklyRelease({
        latestTag: 'v0.15.0',
        currentVersion: baseVersion,
        commits,
        groups: groupCommits(commits),
        bumpOverride: 'invalid',
      })
    ).toThrow(/Invalid BUMP_OVERRIDE/);
  });

  it('skips when the computed tag already exists', () => {
    const commits = [mkCommit('fix(ui): align button label')];
    const plan = evaluateWeeklyRelease({
      latestTag: 'v0.15.0',
      currentVersion: baseVersion,
      commits,
      groups: groupCommits(commits),
      existingTags: ['v0.15.0', 'v0.15.1'],
      date: '2026-12-08',
    });

    expect(plan.shouldRelease).toBe(false);
    expect(plan.reason).toContain('Tag v0.15.1 already exists');
  });

  it('formats GitHub Actions outputs and step summary cleanly', () => {
    const commits = [mkCommit('feat(export): add vector presets')];
    const plan = evaluateWeeklyRelease({
      latestTag: 'v0.15.0',
      currentVersion: baseVersion,
      commits,
      groups: groupCommits(commits),
      date: '2026-12-08',
    });

    const outputs = formatWeeklyReleaseOutputs(plan);
    expect(outputs).toContain('should_release=true');
    expect(outputs).toContain('version=0.16.0');
    expect(outputs).toContain('tag=v0.16.0');
    expect(outputs).toContain('bump=minor');

    const dryRunSummary = formatWeeklyReleaseSummary(plan, { dryRun: true });
    expect(dryRunSummary).toContain('## Weekly Release Plan: `v0.16.0` (Dry Run)');
    expect(dryRunSummary).toContain('| Mode | Dry run (no PR) |');
    expect(dryRunSummary).toContain('### Proposed Changelog');
    expect(dryRunSummary).toContain('feat(export): add vector presets');

    const releaseSummary = formatWeeklyReleaseSummary(plan);
    expect(releaseSummary).toContain('## Weekly Release Plan: `v0.16.0`');
    expect(releaseSummary).toContain('| Mode | Release PR (merging it deploys production) |');
    expect(releaseSummary).not.toContain('Wrangler');
  });
});

describe('release.yml weekly-release structural invariants', () => {
  it('runs on Tuesday 10:00 UTC schedule and supports manual workflow_dispatch without direct Cloudflare deploy inputs', () => {
    expect(WORKFLOW).toMatch(/schedule:[\s\S]*?- cron: '0 10 \* \* 2'/);
    expect(WORKFLOW).toContain('workflow_dispatch:');
    expect(WORKFLOW).toContain('mode:');
    expect(WORKFLOW).toContain('bump:');
    expect(WORKFLOW).toContain('force:');
    expect(WORKFLOW).toContain('dry_run:');
    expect(WORKFLOW).not.toContain('deploy_to_cloudflare');
    expect(WORKFLOW).not.toContain('DEPLOY_TO_CLOUDFLARE');
    expect(WORKFLOW).not.toContain('CLOUDFLARE_DEPLOY_VIA_ACTIONS');
  });

  it('enforces least-privilege top-level permissions and non-cancelling concurrency', () => {
    expect(WORKFLOW).toMatch(/^permissions:\s*\n\s+contents: read\s*$/m);
    expect(WORKFLOW).toContain('group: release-');
    expect(WORKFLOW).toContain('cancel-in-progress: false');
  });

  it('has no direct Wrangler deploy job or Cloudflare credentials', () => {
    expect(WORKFLOW).not.toContain('deploy-cloudflare:');
    expect(WORKFLOW).not.toContain('wrangler deploy');
    expect(WORKFLOW).not.toContain('CLOUDFLARE_API_TOKEN');
    expect(WORKFLOW).not.toContain('CLOUDFLARE_ACCOUNT_ID');
  });

  it('runs pre-release CI quality gates with WASM checks before opening a release PR', () => {
    const verifyStart = WORKFLOW.indexOf('\n  verify:');
    const prepareStart = WORKFLOW.indexOf('\n  prepare-release-pr:');
    const buildStart = WORKFLOW.indexOf('\n  build:');
    expect(verifyStart).toBeGreaterThan(-1);
    expect(prepareStart).toBeGreaterThan(verifyStart);
    expect(buildStart).toBeGreaterThan(prepareStart);

    const verifyJob = WORKFLOW.slice(verifyStart, prepareStart);
    expect(verifyJob).toContain("ensure-wasm: 'true'");
    expect(verifyJob).toContain('pnpm audit --audit-level=high');
    expect(verifyJob).toContain('pnpm run lint');
    expect(verifyJob).toContain('pnpm exec vitest run');
    expect(verifyJob).toContain('pnpm run wasm:check');
    expect(verifyJob).toContain('pnpm run build');
    expect(verifyJob).toContain('node scripts/check-bundle-size.js');
    expect(verifyJob).toContain('pnpm run test:build');

    const prepareJob = WORKFLOW.slice(prepareStart, buildStart);
    expect(prepareJob).toContain('needs: [weekly-plan, verify]');
    expect(prepareJob).toContain('contents: write');
    expect(prepareJob).toContain('pull-requests: write');
    expect(prepareJob).toContain('persist-credentials: false');
    expect(prepareJob).toContain('echo "::add-mask::$auth"');
    expect(prepareJob).toContain('http.https://github.com/.extraheader=AUTHORIZATION: basic $auth');
    expect(prepareJob).toContain('node scripts/release_engine.js --generate-changelog');
    expect(prepareJob).toContain('chore(release): ${RELEASE_TAG}');
    expect(prepareJob).toContain('secrets.RELEASE_PR_TOKEN');
    expect(prepareJob).toContain('.github/rulesets/main.json');
    expect(prepareJob).not.toContain('|| github.token');
    expect(prepareJob).not.toContain('github.token');
    expect(prepareJob).not.toContain('--auto');
  });

  it('pins all third-party actions to full 40-char commit SHAs', () => {
    const usesLines = WORKFLOW.split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('uses:') && !line.includes('./.github/actions/'));
    expect(usesLines.length).toBeGreaterThan(0);
    for (const line of usesLines) {
      expect(line).toMatch(/uses:\s+[^@]+@[0-9a-f]{40}/);
    }
  });
});
