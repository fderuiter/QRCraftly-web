import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import ts from 'typescript';
import stagedRules from '../scripts/hooks/staged.config.js';
import { LINT_ALL_EXTRA_GROUPS, LINT_GROUPS, getLintGroups, report, runLintGroups } from '../scripts/lint.js';
import { scanFileForPathInvariants } from '../scripts/path_invariance_auditor.js';
import { formatAuditPath, runFileAudit } from '../scripts/utils/auditRunner.js';
import { resolveCommand, resolveExecutable } from '../scripts/utils/execHelper.js';

const root = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

/** Minimal GitHub Actions `paths` glob matcher: `**` crosses folders, `*` does not. */
function matchesGlob(file: string, glob: string): boolean {
  const pattern = glob
    .split('**')
    .map(part => part.split('*').map(chunk => chunk.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*'))
    .join('.*');
  return new RegExp(`^${pattern}$`).test(file);
}

type PackageJson = {
  scripts: Record<string, string>;
  engines?: Record<string, string>;
  overrides?: unknown;
  devDependencies: Record<string, string>;
};

const pkg: PackageJson = JSON.parse(read('package.json'));

describe('CI triggers and tiers (main.yml, ADR 0050)', () => {
  const workflow = read('.github/workflows/main.yml');

  it('runs on pull requests, pushes to main (static-only), merge groups, weekly (Sunday) and by hand', () => {
    expect(workflow).toMatch(/pull_request:\n\s+branches: \[main\]\n\s+types: \[opened, synchronize, reopened, ready_for_review, closed\]/);
    expect(workflow).toMatch(/push:\n\s+branches: \[main\]/);
    expect(workflow).toMatch(/merge_group:\n\s+types: \[checks_requested\]/);
    expect(workflow).toMatch(/schedule:\n\s+- cron: '0 7 \* \* 0'/);
    expect(workflow).toContain('workflow_dispatch:');
    expect(jobBlock('plan')).toContain("if: github.event.action != 'closed'");
  });

  it('lets the plan decide the E2E, WASM and Lighthouse tiers', () => {
    expect(jobBlock('plan')).toContain('run: node scripts/ci/ci_plan.js');
    expect(jobBlock('dependency-review')).toContain("if: needs.plan.outputs.dependency_review == 'true'");
    expect(jobBlock('test-shard')).toContain("if: needs.plan.outputs.unit_tests == 'true'");
    expect(jobBlock('wasm-reproducible')).toContain("if: needs.plan.outputs.wasm_reproducible == 'true'");
    expect(jobBlock('e2e')).toContain("if: needs.plan.outputs.e2e != 'none'");
    expect(jobBlock('e2e')).toContain('pnpm run test:e2e --project=chromium --project=chromium-csp --shard="$SHARD/$TOTAL_SHARDS"');
    expect(jobBlock('lighthouse')).toContain("if: needs.plan.outputs.lighthouse != 'none'");
    expect(jobBlock('lighthouse')).toContain('run: node scripts/ci/lighthouse_sample.js dist/lighthouserc.json');
    expect(jobBlock('lighthouse')).toContain('temporaryPublicStorage: false');
    expect(jobBlock('lighthouse')).toContain('runs: 3');
    expect(jobBlock('lighthouse')).toContain('if: always() && !cancelled()');
    const lhciBase = JSON.parse(read('lighthouserc.json'));
    expect(lhciBase.ci.collect.numberOfRuns).toBeGreaterThanOrEqual(3);
    expect(lhciBase.ci.collect.numberOfRuns % 2).toBe(1);
  });

  it('folds dependency audits into static-validation via shared composite actions and deduplicates pip install', () => {
    const staticVal = jobBlock('static-validation');
    const staticChecksAction = read('.github/actions/static-security-checks/action.yml');
    const auditsAction = read('.github/actions/dependency-audits/action.yml');

    expect(staticVal).toContain('uses: ./.github/actions/static-security-checks');
    expect(staticVal).toContain('changed-files: ${{ steps.changed-files.outputs.files }}');
    expect(staticVal).toContain("skip-secret-scan: ${{ steps.changed-files.outputs.any_changed != 'true' }}");
    expect(staticVal).toContain('uses: ./.github/actions/dependency-audits');
    expect(workflow).not.toMatch(/^ {2}dependency-audit:/m);

    // Dependency audits run after all static/security checks so a newly published
    // upstream advisory never hides lint, ShellCheck, secret scan, or Semgrep results.
    const staticChecksIdx = staticVal.indexOf('uses: ./.github/actions/static-security-checks');
    const auditsIdx = staticVal.indexOf('uses: ./.github/actions/dependency-audits');
    expect(staticChecksIdx).toBeGreaterThan(-1);
    expect(auditsIdx).toBeGreaterThan(staticChecksIdx);

    // Shared static-security-checks composite action runs lint, ShellCheck, secret scan, Python setup, and Semgrep.
    expect(staticChecksAction).toContain('run: pnpm run lint');
    expect(staticChecksAction).toContain('run: pnpm run check:shellcheck');
    expect(staticChecksAction).toContain('run: node scripts/secret-scanner.js');
    expect(staticChecksAction).toMatch(/uses: actions\/setup-python@[0-9a-f]{40}/);
    const pipInstallMatches = staticChecksAction.match(/pip install --require-hashes -r requirements\.txt/g) ?? [];
    expect(pipInstallMatches).toHaveLength(1);
    expect(staticChecksAction).toContain('run: semgrep ci --config=semgrep.yml --metrics=off --disable-version-check');
    expect(staticChecksAction).toContain('run: pnpm run test:semgrep');

    // Shared dependency-audits composite action runs both audits with continue-on-error then fails at the gate.
    expect(auditsAction).toContain('run: node scripts/ci/pnpm_audit.js --audit-level=high');
    expect(auditsAction).toContain('run: node scripts/ci/python_audit.js');
    expect(auditsAction).not.toContain('--ignore-vuln');
    expect(auditsAction).not.toContain('Semgrep 1.188.0');
    const nodeAuditIdx = auditsAction.indexOf('name: Audit Node Dependencies');
    const pythonAuditIdx = auditsAction.indexOf('name: Audit Python Dependencies');
    const failAuditIdx = auditsAction.indexOf('name: Fail When Dependency Audit Failed');
    expect(nodeAuditIdx).toBeGreaterThan(-1);
    expect(pythonAuditIdx).toBeGreaterThan(nodeAuditIdx);
    expect(failAuditIdx).toBeGreaterThan(pythonAuditIdx);
    expect(auditsAction).toContain('id: node-audit\n      continue-on-error: true');
    expect(auditsAction).toContain('id: python-audit\n      continue-on-error: true');
    expect(auditsAction).toContain("if: ${{ steps.node-audit.outcome == 'failure' || steps.python-audit.outcome == 'failure' }}");
  });

  it('passes MERGE_GROUP_BASE_SHA to both ci_plan.js and changed_files.js', () => {
    expect(jobBlock('plan')).toContain('MERGE_GROUP_BASE_SHA: ${{ github.event.merge_group.base_sha }}');
    expect(jobBlock('static-validation')).toContain('MERGE_GROUP_BASE_SHA: ${{ github.event.merge_group.base_sha }}');
  });

  it('fails the CI aggregate on a failed plan or unexpectedly skipped planned job, and verifies unit shards and coverage', () => {
    const ci = jobBlock('ci');
    expect(ci).toMatch(/needs: \[plan, static-validation, dependency-review, test-shard, slow-tests, wasm-reproducible, e2e, build, lighthouse\]/);
    expect(ci).toContain("if: ${{ !cancelled() && github.event.action != 'closed' }}");
    expect(ci).toContain('run: node .ci-gate/scripts/ci/ci_gate.js plan');
    expect(ci).toContain('PLAN_DEPENDENCY_REVIEW: ${{ needs.plan.outputs.dependency_review }}');
    expect(ci).toContain('PLAN_UNIT_TESTS: ${{ needs.plan.outputs.unit_tests }}');
    expect(ci).toContain('RESULT_DEPENDENCY_REVIEW: ${{ needs.dependency-review.result }}');
    expect(ci).toContain('RESULT_TEST_SHARD: ${{ needs.test-shard.result }}');
    expect(ci).toContain('RESULT_WASM_REPRODUCIBLE: ${{ needs.wasm-reproducible.result }}');
    expect(ci).toContain('RESULT_BUILD: ${{ needs.build.result }}');
    expect(ci).toContain('RESULT_E2E: ${{ needs.e2e.result }}');
    expect(ci).toContain('RESULT_LIGHTHOUSE: ${{ needs.lighthouse.result }}');
    expect(ci).not.toContain('join(needs.*.result');
    expect(ci).not.toContain("needs.test-shard.result == 'success'");
    expect(ci).toContain('run: node scripts/ci/ci_gate.js shards');
    expect(ci).toContain('run: node scripts/ci/ci_gate.js coverage');
    expect(ci).toContain('contents: read');
    expect(ci).not.toContain('issues: write');
    expect(ci).toContain('pnpm exec vitest run --merge-reports --coverage');
    expect(ci).toContain('run: node scripts/ci/coverage_summary.js');
    expect(ci).not.toContain('VITEST_SHARD_RUN');
  });

  it('syncs the scheduled alert issue in a separate schedule-only job so CI stays read-only on PRs', () => {
    const nightly = jobBlock('nightly-issue');
    expect(nightly).toContain('needs: [plan, ci]');
    expect(nightly).toContain("if: always() && !cancelled() && github.event_name == 'schedule' && needs.plan.outputs.run_checks == 'true'");
    expect(nightly).toContain('contents: read');
    expect(nightly).toContain('issues: write');
    expect(nightly).toContain('persist-credentials: false');
    expect(nightly).toContain('CI_OUTCOME: ${{ needs.ci.result }}');
    expect(nightly).toContain('run: node scripts/ci/nightly_issue.js');
  });

  it('runs unit tests in 2 parallel shards and merges coverage in the CI gate', () => {
    const shard = jobBlock('test-shard');
    expect(shard).toContain('shard: [1, 2]');
    expect(shard).toContain('fail-fast: false');
    expect(shard).toContain('VITEST_SHARD_RUN: "true"');
    expect(shard).toContain('--shard="$SHARD/2" --reporter=blob');
    // A failing shard names its test in the log and as a PR annotation (#1482).
    expect(shard).toContain('--reporter=dot --reporter=github-actions');
    expect(shard).toContain('--outputFile.blob=');
    expect(shard).toContain('include-hidden-files: true');
    expect(workflow).not.toMatch(/^ {2}test:/m);
    expect(read('vite.config.ts')).toContain("thresholds: process.env.VITEST_SHARD_RUN === 'true' ? {} : { ...coverageThresholds }");
  });
});

describe('documentation checks wiring', () => {
  it('defines docs:lint with every doc audit', () => {
    const docsLint = pkg.scripts['docs:lint'];
    for (const step of ['audit_markdown.js', 'validate_adrs.js', 'validate_ui_catalog.js', 'verify_doc_constants.ts']) {
      expect(docsLint).toContain(step);
    }
  });

  it('runs docs:lint from lint, and builds the docs manifest in Vite instead of committing it', () => {
    expect(LINT_GROUPS.flat().map((command) => command.join(' '))).toContain('pnpm run docs:lint');
    for (const script of Object.values(pkg.scripts)) {
      expect(script).not.toContain('compile_docs_manifest.js');
    }
    expect(fs.existsSync(path.join(process.cwd(), 'src/data/docs_manifest.json'))).toBe(false);
    expect(fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8')).toContain('docsManifest()');
  });

  it('runs the doc checks from the pre-commit hook for staged Markdown files', () => {
    const commands = stagedRules
      .filter(rule => rule.match('docs/adr/0001-client-side-storage-allowlist.md'))
      .flatMap(rule => rule.commands.map(command => command.run.join(' ')))
      .join('\n');
    expect(commands).toContain('prettier --write');
    expect(commands).toContain('node scripts/audit_markdown.js');
    expect(commands).toContain('node scripts/validate_adrs.js');
    expect(commands).not.toContain('compile_docs_manifest.js');
  });
});

describe('package.json hygiene', () => {
  it('declares engines matching the lockfile Node requirement', () => {
    expect(pkg.engines?.node).toBe('^22.22.2 || >=24.15.0');
    expect(read('.nvmrc').trim()).toBe('22.22.2');
    expect(read('.node-version').trim()).toBe('22.22.2');
  });

  it('keeps @types/node on the Node 22 line', () => {
    expect(pkg.devDependencies['@types/node']).toMatch(/^\^22\./);
  });

  it('has no npx calls, ignored overrides, unused deps or duplicate aliases', () => {
    for (const command of Object.values(pkg.scripts)) {
      expect(command).not.toMatch(/\bnpx\b/);
    }
    expect(pkg.overrides).toBeUndefined();
    expect(pkg.devDependencies['bidi-js']).toBeUndefined();
    const commands = Object.values(pkg.scripts);
    expect(new Set(commands).size).toBe(commands.length);
  });

  it('keeps pnpm overrides in pnpm-workspace.yaml', () => {
    const workspace = read('pnpm-workspace.yaml');
    expect(workspace).toMatch(/^overrides:/m);
    expect(workspace).toContain('sharp: "^0.35.5"');
  });

  it('gives every pnpm override a comment saying why it exists', () => {
    const lines = read('pnpm-workspace.yaml').split(/\r?\n/);
    const start = lines.indexOf('overrides:');
    const block: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (line !== '' && !line.startsWith(' ')) break;
      block.push(line);
    }
    const entries = block.flatMap((line, i) => (/^ {2}[^#\s]/.test(line) ? [i] : []));
    expect(entries.length).toBeGreaterThan(0);
    for (const i of entries) {
      expect(block[i - 1], `override "${block[i].trim()}" needs a comment line above it`).toMatch(/^ {2}#/);
    }
  });
});

describe('setup composite action', () => {
  const action = read('.github/actions/setup/action.yml');

  it('installs pnpm with pnpm/action-setup and Node from .nvmrc, not npm install -g', () => {
    expect(action).toMatch(/uses: pnpm\/action-setup@[0-9a-f]{40}/);
    expect(action).toContain('node-version-file: .nvmrc');
    expect(action).not.toMatch(/npm install -g/);
  });

  it('reports the real cache result instead of a hard-coded value', () => {
    expect(action).toContain('value: ${{ steps.setup-node.outputs.cache-hit }}');
    expect(action).not.toMatch(/cache-hit[^\n]*"true"/);
  });

  it('keeps ${{ }} expressions out of run: blocks', () => {
    const runLines = action.split(/\r?\n/).filter(line => /^\s*run:/.test(line));
    for (const line of runLines) {
      expect(line).not.toContain('${{');
    }
  });

  it('supports cache-playwright input with actions/cache for ~/.cache/ms-playwright', () => {
    expect(action).toContain('cache-playwright:');
    expect(action).toContain('playwright-cache-scope:');
    expect(action).toContain('default: "false"');
    expect(action).toMatch(/uses: actions\/cache@1bd1e32a3bdc45362d1e726936510720a7c30a57/);
    expect(action).toContain('path: ~/.cache/ms-playwright');
    expect(action).toContain("key: ${{ runner.os }}-playwright-${{ hashFiles('pnpm-lock.yaml') }}");
  });

  it('fails fast before caching when cache-playwright is true and playwright-cache-scope is empty', () => {
    const validateIdx = action.indexOf('- name: Validate Playwright cache scope');
    const cacheIdx = action.indexOf('- name: Cache Playwright Browsers');
    expect(validateIdx).toBeGreaterThan(-1);
    expect(cacheIdx).toBeGreaterThan(validateIdx);
    const validateStep = action.slice(validateIdx, cacheIdx);
    expect(validateStep).toContain("if: ${{ inputs.cache-playwright == 'true' }}");
    expect(validateStep).toContain('PLAYWRIGHT_CACHE_SCOPE: ${{ inputs.playwright-cache-scope }}');
    expect(validateStep).toContain('::error::');
    expect(validateStep).toContain('exit 1');
  });

  it('caches src/wasm/modem.wasm under an exact sidecar hash key and verifies its SHA-256 before skipping Rust', () => {
    const wasmCacheIdx = action.indexOf('- name: Cache WebAssembly modem binary');
    const verifyIdx = action.indexOf('- name: Verify cached WebAssembly modem binary');
    const rustInstallIdx = action.indexOf('- name: Install the pinned Rust toolchain');
    const rustCacheIdx = action.indexOf('- name: Cache Cargo dependencies and build outputs');
    const wasmEnsureIdx = action.indexOf('- name: Build uncommitted WebAssembly modules');

    expect(wasmCacheIdx).toBeGreaterThan(-1);
    expect(verifyIdx).toBeGreaterThan(wasmCacheIdx);
    expect(rustInstallIdx).toBeGreaterThan(verifyIdx);
    expect(rustCacheIdx).toBeGreaterThan(rustInstallIdx);
    expect(wasmEnsureIdx).toBeGreaterThan(rustCacheIdx);

    const wasmCacheStep = action.slice(wasmCacheIdx, verifyIdx);
    expect(wasmCacheStep).toContain("if: ${{ inputs.ensure-wasm == 'true' }}");
    expect(wasmCacheStep).toMatch(/uses: actions\/cache@[0-9a-f]{40}/);
    expect(wasmCacheStep).toContain('path: src/wasm/modem.wasm');
    expect(wasmCacheStep).toContain("hashFiles('src/wasm/modem.wasm.sha256')");
    expect(wasmCacheStep).not.toContain('restore-keys');

    const verifyStep = action.slice(verifyIdx, rustInstallIdx);
    expect(verifyStep).toContain('id: verify-wasm');
    expect(verifyStep).toContain("if: ${{ inputs.ensure-wasm == 'true' }}");
    expect(verifyStep).toContain('./scripts/build_wasm.js');
    expect(verifyStep).toContain("isModuleUpToDate('modem')");
    expect(verifyStep).toContain("rmSync('src/wasm/modem.wasm'");
    expect(verifyStep).toContain('GITHUB_OUTPUT');
    expect(verifyStep).toContain('verified=');

    const setupRustInputIdx = action.indexOf('  setup-rust:');
    const outputsIdx = action.indexOf('\noutputs:');
    expect(setupRustInputIdx).toBeGreaterThan(-1);
    expect(outputsIdx).toBeGreaterThan(setupRustInputIdx);
    const setupRustInput = action.slice(setupRustInputIdx, outputsIdx);
    expect(setupRustInput).toContain('required: false');
    expect(setupRustInput).toContain('default: "false"');

    const rustSetupGate =
      "if: ${{ inputs.setup-rust == 'true' || (inputs.ensure-wasm == 'true' && steps.verify-wasm.outputs.verified != 'true') }}";
    const wasmBuildGate = "if: ${{ inputs.ensure-wasm == 'true' && steps.verify-wasm.outputs.verified != 'true' }}";
    const rustInstallStep = action.slice(rustInstallIdx, rustCacheIdx);
    const rustCacheStep = action.slice(rustCacheIdx, wasmEnsureIdx);
    const wasmEnsureStep = action.slice(wasmEnsureIdx);

    expect(rustInstallStep).toContain(rustSetupGate);
    expect(rustInstallStep).toContain('rustup toolchain install');
    expect(rustCacheStep).toContain(rustSetupGate);
    expect(rustCacheStep).toMatch(/uses: Swatinem\/rust-cache@[0-9a-f]{40}/);
    expect(wasmEnsureStep).toContain(wasmBuildGate);
    expect(wasmEnsureStep).toContain('run: pnpm run wasm:ensure');
  });
});

/** Extracts `with:` blocks for every step that sets `cache-playwright` in a workflow file. */
function findCachePlaywrightCalls(workflowContent: string): Array<{
  cachePlaywright: string;
  playwrightCacheScope: string | null;
}> {
  const lines = workflowContent.split(/\r?\n/);
  const calls: Array<{ cachePlaywright: string; playwrightCacheScope: string | null }> = [];

  for (let i = 0; i < lines.length; i += 1) {
    const withMatch = /^(\s*)with:\s*$/.exec(lines[i]);
    if (!withMatch) continue;
    const withIndent = withMatch[1].length;
    let cachePlaywright: string | null = null;
    let playwrightCacheScope: string | null = null;

    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (/^\s*(#.*)?$/.test(line)) continue;
      const indent = line.length - line.trimStart().length;
      if (indent <= withIndent) break;

      const entryMatch = /^\s*([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
      if (!entryMatch) continue;
      const [, key, rawValue] = entryMatch;
      const value = rawValue.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
      if (key === 'cache-playwright') cachePlaywright = value;
      if (key === 'playwright-cache-scope') playwrightCacheScope = value;
    }

    if (cachePlaywright !== null) {
      calls.push({ cachePlaywright, playwrightCacheScope });
    }
  }

  return calls;
}

describe('playwright browser caching in workflows', () => {
  it('enables cache-playwright with explicit scopes across release, main, deploy-verify, readme-assets, and update-snapshots', () => {
    const deployVerify = jobBlock('verify-staging', '.github/workflows/deploy-verify.yml');
    expect(deployVerify).toContain("cache-playwright: 'true'");
    expect(deployVerify).toContain('playwright-cache-scope: chromium-ubuntu-latest');

    const releaseSmoke = jobBlock('smoke-tests', '.github/workflows/release.yml');
    expect(releaseSmoke).toContain("cache-playwright: 'true'");
    expect(releaseSmoke).toContain('playwright-cache-scope: chromium-ubuntu-latest');

    const releaseCustomDomain = jobBlock('custom-domain-smoke', '.github/workflows/release.yml');
    expect(releaseCustomDomain).toContain("cache-playwright: 'true'");
    expect(releaseCustomDomain).toContain('playwright-cache-scope: chromium-ubuntu-latest');

    expect(jobBlock('e2e')).toContain("cache-playwright: 'true'");
    expect(jobBlock('e2e')).toContain('playwright-cache-scope: ${{ matrix.target.browser }}-ubuntu-24.04');

    const readmeGenerate = jobBlock('generate', '.github/workflows/readme-assets.yml');
    expect(readmeGenerate).toContain("cache-playwright: 'true'");
    expect(readmeGenerate).toContain('playwright-cache-scope: chromium-ubuntu-24.04');

    const snapshotsGenerate = jobBlock('generate', '.github/workflows/update-snapshots.yml');
    const chooseProjectsIdx = snapshotsGenerate.indexOf('- name: Choose projects');
    const setupIdx = snapshotsGenerate.indexOf('- name: Setup Environment');
    expect(chooseProjectsIdx).toBeGreaterThan(-1);
    expect(setupIdx).toBeGreaterThan(chooseProjectsIdx);
    expect(snapshotsGenerate).toContain("cache-playwright: 'true'");
    expect(snapshotsGenerate).toContain('playwright-cache-scope: ${{ steps.projects.outputs.cache-scope }}');
    expect(snapshotsGenerate).toContain('-ubuntu-24.04');
  });

  it('requires every workflow step enabling cache-playwright to provide a non-empty playwright-cache-scope', () => {
    const workflowsDir = path.join(root, '.github/workflows');
    const workflowFiles = fs
      .readdirSync(workflowsDir)
      .filter((file) => /\.ya?ml$/.test(file))
      .sort();
    expect(workflowFiles.length).toBeGreaterThan(0);

    const enabledCalls: Array<{ file: string; scope: string | null }> = [];
    for (const file of workflowFiles) {
      const content = read(`.github/workflows/${file}`);
      for (const call of findCachePlaywrightCalls(content)) {
        if (call.cachePlaywright === 'true') {
          enabledCalls.push({ file, scope: call.playwrightCacheScope });
        }
      }
    }

    expect(enabledCalls.length).toBeGreaterThanOrEqual(6);
    for (const { file, scope } of enabledCalls) {
      expect(
        scope,
        `${file} enables cache-playwright: 'true' without a non-empty playwright-cache-scope`
      ).toBeTruthy();
    }
  });
});

describe('dependency audits in static-validation and audit-moderate.yml', () => {
  it('runs Node and Python dependency audits via the shared composite action without SMTP email', () => {
    const staticVal = jobBlock('static-validation');
    const auditsAction = read('.github/actions/dependency-audits/action.yml');
    expect(staticVal).toContain('uses: ./.github/actions/dependency-audits');
    expect(auditsAction).toContain('node scripts/ci/pnpm_audit.js --audit-level=high');
    expect(auditsAction).toContain('node scripts/ci/python_audit.js');
    expect(auditsAction).not.toContain('--ignore-vuln');
    expect(auditsAction).not.toContain('Semgrep 1.188.0');
    expect(staticVal).not.toMatch(/action-send-mail|SMTP_|MAIL_TO|MAIL_FROM/);
    expect(auditsAction).not.toMatch(/action-send-mail|SMTP_|MAIL_TO|MAIL_FROM/);
  });

  it('keeps the daily moderate dependency audit workflow with issue sync and no SMTP email', () => {
    const auditModerate = read('.github/workflows/audit-moderate.yml');
    expect(auditModerate).toMatch(/schedule:\n\s+- cron: '0 4 \* \* \*'/);
    expect(auditModerate).toContain(
      'node scripts/ci/pnpm_audit.js --audit-level=moderate --output "$PNPM_AUDIT_REPORT"'
    );
    expect(auditModerate).toContain('PNPM_AUDIT_REPORT:');
    expect(auditModerate).toContain('node scripts/ci/python_audit.js --output "$PYTHON_AUDIT_REPORT"');
    expect(auditModerate).toContain('PYTHON_AUDIT_REPORT:');
    expect(auditModerate).not.toContain('--ignore-vuln');
    expect(auditModerate).not.toContain('Semgrep 1.188.0');
    expect(auditModerate).toContain('run: node scripts/ci/audit_issue.js');
    expect(auditModerate).not.toMatch(/action-send-mail|SMTP_|MAIL_TO|MAIL_FROM/);
  });
});

describe('generated files stay out of the tracked tree', () => {
  it('points Lighthouse CI at the generated config in dist/', () => {
    expect(read('.github/workflows/main.yml')).toContain('configPath: "./dist/lighthouserc.json"');
    const base = JSON.parse(read('lighthouserc.json'));
    expect(base.ci.collect.url).toBeUndefined();
  });

  it('never hides build-time rewrites with a workspace reset in CI', () => {
    expect(read('.github/workflows/main.yml')).not.toMatch(/git checkout -- \./);
  });

  it('does not measure coverage for a functions/ tree that does not exist', () => {
    expect(fs.existsSync(path.join(root, 'functions'))).toBe(false);
    expect(read('vite.config.ts')).not.toContain("'functions/**/*.ts'");
  });
});

/** Returns the body of one job in main.yml (from `  <name>:` to the next top-level job). */
function jobBlock(name: string, file = '.github/workflows/main.yml'): string {
  const workflow = read(file);
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex(line => line === `  ${name}:`);
  expect(start).toBeGreaterThan(-1);
  const end = lines.findIndex((line, index) => index > start && /^ {2}[a-z][a-z0-9-]*:$/.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

describe('CI builds the app once', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('uploads dist and modem.wasm from the build job and consumes them in e2e without installing Rust', () => {
    const build = jobBlock('build');
    const e2e = jobBlock('e2e');
    expect(build).toMatch(/- run: pnpm run build/);
    expect(build).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40}[\s\S]*name: dist\n\s*path: dist\//);
    expect(build).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40}[\s\S]*name: wasm\n\s*path: src\/wasm\/modem\.wasm/);
    expect(e2e).toMatch(/needs: \[plan, build\]/);
    expect(e2e).toMatch(/uses: actions\/download-artifact@[0-9a-f]{40}[\s\S]*name: dist\n\s*path: dist\//);
    expect(e2e).toMatch(/uses: actions\/download-artifact@[0-9a-f]{40}[\s\S]*name: wasm\n\s*path: src\/wasm\//);
    expect(e2e).not.toContain("ensure-wasm: 'true'");
    expect(e2e).toContain('PLAYWRIGHT_USE_EXISTING_BUILD: "true"');
    expect(e2e).not.toMatch(/pnpm (run )?build/);
  });

  it('runs the development-hydration suite in the e2e job', () => {
    expect(jobBlock('e2e')).toContain('run: pnpm run test:e2e:dev');
  });

  it('takes the visual baselines on the same pinned runner image the e2e job compares them on (#1662)', () => {
    const image = /\n {4}runs-on: (\S+)/.exec(jobBlock('e2e'))?.[1];
    expect(image).toBe('ubuntu-24.04');
    expect(read('.github/workflows/update-snapshots.yml')).toContain(`runs-on: ${image}`);
  });

  it('runs PR Chromium E2E in 2 parallel shards and adds Firefox and WebKit on the full tier (#1662)', () => {
    const e2e = jobBlock('e2e');
    expect(e2e).toContain('"browser":"chromium","shard":1,"total":2');
    expect(e2e).toContain('"browser":"chromium","shard":2,"total":2');
    expect(e2e).toContain('"browser":"firefox","shard":1,"total":1');
    expect(e2e).toContain('"browser":"webkit","shard":1,"total":1');
    expect(e2e).toContain('fail-fast: false');
    expect(e2e).toContain('pnpm run test:e2e --project=chromium --project=chromium-csp --shard="$SHARD/$TOTAL_SHARDS"');
    expect(e2e).toContain('pnpm run test:e2e --project="$BROWSER" --shard="$SHARD/$TOTAL_SHARDS"');
    expect(e2e).toContain('bash scripts/ci/install_playwright.sh "$BROWSER"');
    expect(e2e).toMatch(/if: matrix\.target\.browser == 'chromium' && matrix\.target\.shard == 1\n\s*run: pnpm run test:e2e:dev/);
    expect(e2e).toContain('name: playwright-test-results-${{ matrix.target.browser }}-${{ matrix.target.shard }}-of-${{ matrix.target.total }}');
    const stepLimit = Number(/name: Run Playwright tests\n\s*timeout-minutes: (\d+)/.exec(e2e)?.[1]);
    const jobLimit = Number(/\n {4}timeout-minutes: (\d+)/.exec(e2e)?.[1]);
    expect(stepLimit).toBeGreaterThan(0);
    expect(stepLimit).toBeLessThan(jobLimit - 10);
  });

  it('skips the build in the Playwright web server only when a build is supplied', async () => {
    vi.stubEnv('PLAYWRIGHT_TEST_BASE_URL', '');
    vi.stubEnv('PLAYWRIGHT_USE_EXISTING_BUILD', 'true');
    const prebuilt = (await import('../playwright.config')).default;
    expect(prebuilt.webServer).toMatchObject({ command: 'pnpm run preview' });

    vi.resetModules();
    vi.stubEnv('PLAYWRIGHT_USE_EXISTING_BUILD', '');
    const local = (await import('../playwright.config')).default;
    expect(local.webServer).toMatchObject({ command: 'pnpm run build && pnpm run preview' });
  });
});

describe('post-merge staging check (#1217, ADR 0053)', () => {
  it('waits for the main preview to serve the merged commit after every push to main', () => {
    const job = jobBlock('verify-staging', '.github/workflows/deploy-verify.yml');
    expect(job).toContain('name: Verify Staging Deployment');
    expect(read('.github/workflows/deploy-verify.yml')).toMatch(/push:\n\s+branches: \[main\]/);
    expect(job).toContain("if: github.ref == 'refs/heads/main'");
    expect(job).toContain("ensure-wasm: 'true'");
    expect(job).toContain('PLAYWRIGHT_SKIP_INSTALL_DEPS: "1"');
    expect(job).toContain('BASE_URL: "https://main-qrcraftly.fpderuiter.workers.dev"');
    expect(job).not.toContain('https://qrcraftly.fpderuiter.workers.dev');
    expect(job).toContain('EXPECTED_COMMIT: ${{ github.sha }}');
    expect(job).toContain('run: bash scripts/ci/wait_for_deploy.sh');
    expect(job).not.toContain('continue-on-error');
  });
});

describe('weekly production deploys (ADR 0053)', () => {
  it('moves the production branch to the release commit after tagging it', () => {
    const publishJob = jobBlock('publish', '.github/workflows/release.yml');
    const promoteStart = publishJob.indexOf('- name: Promote the release to production');
    expect(promoteStart).toBeGreaterThan(publishJob.indexOf('- name: Create annotated tag'));
    expect(promoteStart).toBeLessThan(publishJob.indexOf('- name: Draft GitHub Release'));
    const promote = publishJob.slice(promoteStart, publishJob.indexOf('- name: Generate build provenance attestation'));
    expect(promote).toContain('git_auth push origin "$RELEASE_COMMIT:refs/heads/production"');
    expect(promote).toContain('git merge-base --is-ancestor');
    expect(promote).toContain('echo "::add-mask::$auth"');
  });

  it('never force-pushes production', () => {
    const publishJob = jobBlock('publish', '.github/workflows/release.yml');
    expect(publishJob).not.toMatch(/push[^\n]*(--force|\+refs\/heads\/production|\+\$RELEASE_COMMIT)/);
  });

  it('keeps every deploy with Cloudflare Workers Builds, not GitHub Actions', () => {
    for (const file of ['release.yml', 'deploy-verify.yml']) {
      const workflow = read(`.github/workflows/${file}`);
      expect(workflow).not.toContain('wrangler deploy');
      expect(workflow).not.toContain('CLOUDFLARE_API_TOKEN');
    }
  });
});

describe('runner queue hygiene', () => {
  it('cancels superseded or closed PR Title runs while keeping merge_group and workflow_dispatch non-cancellable', () => {
    const title = read('.github/workflows/pr-title.yml');
    expect(title).toMatch(/pull_request:\n\s+branches: \[main\]\n\s+types: \[opened, edited, reopened, synchronize, closed\]/);
    expect(title).toContain('group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}');
    expect(title).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
    expect(jobBlock('conventional-title', '.github/workflows/pr-title.yml')).toContain("if: github.event.action != 'closed'");
  });

  it('namespaces main.yml concurrency by event and PR number while keeping merge_group, schedule, and workflow_dispatch non-cancellable', () => {
    const mainWorkflow = read('.github/workflows/main.yml');
    expect(mainWorkflow).toContain(
      'group: ${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.ref }}'
    );
    expect(mainWorkflow).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' || github.event_name == 'push' }}");
    expect(jobBlock('plan')).toContain("if: github.event.action != 'closed'");
    expect(jobBlock('ci')).toContain("if: ${{ !cancelled() && github.event.action != 'closed' }}");
  });

  it('namespaces CodeQL concurrency by event and PR number and cancels in-flight PR runs on close without starting a runner', () => {
    const codeql = read('.github/workflows/codeql.yml');
    expect(codeql).toMatch(/pull_request:\n\s+branches: \[main\]\n\s+types: \[opened, synchronize, reopened, closed\]/);
    expect(codeql).toContain(
      'group: ${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.ref }}'
    );
    expect(codeql).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
    expect(jobBlock('analyze', '.github/workflows/codeql.yml')).toContain("if: github.event.action != 'closed'");
  });

  it('isolates unrelated labels and fork PRs in update-snapshots.yml concurrency while cancelling closed in-repo PRs', () => {
    const snapshots = read('.github/workflows/update-snapshots.yml');
    expect(snapshots).toMatch(/pull_request:\n\s+types: \[labeled, closed\]/);
    expect(snapshots).toContain("github.event_name == 'workflow_dispatch'");
    expect(snapshots).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(snapshots).toContain("github.event.action == 'closed' || github.event.label.name == 'update-snapshots'");
    expect(snapshots).toContain("format('update-snapshots-{0}', github.head_ref || github.ref)");
    expect(snapshots).toContain("format('update-snapshots-noop-{0}', github.run_id)");
    expect(snapshots).toContain('cancel-in-progress: true');
  });
});

describe('PR Title started by the weekly Release run (ADR 0054)', () => {
  const title = read('.github/workflows/pr-title.yml');

  it('can be dispatched and then reads the title of the PR whose head is this commit', () => {
    expect(title).toContain('workflow_dispatch:');
    expect(title).toContain('pull-requests: read');
    expect(title).toContain('-f base=main -f "head=$OWNER:$BRANCH"');
    expect(title).toContain('select(.head.sha == $sha)');
    expect(title).toContain('HEAD_SHA: ${{ github.sha }}');
  });

  it('fails a dispatched run that finds no PR instead of passing it', () => {
    const dispatchBlock = title.slice(title.indexOf('"$EVENT_NAME" == "workflow_dispatch"'), title.indexOf('pattern='));
    expect(dispatchBlock).toContain('if [[ -z "$title" ]]; then');
    expect(dispatchBlock).toMatch(/::error::No single open pull request[^\n]*\n\s+exit 1/);
  });
});

describe('visual baseline refresh (#1426)', () => {
  const workflowFile = '.github/workflows/update-snapshots.yml';
  const workflow = read(workflowFile);
  const generate = jobBlock('generate', workflowFile);
  const publish = jobBlock('publish', workflowFile);

  it('runs from a label or by hand, and never on main, production, or a fork PR', () => {
    expect(workflow).toContain('never on main or production');
    expect(workflow).toMatch(/pull_request:\n\s+types: \[labeled, closed\]/);
    expect(workflow).toContain('workflow_dispatch:');
    expect(generate).toContain("github.ref != 'refs/heads/main'");
    expect(generate).toContain("github.ref != 'refs/heads/production'");
    expect(generate).toContain("github.event.label.name == 'update-snapshots'");
    expect(generate).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(generate).toContain("github.event.pull_request.head.ref != 'main'");
    expect(generate).toContain("github.event.pull_request.head.ref != 'production'");
  });

  it('generates baselines in a read-only job with zero token references and uploads validated PNGs and deletions', () => {
    expect(generate).toContain('runs-on: ubuntu-24.04');
    expect(generate).toMatch(/permissions:\n\s+contents: read/);
    expect(generate).not.toContain('contents: write');
    expect(generate).not.toContain('pull-requests: write');
    expect(generate).not.toContain('github.token');
    expect(generate).toContain('ref: ${{ github.event.pull_request.head.sha || github.sha }}');
    expect(generate).toContain('persist-credentials: false');
    expect(generate).toContain('uses: ./.github/actions/setup');
    expect(generate).toContain('pnpm run build');
    expect(generate).toContain('pnpm exec playwright test e2e/visual-regression.spec.ts');
    expect(generate).toContain('--update-snapshots --retries=0');
    expect(generate).toContain('--no-renames --name-only --diff-filter=AM');
    expect(generate).toContain('--no-renames --name-only --diff-filter=D');
    expect(generate).toContain('deleted-snapshots.txt');
    expect(generate).toContain('changed: ${{ steps.stage.outputs.changed }}');
    expect(generate).toContain('projects: ${{ steps.projects.outputs.list }}');
    expect(generate).toMatch(/uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9[\s\S]*retention-days: 1/);
  });

  it('publishes baselines in a separate privileged job pinned to the source commit that validates PNGs and deletions and runs no branch code', () => {
    expect(publish).toContain('needs: [generate]');
    expect(publish).toContain("if: always() && needs.generate.result != 'skipped' && needs.generate.result != 'cancelled'");
    expect(publish).toContain('contents: write');
    expect(publish).toContain('pull-requests: write');
    expect(publish).toContain("needs.generate.result == 'success' && needs.generate.outputs.changed == 'true'");
    expect(publish).toContain('uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1');
    expect(publish).toContain('ref: ${{ github.event.pull_request.head.sha || github.sha }}');
    expect(publish).toContain('persist-credentials: false');
    expect(publish).toMatch(/uses: actions\/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333[\s\S]*path: \$\{\{ runner\.temp \}\}\/updated-snapshots/);
    expect(publish).toContain('target_parent="e2e"');
    expect(publish).toContain('mkdir -- "$target_dir"');
    expect(publish).toContain('^[a-zA-Z0-9._-]+\\.png$');
    expect(publish).toContain('89504e470d0a1a0a');
    expect(publish).toContain('if [ -e "$target_dir/$rel" ] && [ ! -f "$target_dir/$rel" ]; then');
    expect(publish).toContain('cp -T -- "$entry" "$target_dir/$rel"');
    expect(publish).toContain('deleted-snapshots.txt');
    expect(publish).toContain('rm -- "$target_dir/$rel"');
    expect(publish).toContain('git -c core.hooksPath=/dev/null add e2e/visual-regression.spec.ts-snapshots');
    expect(publish).not.toMatch(/git[^\n]*add (-A|\.|--all)/);
    expect(publish).not.toMatch(/push[^\n]*(--force(?:\s|$)|\s-f\b|\+HEAD:)/);
    expect(publish).toContain('SOURCE_SHA: ${{ github.event.pull_request.head.sha || github.sha }}');
    expect(publish).toContain('merge-base --is-ancestor "${SOURCE_SHA}^{commit}" HEAD');
    expect(publish).toContain('"--force-with-lease=refs/heads/$BRANCH:$SOURCE_SHA"');
    expect(publish).toContain('"HEAD:refs/heads/$BRANCH"');
    expect(publish).toContain("if: always() && github.event_name == 'pull_request'");
    expect(publish).not.toMatch(/\bpnpm\b/);
    expect(publish).not.toMatch(/\bnode\b/);
    expect(publish).not.toContain('.github/actions/setup');
    expect(publish).not.toContain('scripts/');

    // Only the push and label-removal steps in publish receive github.token, and push never writes it to git config.
    const steps = publish.split(/\n {6}- /);
    const withToken = steps.filter((step) => step.includes('github.token'));
    expect(withToken.map((step) => step.split(/\r?\n/)[0])).toEqual(['name: Push changed baselines', 'name: Remove label']);
    const push = withToken[0];
    expect(push).toContain('-c core.hooksPath=/dev/null');
    expect(push).toContain('-c "http.https://github.com/.extraheader=');
    expect(push).not.toMatch(/git config[^\n]*extraheader/);
    const branchGuardIdx = push.indexOf('""|main|production)');
    const pushCmdIdx = push.indexOf('push "--force-with-lease=refs/heads/$BRANCH:$SOURCE_SHA"');
    expect(branchGuardIdx).toBeGreaterThan(-1);
    expect(pushCmdIdx).toBeGreaterThan(branchGuardIdx);
    expect(push.slice(branchGuardIdx, pushCmdIdx)).toContain('::error::');
    expect(push.slice(branchGuardIdx, pushCmdIdx)).toContain('exit 1');
  });
});

describe('README asset refresh (readme-assets.yml)', () => {
  const workflowFile = '.github/workflows/readme-assets.yml';
  const workflow = read(workflowFile);
  const generate = jobBlock('generate', workflowFile);
  const publish = jobBlock('publish', workflowFile);

  it('runs by hand only, and never on main or production', () => {
    expect(workflow).toContain('never on main or production');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).not.toMatch(/^\s+pull_request:/m);
    expect(generate).toContain("github.event_name == 'workflow_dispatch'");
    expect(generate).toContain("github.ref != 'refs/heads/main'");
    expect(generate).toContain("github.ref != 'refs/heads/production'");
  });

  it('preserves the read-only generate / privileged publish split and validates BRANCH before pushing', () => {
    expect(generate).toContain('runs-on: ubuntu-24.04');
    expect(generate).toMatch(/permissions:\n\s+contents: read/);
    expect(generate).not.toContain('contents: write');
    expect(generate).not.toContain('pull-requests: write');
    expect(generate).not.toContain('github.token');
    expect(generate).toContain('ref: ${{ github.event.pull_request.head.sha || github.sha }}');
    expect(generate).toContain('persist-credentials: false');
    expect(generate).toContain('uses: ./.github/actions/setup');
    expect(generate).toContain('pnpm run build');
    expect(generate).toContain('pnpm run readme:capture');
    expect(generate).toContain('node scripts/readme_audit.js');
    expect(generate).toMatch(/-L\b/);
    expect(generate).toMatch(/! -f\b/);
    expect(generate).toContain('^(screenshots/[a-z]+-(light|dark)\\.webp|social-preview\\.png)$');
    expect(generate).toContain('changed: ${{ steps.stage.outputs.changed }}');
    expect(generate).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40}[\s\S]*retention-days: 1/);

    expect(publish).toContain('needs: [generate]');
    expect(publish).toContain("if: always() && needs.generate.result != 'skipped' && needs.generate.result != 'cancelled'");
    expect(publish).toContain('contents: write');
    expect(publish).toContain('pull-requests: write');
    expect(publish).toContain("needs.generate.result == 'success' && needs.generate.outputs.changed == 'true'");
    expect(publish).toMatch(/uses: actions\/checkout@[0-9a-f]{40}/);
    expect(publish).toContain('ref: ${{ github.event.pull_request.head.sha || github.sha }}');
    expect(publish).toContain('persist-credentials: false');
    expect(publish).toMatch(/uses: actions\/download-artifact@[0-9a-f]{40}[\s\S]*path: \$\{\{ runner\.temp \}\}\/readme-assets/);

    const steps = publish.split(/\n {6}- /);
    const withToken = steps.filter((step) => step.includes('github.token'));
    expect(withToken.map((step) => step.split(/\r?\n/)[0])).toEqual(['name: Push changed assets', 'name: Remove label']);
    const push = withToken[0];
    expect(push).toContain('BRANCH: ${{ github.head_ref || github.ref_name }}');
    const branchGuardIdx = push.indexOf('""|main|production)');
    const pushCmdIdx = push.indexOf('push "--force-with-lease=refs/heads/$BRANCH:$SOURCE_SHA"');
    expect(branchGuardIdx).toBeGreaterThan(-1);
    expect(pushCmdIdx).toBeGreaterThan(branchGuardIdx);
    expect(push.slice(branchGuardIdx, pushCmdIdx)).toContain('::error::');
    expect(push.slice(branchGuardIdx, pushCmdIdx)).toContain('exit 1');
  });

  it('validates WebP/PNG headers, rejects symlinks and unexpected paths, and keeps publish execution clean', () => {
    const validateStep = publish.split(/\n {6}- /).find((step) => step.startsWith('name: Validate and apply assets'));
    expect(validateStep).toBeDefined();

    // WebP (RIFF/WEBP) and PNG (89504e470d0a1a0a) header validation, symlink/non-regular file checks, and allowed paths
    expect(validateStep).toContain('RIFF');
    expect(validateStep).toContain('WEBP');
    expect(validateStep).toContain('89504e470d0a1a0a');
    expect(validateStep).toContain('^screenshots/[a-z]+-(light|dark)\\.webp$');
    expect(validateStep).toContain('social-preview.png');
    expect(validateStep).toMatch(/-L\b/);
    expect(validateStep).toMatch(/! -f\b/);
    expect(validateStep).toMatch(/! -d\b/);
    expect(validateStep).toMatch(/\bcp\s+-T\s+--\s/);

    // Clean publish execution invariants
    expect(publish).toMatch(/git\s+-c\s+core\.hooksPath=\/dev\/null\s+add\b[^\n]*docs\/assets/);
    expect(publish).not.toMatch(/git[^\n]*add (-A|\.|--all)/);
    expect(publish).not.toMatch(/git config[^\n]*extraheader/);
    expect(publish).not.toMatch(/\bpnpm\b/);
    expect(publish).not.toMatch(/\bnode\b/);
    expect(publish).not.toContain('.github/actions/setup');
    expect(publish).not.toContain('scripts/');

    // SOURCE_SHA validation, ancestry check, token masking, and expected-tip lease push
    expect(publish).toContain('SOURCE_SHA: ${{ github.event.pull_request.head.sha || github.sha }}');
    expect(publish).toContain('^[0-9a-f]{40}$');
    expect(publish).toMatch(/merge-base\s+--is-ancestor\b[^\n]*SOURCE_SHA[^\n]*HEAD/);
    expect(publish).toMatch(/::add-mask::/);
    expect(publish).toContain('core.hooksPath=/dev/null');
    expect(publish).toContain('http.https://github.com/.extraheader=');
    expect(publish).toMatch(/--force-with-lease=refs\/heads\/\$BRANCH:\$SOURCE_SHA/);
    expect(publish).toMatch(/HEAD:refs\/heads\/\$BRANCH/);
    expect(publish).not.toMatch(/push[^\n]*(--force(?:\s|$)|\s-f\b|\+HEAD:)/);
  });
});

describe('lint runs its checks in parallel groups (#1616)', () => {
  const workflow = read('.github/workflows/main.yml');
  // The serial `&&` chain `pnpm run lint` ran before #1616, step for step, less the design token
  // audit, which became the qrcraftly/design-tokens ESLint rule (#1617).
  const SERIAL_CHAIN = [
    'node scripts/dependency_compliance.js',
    'node scripts/rust_no_deps_check.js',
    'node scripts/git_lineage_auditor.js',
    'node scripts/storage_privacy_ast_auditor.js',
    'node scripts/path_invariance_auditor.js',
    'node scripts/static-path-tracker.js',
    'pnpm run docs:lint',
    'tsc --noEmit',
    'pnpm run lint:boundaries',
    'eslint . --max-warnings 0',
    'knip',
    'knip --production',
    'node scripts/contrast_check.js',
    'prettier --check .',
    'node scripts/check-duplication.js',
  ];

  it('is the only lint entry point', () => {
    expect(pkg.scripts.lint).toBe('node scripts/lint.js');
    expect(pkg.scripts['lint:all']).toBe('node scripts/lint.js --all');
    expect(pkg.scripts['check:rust']).toBe('node scripts/hooks/rust.js --check');
    expect(pkg.scripts['check:semgrep']).toBe('node scripts/hooks/semgrep.js --check');
    expect(pkg.scripts['check:shellcheck']).toBe('node scripts/hooks/shellcheck.js --all');
    expect(pkg.scripts['audit:paths']).toBeUndefined();
    expect(pkg.scripts['format:check']).toBeUndefined();
  });

  it('keeps default lint Node-only and appends external parity checks when --all is passed', () => {
    expect(getLintGroups([])).toEqual(LINT_GROUPS);
    expect(getLintGroups(['--all'])).toEqual([...LINT_GROUPS, ...LINT_ALL_EXTRA_GROUPS]);
    expect(LINT_ALL_EXTRA_GROUPS.flat().map((command) => command.join(' '))).toEqual([
      'pnpm run check:shellcheck',
      'pnpm run check:semgrep',
      'pnpm run check:rust',
    ]);
  });

  it('runs exactly the commands of the old chain, each once', () => {
    const commands = LINT_GROUPS.flat().map((command) => command.join(' '));
    expect([...commands].sort()).toEqual([...SERIAL_CHAIN].sort());
  });

  it('runs every command after a failure and names each failed one', async () => {
    const groups = [[['a']], [['b'], ['c', '--x']], [['d']]];
    const ran: string[] = [];
    const results = await runLintGroups(groups, async (file, args) => {
      ran.push(file);
      return { status: file === 'b' || file === 'd' ? 1 : 0, output: `${file} said hi\n` };
    });
    expect([...ran].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(results.map((r) => r.command)).toEqual(['a', 'b', 'c --x', 'd']);
    const lines: string[] = [];
    expect(report(results, (line) => lines.push(line))).toEqual(['b', 'd']);
    expect(lines.join('\n')).toContain('$ c --x\nc said hi');
    expect(lines.at(-1)).toBe('\n❌ 2 lint step(s) failed: b; d');
  });

  it('calls test:semgrep from the shared static-security-checks action instead of repeating its command', () => {
    const staticChecksAction = read('.github/actions/static-security-checks/action.yml');
    expect(workflow).not.toContain('semgrep --test');
    expect(staticChecksAction).not.toContain('semgrep --test');
    expect(staticChecksAction).toContain('pnpm run test:semgrep');
  });
});

describe('Branch cleanup workflow (cleanup.yml)', () => {
  const cleanupWorkflow = read('.github/workflows/cleanup.yml');

  it('runs on schedule and workflow_dispatch', () => {
    expect(cleanupWorkflow).toMatch(/schedule:\n\s+- cron: '0 2 \* \* 0'/);
    expect(cleanupWorkflow).toContain('workflow_dispatch:');
  });

  it('resolves default branch from payload, REST API fallback, or main fallback', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const scriptMatch = cleanupWorkflow.match(/script:\s*\|\n([\s\S]*?)(?=\n\s*\/\/\s*Get all unprotected branches)/);
    expect(scriptMatch).not.toBeNull();
    const scriptCode = scriptMatch![1];

    const runResolution = async (context: any, github: any) => {
      const fn = new Function(
        'context',
        'github',
        `
        return (async () => {
          ${scriptCode}
          return defaultBranch;
        })();
      `
      );
      return await fn(context, github);
    };

    // 1. Scheduled run with empty payload (context.payload = {}) -> queries REST API
    const getRepoMock1 = vi.fn().mockResolvedValue({ data: { default_branch: 'develop' } });
    const result1 = await runResolution(
      { repo: { owner: 'fderuiter', repo: 'QRCraftly-web' }, payload: {} },
      { rest: { repos: { get: getRepoMock1 } } }
    );
    expect(result1).toBe('develop');
    expect(getRepoMock1).toHaveBeenCalledWith({ owner: 'fderuiter', repo: 'QRCraftly-web' });

    // 2. Event with context.payload.repository present -> avoids REST API call
    const getRepoMock2 = vi.fn();
    const result2 = await runResolution(
      { repo: { owner: 'fderuiter', repo: 'QRCraftly-web' }, payload: { repository: { default_branch: 'custom-main' } } },
      { rest: { repos: { get: getRepoMock2 } } }
    );
    expect(result2).toBe('custom-main');
    expect(getRepoMock2).not.toHaveBeenCalled();

    // 3. REST API failure during scheduled run -> falls back to 'main'
    const getRepoMock3 = vi.fn().mockRejectedValue(new Error('API rate limit exceeded'));
    const result3 = await runResolution(
      { repo: { owner: 'fderuiter', repo: 'QRCraftly-web' }, payload: {} },
      { rest: { repos: { get: getRepoMock3 } } }
    );
    expect(result3).toBe('main');

    // 4. REST API returns empty/undefined default_branch -> falls back to 'main'
    const getRepoMock4 = vi.fn().mockResolvedValue({ data: {} });
    const result4 = await runResolution(
      { repo: { owner: 'fderuiter', repo: 'QRCraftly-web' }, payload: {} },
      { rest: { repos: { get: getRepoMock4 } } }
    );
    expect(result4).toBe('main');
  });

  it('ensures downstream trunk protection and compareCommits reference valid default branch', () => {
    expect(cleanupWorkflow).toContain("const longLived = new Set(['main', 'production', defaultBranch]);");
    expect(cleanupWorkflow).toContain('base: defaultBranch,');
  });
});

const FAIL_OPEN_ALLOW_MARKER = 'fail-open-audit: allow';

function collectGuardrailScripts(): string[] {
  const scripts = new Set<string>([
    'scripts/utils/auditRunner.js',
    'scripts/hooks/gate.js',
    'scripts/hooks/staged.js',
    'scripts/hooks/install.js',
    'scripts/ci/changed_files.js',
    'scripts/ci/ci_plan.js',
    'scripts/ci/ci_gate.js',
  ]);

  const addNodeScriptsFromBody = (scriptBody: string) => {
    for (const segment of scriptBody.split(/\s*(?:&&|\|\||;)\s*/)) {
      const tokens = segment.trim().split(/\s+/).filter(Boolean);
      if (tokens[0] !== 'node') continue;
      for (let i = 1; i < tokens.length; i += 1) {
        const token = tokens[i];
        if (token === '--import' || token === '--loader' || token === '-r' || token === '--require') {
          i += 1;
          continue;
        }
        if (token.startsWith('-')) continue;
        if (token.startsWith('scripts/')) {
          scripts.add(token.replace(/\\/g, '/'));
        }
        break;
      }
    }
  };

  for (const command of LINT_GROUPS.flat()) {
    if (command[0] === 'node' && command[1]?.startsWith('scripts/')) {
      scripts.add(command[1].replace(/\\/g, '/'));
    } else if (command[0] === 'pnpm' && command[1] === 'run' && command[2]) {
      addNodeScriptsFromBody(pkg.scripts[command[2]] ?? '');
    }
  }

  for (const lifecycleScript of ['prebuild', 'postbuild'] as const) {
    addNodeScriptsFromBody(pkg.scripts[lifecycleScript] ?? '');
  }

  for (const rule of stagedRules) {
    for (const command of rule.commands) {
      if (command.run[0] === 'node' && command.run[1]?.startsWith('scripts/')) {
        scripts.add(command.run[1].replace(/\\/g, '/'));
      }
    }
  }

  return [...scripts].sort();
}

function hasFailOpenAllowComment(catchClause: ts.CatchClause, sourceFile: ts.SourceFile, content: string): boolean {
  const catchLeading = ts.getLeadingCommentRanges(content, catchClause.getFullStart()) ?? [];
  const blockBodyStart = catchClause.block.getStart(sourceFile) + 1;
  const blockLeading = ts.getLeadingCommentRanges(content, blockBodyStart) ?? [];
  return [...catchLeading, ...blockLeading].some((range) => content.slice(range.pos, range.end).includes(FAIL_OPEN_ALLOW_MARKER));
}

function isZeroLiteral(node: ts.Expression): boolean {
  return ts.isNumericLiteral(node) && Number(node.text) === 0;
}

function isNonZeroExit(node: ts.Node): boolean {
  if (ts.isCallExpression(node) && node.arguments.length > 0) {
    const expr = node.expression;
    const isExitCall =
      (ts.isIdentifier(expr) && expr.text === 'exit') ||
      (ts.isPropertyAccessExpression(expr) &&
        expr.name.text === 'exit' &&
        ts.isIdentifier(expr.expression) &&
        expr.expression.text === 'process');
    if (isExitCall && !isZeroLiteral(node.arguments[0])) {
      return true;
    }
  }

  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(node.left) &&
    node.left.name.text === 'exitCode' &&
    ts.isIdentifier(node.left.expression) &&
    node.left.expression.text === 'process' &&
    !isZeroLiteral(node.right)
  ) {
    return true;
  }

  return false;
}

function recordsFailureState(node: ts.Node): boolean {
  if (ts.isCallExpression(node)) {
    const expr = node.expression;
    if (ts.isIdentifier(expr) && /^(report|record|add|push|set)(Error|Errors|Failure|Violation|Violations)$/i.test(expr.text)) {
      return true;
    }
    if (
      ts.isPropertyAccessExpression(expr) &&
      (expr.name.text === 'push' || expr.name.text === 'add') &&
      ts.isIdentifier(expr.expression) &&
      /(error|errors|violation|violations|finding|findings|failure|failures|issue|issues)/i.test(expr.expression.text)
    ) {
      return true;
    }
  }

  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
      node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken ||
      node.operatorToken.kind === ts.SyntaxKind.BarEqualsToken) &&
    ts.isIdentifier(node.left) &&
    /(hasError|hasErrors|failed|failure|error|errors|violation|violations|exitCode)/i.test(node.left.text) &&
    node.right.kind !== ts.SyntaxKind.FalseKeyword &&
    !isZeroLiteral(node.right)
  ) {
    return true;
  }

  return false;
}

function isFailClosedCatch(catchClause: ts.CatchClause): boolean {
  if (catchClause.block.statements.length === 0) {
    return false;
  }

  let failClosed = false;
  const visit = (node: ts.Node) => {
    if (failClosed) return;
    if (ts.isThrowStatement(node) || isNonZeroExit(node) || recordsFailureState(node)) {
      failClosed = true;
      return;
    }
    if (ts.isFunctionLike(node) || ts.isCatchClause(node)) {
      return;
    }
    ts.forEachChild(node, visit);
  };

  for (const stmt of catchClause.block.statements) {
    visit(stmt);
    if (failClosed) return true;
  }
  return false;
}

function findFailOpenCatches(content: string, relativePath: string): Array<{ file: string; line: number; reason: string }> {
  const normalizedPath = relativePath.replace(/\\/g, '/');
  const scriptKind = normalizedPath.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(normalizedPath, content, ts.ScriptTarget.Latest, true, scriptKind);
  const violations: Array<{ file: string; line: number; reason: string }> = [];

  const visit = (node: ts.Node) => {
    if (ts.isCatchClause(node)) {
      if (!isFailClosedCatch(node) && !hasFailOpenAllowComment(node, sourceFile, content)) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        const reason =
          node.block.statements.length === 0
            ? `Empty catch block at ${normalizedPath}:${line}; rethrow, record the error, exit non-zero, or annotate a verified fail-safe fallback with '// ${FAIL_OPEN_ALLOW_MARKER} -- <reason>'.`
            : `Catch block at ${normalizedPath}:${line} neither rethrows, records an error into failure state, nor exits non-zero; fail closed or annotate with '// ${FAIL_OPEN_ALLOW_MARKER} -- <reason>'.`;
        violations.push({ file: normalizedPath, line, reason });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

describe('Shared fail-closed audit runner (scripts/utils/auditRunner.js)', () => {
  it('collects findings and scan errors separately, prints diagnostics to stderr, and fails closed', () => {
    const stderrLines: string[] = [];
    const result = runFileAudit({
      auditorName: 'Test Auditor',
      files: ['src/clean.ts', 'src/violating.ts', 'src/unreadable.ts'],
      rootDir: root,
      writeError: (line) => stderrLines.push(line),
      scanFile: (file) => {
        if (file.endsWith('violating.ts')) {
          return [{ file, message: 'policy violation' }];
        }
        if (file.endsWith('unreadable.ts')) {
          const err = Object.assign(new Error('permission denied'), { code: 'EACCES' });
          throw err;
        }
        return [];
      },
    });

    expect(result.findings).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({
      file: 'src/unreadable.ts',
      code: 'EACCES',
      message: 'permission denied',
    });
    expect(result.exitCode).toBe(1);
    expect(stderrLines.join('\n')).toContain('Test Auditor ERROR');
    expect(stderrLines.join('\n')).toContain('src/unreadable.ts');
    expect(stderrLines.join('\n')).toContain('EACCES');
  });

  it('exits 1 when only scan errors occur and no policy findings are recorded', () => {
    const stderrLines: string[] = [];
    const result = runFileAudit({
      auditorName: 'Parser Auditor',
      files: ['src/broken.ts'],
      rootDir: root,
      writeError: (line) => stderrLines.push(line),
      scanFile: () => {
        throw new Error('Unexpected AST parser failure');
      },
    });

    expect(result.findings).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.exitCode).toBe(1);
    expect(stderrLines.join('\n')).toContain('Unexpected AST parser failure');
  });

  it('exits 0 when all files scan cleanly without findings or errors', () => {
    const stderrLines: string[] = [];
    const result = runFileAudit({
      auditorName: 'Clean Auditor',
      files: ['src/a.ts', 'src/b.ts'],
      rootDir: root,
      writeError: (line) => stderrLines.push(line),
      scanFile: () => [],
    });

    expect(result.findings).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(stderrLines).toEqual([]);
  });

  it('normalizes relative paths to POSIX forward slashes', () => {
    const normalized = formatAuditPath(path.join(root, 'scripts', 'secret-scanner.js'), root);
    expect(normalized).toBe('scripts/secret-scanner.js');
  });
});

describe('Fail-open catch invariant across CI and pre-commit guardrail scripts', () => {
  it('verifies all guardrail scripts from lint.js, staged.config.js, prebuild, and postbuild have no unannotated fail-open catch blocks', () => {
    const guardrailScripts = collectGuardrailScripts();
    expect(guardrailScripts).toContain('scripts/dependency_compliance.js');
    expect(guardrailScripts).toContain('scripts/storage_privacy_ast_auditor.js');
    expect(guardrailScripts).toContain('scripts/path_invariance_auditor.js');
    expect(guardrailScripts).toContain('scripts/secret-scanner.js');
    expect(guardrailScripts).toContain('scripts/static-path-tracker.js');
    expect(guardrailScripts).toContain('scripts/bundle_ast_audit.js');
    expect(guardrailScripts).toContain('scripts/emitted_asset_audit.js');
    expect(guardrailScripts).toContain('scripts/csp_hash_injector.js');
    expect(guardrailScripts).toContain('scripts/write_build_info.js');
    expect(guardrailScripts).toContain('scripts/generate_sitemap.ts');
    expect(guardrailScripts).toContain('scripts/generate_social_images.ts');
    expect(guardrailScripts).toContain('scripts/hooks/shellcheck.js');
    expect(guardrailScripts).toContain('scripts/hooks/rust.js');
    expect(guardrailScripts).toContain('scripts/hooks/semgrep.js');

    const allViolations = guardrailScripts.flatMap((relPath) => findFailOpenCatches(read(relPath), relPath));
    expect(allViolations, allViolations.map((v) => v.reason).join('\n')).toEqual([]);
  });

  it('rejects unannotated empty, log-only, silent-return, and exit-0 catch blocks in fixture code', () => {
    const emptyCatch = `try { scan(); } catch {}`;
    expect(findFailOpenCatches(emptyCatch, 'scripts/fixture.js')).toHaveLength(1);

    const logOnlyCatch = `try { scan(); } catch (err) { console.error(err); }`;
    expect(findFailOpenCatches(logOnlyCatch, 'scripts/fixture.js')).toHaveLength(1);

    const silentReturnCatch = `function run() { try { return scan(); } catch { return []; } }`;
    expect(findFailOpenCatches(silentReturnCatch, 'scripts/fixture.js')).toHaveLength(1);

    const exitZeroCatch = `try { scan(); } catch { process.exit(0); }`;
    expect(findFailOpenCatches(exitZeroCatch, 'scripts/fixture.js')).toHaveLength(1);

    const fileScopedAttempt = [
      `// ${FAIL_OPEN_ALLOW_MARKER} -- attempting file-wide suppression`,
      'const x = 1;',
      'try { scan(); } catch {}',
    ].join('\n');
    expect(findFailOpenCatches(fileScopedAttempt, 'scripts/fixture.js')).toHaveLength(1);
  });

  it('accepts fail-closed catches and narrowly annotated fail-safe fallbacks in fixture code', () => {
    const rethrowCatch = `try { scan(); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }`;
    expect(findFailOpenCatches(rethrowCatch, 'scripts/fixture.js')).toEqual([]);

    const recordErrorCatch = `const errors = []; try { scan(); } catch (err) { errors.push(err); }`;
    expect(findFailOpenCatches(recordErrorCatch, 'scripts/fixture.js')).toEqual([]);

    const nonZeroExitCatch = `try { scan(); } catch (err) { console.error(err); process.exit(1); }`;
    expect(findFailOpenCatches(nonZeroExitCatch, 'scripts/fixture.js')).toEqual([]);

    const annotatedFallback = [
      'try {',
      '  useGitLsFiles();',
      '} catch {',
      `  // ${FAIL_OPEN_ALLOW_MARKER} -- falls back to full recursive walkFiles scan`,
      '  useWalkFiles();',
      '}',
    ].join('\n');
    expect(findFailOpenCatches(annotatedFallback, 'scripts/fixture.js')).toEqual([]);
  });
});

function withPlatform<T>(platform: NodeJS.Platform, fn: () => T): T {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try {
    return fn();
  } finally {
    if (original) Object.defineProperty(process, 'platform', original);
  }
}

async function withPlatformAsync<T>(platform: NodeJS.Platform, fn: () => Promise<T>): Promise<T> {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try {
    return await fn();
  } finally {
    if (original) Object.defineProperty(process, 'platform', original);
  }
}

type FakeChildProcess = EventEmitter & {
  stdout: EventEmitter;
  stderr: EventEmitter;
};

function createFakeChild(): FakeChildProcess {
  return Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
  });
}

describe('Windows shell handling and local lint binary resolution', () => {
  afterEach(() => {
    vi.doUnmock('child_process');
    vi.doUnmock('../scripts/utils/execHelper.js');
    vi.resetModules();
  });

  it('maps Windows .cmd executables including eslint, knip, and prettier on win32 only', () => {
    withPlatform('win32', () => {
      for (const cmd of ['npx', 'npm', 'pnpm', 'yarn', 'tsc', 'wrangler', 'eslint', 'knip', 'prettier']) {
        expect(resolveCommand(cmd)).toBe(`${cmd}.cmd`);
      }
      expect(resolveCommand('node')).toBe('node');
      expect(resolveCommand('git')).toBe('git');
    });

    withPlatform('linux', () => {
      for (const cmd of ['pnpm', 'tsc', 'eslint', 'knip', 'prettier']) {
        expect(resolveCommand(cmd)).toBe(cmd);
      }
    });
  });

  it('limits runBinary default shell: true on Windows to .cmd shims and respects explicit caller overrides', async () => {
    const spawnMock = vi.fn(() => {
      const child = createFakeChild();
      queueMicrotask(() => {
        child.stdout.emit('data', 'ok\r\n');
        child.emit('close', 0);
      });
      return child;
    });

    vi.resetModules();
    vi.doMock('child_process', () => ({
      execFileSync: vi.fn(),
      execSync: vi.fn(),
      spawn: spawnMock,
      spawnSync: vi.fn(),
    }));
    const { runBinary } = await import('../scripts/utils/execHelper.js');

    await withPlatformAsync('win32', async () => {
      const defaultResult = await runBinary('pnpm', ['run', 'docs:lint']);
      expect(defaultResult).toEqual({ status: 0, output: 'ok\n' });
      expect(spawnMock).toHaveBeenLastCalledWith(
        'pnpm.cmd',
        ['run', 'docs:lint'],
        expect.objectContaining({ shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
      );

      const argWithSpace = path.join('dir with space', 'script&name.js');
      await runBinary(process.execPath, [argWithSpace]);
      expect(spawnMock).toHaveBeenLastCalledWith(
        process.execPath,
        [argWithSpace],
        expect.objectContaining({ shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
      );

      await runBinary('pnpm', ['run', 'docs:lint'], { shell: false });
      expect(spawnMock).toHaveBeenLastCalledWith(
        'pnpm.cmd',
        ['run', 'docs:lint'],
        expect.objectContaining({ shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
      );
    });

    await withPlatformAsync('linux', async () => {
      await runBinary('pnpm', ['run', 'docs:lint']);
      expect(spawnMock).toHaveBeenLastCalledWith(
        'pnpm',
        ['run', 'docs:lint'],
        expect.objectContaining({ shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
      );
    });
  });

  it('resolves runBinary once with a non-zero status when spawn emits error without close', async () => {
    const spawnMock = vi.fn(() => {
      const child = createFakeChild();
      queueMicrotask(() => {
        child.emit('error', new Error('spawn ENOENT'));
      });
      return child;
    });

    vi.resetModules();
    vi.doMock('child_process', () => ({
      execFileSync: vi.fn(),
      execSync: vi.fn(),
      spawn: spawnMock,
      spawnSync: vi.fn(),
    }));
    const { runBinary } = await import('../scripts/utils/execHelper.js');

    const result = await runBinary('nonexistent-binary', []);
    expect(result.status).toBe(1);
    expect(result.output).toContain('spawn ENOENT');
  });

  it('resolves local binaries for node, tsc, eslint, knip, and prettier and errors clearly when node_modules is missing', () => {
    expect(resolveExecutable('node', root)).toEqual([process.execPath]);

    const expectedPackages: Array<[string, string]> = [
      ['tsc', 'typescript'],
      ['eslint', 'eslint'],
      ['knip', 'knip'],
      ['prettier', 'prettier'],
    ];
    for (const [binName, packageName] of expectedPackages) {
      const [executable, scriptPath] = resolveExecutable(binName, root);
      expect(executable).toBe(process.execPath);
      expect(scriptPath).toContain(path.join('node_modules', packageName));
      expect(fs.existsSync(scriptPath)).toBe(true);
    }

    const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-no-node-modules-'));
    try {
      expect(() => resolveExecutable('eslint', emptyRoot)).toThrow("Cannot find the 'eslint' package in node_modules. Run 'pnpm install'.");
      expect(() => resolveExecutable('tsc', emptyRoot)).toThrow("Cannot find the 'typescript' package in node_modules. Run 'pnpm install'.");
    } finally {
      fs.rmSync(emptyRoot, { recursive: true, force: true });
    }
  });

  it('resolves local lint binaries with shell: false in runLintGroups while passing external commands directly', async () => {
    const runBinaryMock = vi.fn(async () => ({ status: 0, output: '' }));

    vi.resetModules();
    vi.doMock('../scripts/utils/execHelper.js', () => ({
      resolveExecutable,
      runBinary: runBinaryMock,
    }));
    const { runLintGroups: mockedRunLintGroups } = await import('../scripts/lint.js');

    await mockedRunLintGroups([
      [
        ['node', 'scripts/dependency_compliance.js'],
        ['eslint', '.', '--max-warnings', '0'],
        ['tsc', '--noEmit'],
        ['knip'],
        ['prettier', '--check', '.'],
        ['pnpm', 'run', 'docs:lint'],
      ],
    ]);

    expect(runBinaryMock).toHaveBeenNthCalledWith(1, process.execPath, ['scripts/dependency_compliance.js'], { shell: false });
    expect(runBinaryMock).toHaveBeenNthCalledWith(
      2,
      process.execPath,
      [resolveExecutable('eslint', root)[1], '.', '--max-warnings', '0'],
      { shell: false }
    );
    expect(runBinaryMock).toHaveBeenNthCalledWith(3, process.execPath, [resolveExecutable('tsc', root)[1], '--noEmit'], { shell: false });
    expect(runBinaryMock).toHaveBeenNthCalledWith(4, process.execPath, [resolveExecutable('knip', root)[1]], { shell: false });
    expect(runBinaryMock).toHaveBeenNthCalledWith(5, process.execPath, [resolveExecutable('prettier', root)[1], '--check', '.'], {
      shell: false,
    });
    expect(runBinaryMock).toHaveBeenNthCalledWith(6, 'pnpm', ['run', 'docs:lint']);
  });

  it('passes path-invariance checks on execHelper.js, lint.js, and hook scripts', () => {
    for (const segments of [
      ['scripts', 'utils', 'execHelper.js'],
      ['scripts', 'lint.js'],
      ['scripts', 'hooks', 'staged.js'],
      ['scripts', 'hooks', 'gate.js'],
      ['scripts', 'hooks', 'shellcheck.js'],
      ['scripts', 'hooks', 'rust.js'],
      ['scripts', 'hooks', 'semgrep.js'],
    ]) {
      expect(scanFileForPathInvariants(path.join(root, ...segments))).toEqual([]);
    }
  });
});

describe('main branch rulesets (ADR 0056, ADR 0058)', () => {
  type Ruleset = {
    bypass_actors: unknown[];
    rules: Array<{
      type: string;
      parameters?: {
        required_status_checks?: Array<{ context: string; integration_id?: number }>;
        code_scanning_tools?: Array<{
          tool: string;
          security_alerts_threshold: string;
          alerts_threshold: string;
        }>;
      };
    }>;
  };

  it('requires only CI and PR Title (GitHub Actions) with zero bypass actors and excludes Workers Builds', () => {
    for (const file of ['.github/rulesets/main.json', '.github/rulesets/main-merge-queue.json']) {
      const ruleset: Ruleset = JSON.parse(read(file));
      expect(ruleset.bypass_actors).toEqual([]);

      const statusChecksRule = ruleset.rules.find((rule) => rule.type === 'required_status_checks');
      expect(statusChecksRule).toBeDefined();

      const checks = statusChecksRule?.parameters?.required_status_checks ?? [];
      expect(checks).toEqual([
        { context: 'CI', integration_id: 15368 },
        { context: 'PR Title', integration_id: 15368 },
      ]);
      expect(checks.map((check) => check.context)).not.toContain('Workers Builds: qrcraftly');
    }
  });

  it('enforces blocking CodeQL code_scanning thresholds in both main and merge-queue rulesets', () => {
    for (const file of ['.github/rulesets/main.json', '.github/rulesets/main-merge-queue.json']) {
      const ruleset: Ruleset = JSON.parse(read(file));
      const codeScanningRule = ruleset.rules.find((rule) => rule.type === 'code_scanning');
      expect(codeScanningRule).toBeDefined();
      expect(codeScanningRule?.parameters?.code_scanning_tools).toEqual([
        {
          tool: 'CodeQL',
          security_alerts_threshold: 'high_or_higher',
          alerts_threshold: 'errors',
        },
      ]);
    }
  });
});

