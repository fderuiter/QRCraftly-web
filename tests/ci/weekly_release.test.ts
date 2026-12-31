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
    expect(dryRunSummary).toContain('- **export**: Add vector presets (`a1b2c3d`)');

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

  it('enforces least-privilege top-level permissions and non-cancelling concurrency with schedule/dispatch key parity', () => {
    expect(WORKFLOW).toMatch(/^permissions:\s*\n\s+contents: read\s*$/m);

    const concurrencyMatch = WORKFLOW.match(/^concurrency:\r?\n((?:[ \t]+.*\r?\n?)*)/m);
    expect(concurrencyMatch, 'expected top-level concurrency block in release.yml').not.toBeNull();
    const concurrencyBlock = concurrencyMatch ? concurrencyMatch[0] : '';

    expect(concurrencyBlock).toMatch(/^\s+cancel-in-progress:\s*false\s*$/m);
    const groupMatch = concurrencyBlock.match(/^\s+group:\s*(release-[^\r\n]+)$/m);
    expect(groupMatch, 'expected single-line release- concurrency group').not.toBeNull();
    const groupTemplate = groupMatch ? groupMatch[1].trim() : '';

    type ExprValue = string | boolean | undefined;
    interface ConcurrencyContext {
      eventName: string;
      schedule?: string;
      mode?: string;
    }

    const isTruthy = (value: ExprValue): boolean => Boolean(value);

    const evaluateActionsExpression = (expr: string, ctx: ConcurrencyContext): ExprValue => {
      const tokens: string[] = [];
      let idx = 0;
      while (idx < expr.length) {
        const ch = expr[idx];
        if (/\s/.test(ch)) {
          idx += 1;
          continue;
        }
        if (expr.startsWith('&&', idx) || expr.startsWith('||', idx) || expr.startsWith('==', idx)) {
          tokens.push(expr.slice(idx, idx + 2));
          idx += 2;
          continue;
        }
        if (ch === '(' || ch === ')') {
          tokens.push(ch);
          idx += 1;
          continue;
        }
        if (ch === "'") {
          const end = expr.indexOf("'", idx + 1);
          if (end === -1) throw new Error(`Unterminated string literal in expression: ${expr}`);
          tokens.push(expr.slice(idx, end + 1));
          idx = end + 1;
          continue;
        }
        const identMatch = expr.slice(idx).match(/^[A-Za-z_][A-Za-z0-9_.]*/);
        if (identMatch) {
          tokens.push(identMatch[0]);
          idx += identMatch[0].length;
          continue;
        }
        throw new Error(`Unexpected token at index ${idx} in expression: ${expr}`);
      }

      let pos = 0;
      const peek = (): string | undefined => tokens[pos];
      const consume = (): string => {
        const token = tokens[pos];
        pos += 1;
        return token;
      };

      const parsePrimary = (): ExprValue => {
        const token = peek();
        if (token === '(') {
          consume();
          const value = parseOr();
          if (consume() !== ')') throw new Error(`Expected closing ')' in expression: ${expr}`);
          return value;
        }
        if (token && token.startsWith("'") && token.endsWith("'")) {
          consume();
          return token.slice(1, -1);
        }
        if (token) {
          consume();
          if (token === 'github.event_name') return ctx.eventName;
          if (token === 'github.event.schedule') return ctx.schedule;
          if (token === 'inputs.mode') return ctx.mode;
          throw new Error(`Unsupported context reference "${token}" in expression: ${expr}`);
        }
        throw new Error(`Unexpected end of expression: ${expr}`);
      };

      const parseEquality = (): ExprValue => {
        let left = parsePrimary();
        while (peek() === '==') {
          consume();
          const right = parsePrimary();
          left = left === right;
        }
        return left;
      };

      const parseAnd = (): ExprValue => {
        let left = parseEquality();
        while (peek() === '&&') {
          consume();
          const right = parseEquality();
          left = isTruthy(left) ? right : left;
        }
        return left;
      };

      const parseOr = (): ExprValue => {
        let left = parseAnd();
        while (peek() === '||') {
          consume();
          const right = parseAnd();
          left = isTruthy(left) ? left : right;
        }
        return left;
      };

      const result = parseOr();
      if (pos !== tokens.length) {
        throw new Error(`Unconsumed token "${tokens[pos]}" in expression: ${expr}`);
      }
      return result;
    };

    const resolveGroup = (ctx: ConcurrencyContext): string =>
      groupTemplate.replace(/\$\{\{\s*([\s\S]*?)\s*\}\}/g, (_match, expr: string) => {
        const value = evaluateActionsExpression(expr, ctx);
        return value === undefined ? '' : String(value);
      });

    // Scheduled preview and manual preview dispatch share the same concurrency group.
    const scheduledPreviewGroup = resolveGroup({ eventName: 'schedule', schedule: '0 8 * * 1' });
    const manualPreviewGroup = resolveGroup({ eventName: 'workflow_dispatch', mode: 'preview' });
    expect(scheduledPreviewGroup).toBe('release-preview');
    expect(manualPreviewGroup).toBe('release-preview');
    expect(scheduledPreviewGroup).toBe(manualPreviewGroup);

    // Scheduled weekly and manual weekly dispatch share the same concurrency group.
    const scheduledWeeklyGroup = resolveGroup({ eventName: 'schedule', schedule: '0 10 * * 2' });
    const manualWeeklyGroup = resolveGroup({ eventName: 'workflow_dispatch', mode: 'weekly' });
    expect(scheduledWeeklyGroup).toBe('release-weekly');
    expect(manualWeeklyGroup).toBe('release-weekly');
    expect(scheduledWeeklyGroup).toBe(manualWeeklyGroup);

    // Push, manual publish, and empty/omitted inputs.mode all resolve to release-publish.
    expect(resolveGroup({ eventName: 'push' })).toBe('release-publish');
    expect(resolveGroup({ eventName: 'workflow_dispatch', mode: 'publish' })).toBe('release-publish');
    expect(resolveGroup({ eventName: 'workflow_dispatch', mode: '' })).toBe('release-publish');
    expect(resolveGroup({ eventName: 'workflow_dispatch' })).toBe('release-publish');

    // Unrecognized scheduled cron falls back to release-<cron> instead of colliding with release-publish.
    expect(resolveGroup({ eventName: 'schedule', schedule: '0 12 * * 3' })).toBe('release-0 12 * * 3');

    // Every cron under on.schedule must be explicitly mapped in concurrency.group.
    const scheduleBlockMatch = WORKFLOW.match(/^ {2}schedule:\r?\n((?: {4}- cron:.*\r?\n?)+)/m);
    expect(scheduleBlockMatch, 'expected on.schedule cron entries in release.yml').not.toBeNull();
    const scheduledCrons = [...(scheduleBlockMatch ? scheduleBlockMatch[1] : '').matchAll(/cron:\s*'([^']+)'/g)].map(
      (match) => match[1]
    );
    expect(scheduledCrons.length).toBeGreaterThanOrEqual(2);
    for (const cron of scheduledCrons) {
      expect(groupTemplate, `cron "${cron}" must be mapped in concurrency.group`).toContain(`'${cron}'`);
      const resolved = resolveGroup({ eventName: 'schedule', schedule: cron });
      expect(resolved, `cron "${cron}" should normalize to a canonical mode key`).not.toBe(`release-${cron}`);
      expect(resolved, `cron "${cron}" should not fall back to release-publish`).not.toBe('release-publish');
    }
  });

  it('has no direct Wrangler deploy job or Cloudflare credentials', () => {
    expect(WORKFLOW).not.toContain('deploy-cloudflare:');
    expect(WORKFLOW).not.toContain('wrangler deploy');
    expect(WORKFLOW).not.toContain('CLOUDFLARE_API_TOKEN');
    expect(WORKFLOW).not.toContain('CLOUDFLARE_ACCOUNT_ID');
  });

  it('runs pre-release CI quality gates with shared composite actions, coverage, Rust checks, and deferred audits before opening a release PR', () => {
    const verifyStart = WORKFLOW.indexOf('\n  verify:');
    const prepareStart = WORKFLOW.indexOf('\n  prepare-release-pr:');
    const buildStart = WORKFLOW.indexOf('\n  build:');
    expect(verifyStart).toBeGreaterThan(-1);
    expect(prepareStart).toBeGreaterThan(verifyStart);
    expect(buildStart).toBeGreaterThan(prepareStart);

    const verifyJob = WORKFLOW.slice(verifyStart, prepareStart);
    const verifySetupMatch = verifyJob.match(/name:\s*Setup Environment[\s\S]*?(?=\n {6}- name:|$)/);
    expect(verifySetupMatch).not.toBeNull();
    expect(verifySetupMatch![0]).toContain('uses: ./.github/actions/setup');
    expect(verifySetupMatch![0]).toContain("ensure-wasm: 'true'");
    expect(verifySetupMatch![0]).toContain("setup-rust: 'true'");
    expect(verifyJob).toContain('uses: ./.github/actions/static-security-checks');
    expect(verifyJob).toContain('VITEST_COVERAGE: "true"');
    expect(verifyJob).toContain('pnpm exec vitest run --coverage');
    expect(verifyJob).toContain('node scripts/ci/ci_gate.js coverage');
    expect(verifyJob).not.toContain('VITEST_SHARD_RUN');
    expect(verifyJob).toContain('uses: ./.github/actions/rust-checks');
    expect(verifyJob).toContain('pnpm run build');
    expect(verifyJob).toContain('node scripts/check-bundle-size.js');
    expect(verifyJob).toContain('pnpm run test:build');
    expect(verifyJob).toContain('uses: ./.github/actions/dependency-audits');

    // No duplicated inline static, security, Rust, or audit commands in verify.
    expect(verifyJob).not.toContain('pnpm audit');
    expect(verifyJob).not.toContain('pnpm run lint');
    expect(verifyJob).not.toContain('shellcheck');
    expect(verifyJob).not.toContain('semgrep');
    expect(verifyJob).not.toContain('cargo ');
    expect(verifyJob).not.toContain('pnpm run wasm:check');

    // Dependency audits run last so an upstream advisory never skips earlier gates.
    const staticIdx = verifyJob.indexOf('uses: ./.github/actions/static-security-checks');
    const coverageIdx = verifyJob.indexOf('pnpm exec vitest run --coverage');
    const coverageGateIdx = verifyJob.indexOf('node scripts/ci/ci_gate.js coverage');
    const rustIdx = verifyJob.indexOf('uses: ./.github/actions/rust-checks');
    const buildIdx = verifyJob.indexOf('pnpm run build');
    const testBuildIdx = verifyJob.indexOf('pnpm run test:build');
    const auditsIdx = verifyJob.indexOf('uses: ./.github/actions/dependency-audits');
    expect(staticIdx).toBeGreaterThan(-1);
    expect(coverageIdx).toBeGreaterThan(staticIdx);
    expect(coverageGateIdx).toBeGreaterThan(coverageIdx);
    expect(rustIdx).toBeGreaterThan(coverageGateIdx);
    expect(buildIdx).toBeGreaterThan(rustIdx);
    expect(testBuildIdx).toBeGreaterThan(buildIdx);
    expect(auditsIdx).toBeGreaterThan(testBuildIdx);
    expect(verifyJob.slice(auditsIdx)).not.toMatch(/\n {6}- name:/);

    const prepareJob = WORKFLOW.slice(prepareStart, buildStart);
    expect(prepareJob).toContain('needs: [weekly-plan, verify]');
    expect(prepareJob).toContain('contents: write');
    expect(prepareJob).toContain('pull-requests: write');
    expect(prepareJob).toContain('persist-credentials: false');
    expect(prepareJob).toContain('echo "::add-mask::$auth"');
    expect(prepareJob).toContain('http.https://github.com/.extraheader=AUTHORIZATION: basic $auth');
    expect(prepareJob).toContain('node scripts/release_engine.js --generate-changelog');
    expect(prepareJob).toContain('chore(release): ${RELEASE_TAG}');
    expect(prepareJob).toContain('.github/rulesets/main.json');
    expect(prepareJob).not.toContain('--auto');
  });

  // ADR 0054: the built-in token opens the PR, then starts the two required Actions checks.
  it('opens the release PR with the built-in token and needs no release secret', () => {
    expect(WORKFLOW).not.toContain('RELEASE_PR_TOKEN');
    const prepareJob = WORKFLOW.slice(WORKFLOW.indexOf('\n  prepare-release-pr:'), WORKFLOW.indexOf('\n  build:'));
    expect(prepareJob).not.toContain('secrets.');
    expect(prepareJob).toContain('GH_TOKEN: ${{ github.token }}');
    expect(prepareJob).toContain('actions: write');
  });

  it('pins the verified main revision across weekly-plan, verify, and prepare-release-pr without untrusted checkout refs', () => {
    const planStart = WORKFLOW.indexOf('\n  weekly-plan:');
    const verifyStart = WORKFLOW.indexOf('\n  verify:');
    const prepareStart = WORKFLOW.indexOf('\n  prepare-release-pr:');
    const buildStart = WORKFLOW.indexOf('\n  build:');
    expect(planStart).toBeGreaterThan(-1);
    expect(verifyStart).toBeGreaterThan(planStart);
    expect(prepareStart).toBeGreaterThan(verifyStart);
    expect(buildStart).toBeGreaterThan(prepareStart);

    const planJob = WORKFLOW.slice(planStart, verifyStart);
    expect(planJob).toContain('base_rev: ${{ steps.plan.outputs.base_rev }}');
    expect(planJob).toContain('BASE_REV=$(git rev-parse HEAD)');
    expect(planJob).toContain('echo "base_rev=$BASE_REV" >> "$GITHUB_OUTPUT"');

    const verifyJob = WORKFLOW.slice(verifyStart, prepareStart);
    expect(verifyJob).toContain('ref: main');
    expect(verifyJob).toContain('BASE_REV: ${{ needs.weekly-plan.outputs.base_rev }}');
    expect(verifyJob).toContain('[[ ! "$BASE_REV" =~ ^[0-9a-f]{40}$ ]]');
    expect(verifyJob).toContain('git merge-base --is-ancestor "$BASE_REV" origin/main');
    const detachAt = verifyJob.indexOf('git checkout --detach "$BASE_REV"');
    const setupAt = verifyJob.indexOf('uses: ./.github/actions/setup');
    expect(detachAt).toBeGreaterThan(-1);
    expect(setupAt).toBeGreaterThan(detachAt);

    const prepareJob = WORKFLOW.slice(prepareStart, buildStart);
    expect(prepareJob).toContain('ref: main');
    expect(prepareJob).toContain('BASE_REV: ${{ needs.weekly-plan.outputs.base_rev }}');
    expect(prepareJob).toContain('[[ ! "$BASE_REV" =~ ^[0-9a-f]{40}$ ]]');
    expect(prepareJob).toContain('git merge-base --is-ancestor "$BASE_REV" origin/main');
    expect(prepareJob).toContain('checkout -B "$RELEASE_BRANCH" "$BASE_REV"');
    expect(prepareJob).not.toContain('checkout -B "$RELEASE_BRANCH" main');
    expect(prepareJob).toContain('BASE_SHORT="${BASE_REV:0:7}"');
    expect(prepareJob).toContain('\\`${BASE_SHORT}\\`');
  });

  it('queries the remote release branch with authenticated ls-remote and pushes with an explicit lease', () => {
    const prepareJob = WORKFLOW.slice(WORKFLOW.indexOf('\n  prepare-release-pr:'), WORKFLOW.indexOf('\n  build:'));
    expect(prepareJob).not.toContain('|| true');
    expect(prepareJob).not.toContain('fetch origin "$RELEASE_BRANCH"');
    expect(prepareJob).toContain('git -c core.hooksPath=/dev/null');
    expect(prepareJob).toContain('http.https://github.com/.extraheader=AUTHORIZATION: basic $auth');
    expect(prepareJob).toContain('ls-remote --exit-code --heads origin "refs/heads/${RELEASE_BRANCH}"');
    expect(prepareJob).toContain('if [ "$LS_STATUS" -eq 0 ]; then');
    expect(prepareJob).toContain('elif [ "$LS_STATUS" -eq 2 ]; then');
    expect(prepareJob).toContain('REMOTE_TIP=""');
    expect(prepareJob).toContain('"--force-with-lease=refs/heads/${RELEASE_BRANCH}:${REMOTE_TIP}"');
    expect(prepareJob).toContain('origin "HEAD:refs/heads/${RELEASE_BRANCH}"');
  });

  it('starts CI (full tier), PR Title, and CodeQL on the release branch after a new push or a new PR', () => {
    const prepareJob = WORKFLOW.slice(WORKFLOW.indexOf('\n  prepare-release-pr:'), WORKFLOW.indexOf('\n  build:'));
    const pushAt = prepareJob.indexOf('"--force-with-lease=refs/heads/${RELEASE_BRANCH}:${REMOTE_TIP}"');
    const createAt = prepareJob.indexOf('gh pr create');
    const dispatchAt = prepareJob.indexOf('- name: Start the required checks on the release branch');
    expect(pushAt).toBeGreaterThan(-1);
    expect(createAt).toBeGreaterThan(pushAt);
    expect(dispatchAt).toBeGreaterThan(createAt);

    expect(prepareJob).toContain('echo "pushed=true" >> "$GITHUB_OUTPUT"');
    expect(prepareJob).toContain('echo "created=true" >> "$GITHUB_OUTPUT"');
    expect(prepareJob).toContain('docs/adr/0056-advisory-workers-builds-check.md');
    expect(prepareJob).toContain(
      'Wait for the required checks (\\`CI\\` full tier, \\`PR Title\\`, and \\`CodeQL\\`) to pass, and verify the Cloudflare preview URL from the advisory \\`Workers Builds: qrcraftly\\` check.'
    );

    const dispatchStep = prepareJob.slice(dispatchAt);
    expect(dispatchStep).toContain("if: steps.push.outputs.pushed == 'true' || steps.pr.outputs.created == 'true'");
    expect(dispatchStep).toContain('gh workflow run main.yml --ref "$RELEASE_BRANCH" -f full=true');
    expect(dispatchStep).toContain('gh workflow run pr-title.yml --ref "$RELEASE_BRANCH"');
    expect(dispatchStep).toContain('gh workflow run codeql.yml --ref "$RELEASE_BRANCH"');
    expect(dispatchStep).toContain(
      'Started required checks \\`CI\\` (full tier), \\`PR Title\\`, and \\`CodeQL\\` on \\`${RELEASE_BRANCH}\\`. Cloudflare Workers Builds reports the advisory \\`Workers Builds: qrcraftly\\` check for the preview URL on the same commit.'
    );
  });

  interface RulesetDocument {
    rules: Array<{
      type: string;
      parameters?: {
        required_status_checks?: Array<{ context: string }>;
        code_scanning_tools?: Array<{ tool: string }>;
      };
    }>;
  }

  const REQUIRED_CHECK_TO_WORKFLOW: Readonly<Record<string, string>> = {
    CI: 'main.yml',
    'PR Title': 'pr-title.yml',
    CodeQL: 'codeql.yml',
  };

  function extractDispatchedWorkflows(dispatchStep: string): Set<string> {
    const dispatched = new Set<string>();
    for (const match of dispatchStep.matchAll(/gh workflow run\s+([a-zA-Z0-9._-]+\.yml)\b/g)) {
      dispatched.add(match[1]);
    }
    return dispatched;
  }

  function findUndispatchedRulesetChecks(ruleset: RulesetDocument, dispatchedWorkflows: ReadonlySet<string>): string[] {
    const requiredChecks = [
      ...ruleset.rules.flatMap((rule) => rule.parameters?.required_status_checks ?? []).map((check) => check.context),
      ...ruleset.rules.flatMap((rule) => rule.parameters?.code_scanning_tools ?? []).map((tool) => tool.tool),
    ];

    return requiredChecks.filter((checkName) => {
      const workflowFile = REQUIRED_CHECK_TO_WORKFLOW[checkName];
      return !workflowFile || !dispatchedWorkflows.has(workflowFile);
    });
  }

  it('dispatches workflows that accept workflow_dispatch and cover every required status check and code scanning tool in both main rulesets', () => {
    const prepareJob = WORKFLOW.slice(WORKFLOW.indexOf('\n  prepare-release-pr:'), WORKFLOW.indexOf('\n  build:'));
    const dispatchAt = prepareJob.indexOf('- name: Start the required checks on the release branch');
    expect(dispatchAt).toBeGreaterThan(-1);
    const dispatchedWorkflows = extractDispatchedWorkflows(prepareJob.slice(dispatchAt));
    expect(dispatchedWorkflows).toEqual(new Set(['main.yml', 'pr-title.yml', 'codeql.yml']));

    const ci = fs.readFileSync(path.join(repoRoot, '.github/workflows/main.yml'), 'utf8');
    const title = fs.readFileSync(path.join(repoRoot, '.github/workflows/pr-title.yml'), 'utf8');
    const codeql = fs.readFileSync(path.join(repoRoot, '.github/workflows/codeql.yml'), 'utf8');

    expect(ci).toContain('workflow_dispatch:');
    expect(ci).toMatch(/\n {4}name: CI\n/);
    expect(title).toContain('workflow_dispatch:');
    expect(title).toMatch(/\n {4}name: PR Title\n/);
    expect(codeql).toContain('workflow_dispatch:');
    expect(codeql).toMatch(/^name: CodeQL\r?$/m);
    expect(codeql).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");

    for (const rulesetFile of ['.github/rulesets/main.json', '.github/rulesets/main-merge-queue.json']) {
      const ruleset: RulesetDocument = JSON.parse(fs.readFileSync(path.join(repoRoot, rulesetFile), 'utf8'));
      const statusChecks = ruleset.rules
        .flatMap((rule) => rule.parameters?.required_status_checks ?? [])
        .map((check) => check.context);
      const codeScanningTools = ruleset.rules
        .flatMap((rule) => rule.parameters?.code_scanning_tools ?? [])
        .map((tool) => tool.tool);

      expect(statusChecks, `${rulesetFile} required_status_checks`).toEqual(expect.arrayContaining(['CI', 'PR Title']));
      expect(codeScanningTools, `${rulesetFile} code_scanning_tools`).toEqual(expect.arrayContaining(['CodeQL']));
      expect(findUndispatchedRulesetChecks(ruleset, dispatchedWorkflows), `${rulesetFile} parity`).toEqual([]);
    }
  });

  it('catches synthetic missing code_scanning tools and required_status_checks contexts in ruleset parity checks', () => {
    const dispatched = new Set(['main.yml', 'pr-title.yml', 'codeql.yml']);
    const baseRuleset: RulesetDocument = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.github/rulesets/main.json'), 'utf8')
    );

    const missingCodeScanningRuleset: RulesetDocument = {
      rules: [
        ...baseRuleset.rules,
        {
          type: 'code_scanning',
          parameters: {
            code_scanning_tools: [{ tool: 'SyntheticScanner' }],
          },
        },
      ],
    };
    expect(findUndispatchedRulesetChecks(missingCodeScanningRuleset, dispatched)).toEqual(['SyntheticScanner']);

    const missingStatusCheckRuleset: RulesetDocument = {
      rules: [
        ...baseRuleset.rules,
        {
          type: 'required_status_checks',
          parameters: {
            required_status_checks: [{ context: 'Synthetic Gate' }],
          },
        },
      ],
    };
    expect(findUndispatchedRulesetChecks(missingStatusCheckRuleset, dispatched)).toEqual(['Synthetic Gate']);

    const withoutCodeqlDispatch = new Set(['main.yml', 'pr-title.yml']);
    expect(findUndispatchedRulesetChecks(baseRuleset, withoutCodeqlDispatch)).toEqual(['CodeQL']);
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
