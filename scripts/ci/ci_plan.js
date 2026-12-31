/**
 * Decides how much of main.yml a run does (ADR 0055). Even on a public
 * repository with unmetered runners, keeping the expensive jobs (E2E on four
 * browsers, Lighthouse on every page) for release, labelled and weekly runs
 * keeps PR feedback fast.
 *
 * - pull_request, ready for review: Chromium E2E (with the CSP project) and
 *   Lighthouse on a sample of pages.
 * - pull_request, draft: static checks, the audit and the builds only, no unit
 *   tests, E2E or Lighthouse. Drafts cannot merge, the two-tier local git
 *   hooks already ran fast staged checks + related tests on commit
 *   (`.githooks/pre-commit`) and whole-repo checks + the full unit suite on
 *   push (`.githooks/pre-push`), and marking the PR ready runs the next tier
 *   on the same commit.
 * - pull_request that only changes Markdown the build does not read: static
 *   validation only — skips unit tests, WASM checks, build, E2E and Lighthouse
 *   (docs/public/ and docs/SECURITY.md are compiled into the /security page, so
 *   they count as code).
 * - pull_request from a release/ branch, or labelled `full-e2e`: the full tier.
 * - merge_group (the merge queue, ADR 0051): the ready-PR tier, plus
 *   `wasm-reproducible` and `slow-tests` whenever the combined group diff
 *   between `MERGE_GROUP_BASE_SHA` and `HEAD` touches {@link WASM_PATHS} or
 *   {@link SLOW_TEST_PATHS} (or when the diff cannot be computed or is empty,
 *   failing safe by enabling both).
 * - push (on main): static validation only — skips dependency review, unit
 *   tests, WASM checks, build, E2E and Lighthouse so the README CI badge
 *   refreshes within minutes of each merge.
 * - schedule (weekly on main): the full tier, or nothing at all when main has
 *   not moved since the last successful scheduled run.
 * - wasm-reproducible: the full tier, any non-docs pull request or merge group
 *   whose diff touches Rust/WASM/build-script paths ({@link WASM_PATHS}) or
 *   cannot be computed.
 * - slow tests (`pnpm run test:slow`, #1608): the full tier, and any ready pull
 *   request or merge group whose diff touches the optical transfer code they
 *   cover ({@link SLOW_TEST_PATHS}) or cannot be computed.
 * - workflow_dispatch: the PR tier, or the full tier when `full` is true.
 *
 * Inputs come from the step's `env:` block: EVENT_NAME, IS_DRAFT, HEAD_REF,
 * LABELS (JSON array of label names), FULL_INPUT, BASE_REF, HEAD_SHA,
 * MERGE_GROUP_BASE_SHA and LAST_NIGHTLY_SHA. Outputs go to $GITHUB_OUTPUT:
 * run_checks, dependency_review, code_changed, unit_tests, wasm_reproducible,
 * slow_tests, e2e (none, pr or full) and lighthouse (none, sample or full).
 */

import fs from 'node:fs';
import { computeChangedFiles } from './changed_files.js';

export const FULL_E2E_LABEL = 'full-e2e';

/**
 * Whether a change to this file can leave the built app and its tests untouched.
 * @param {string} file POSIX path relative to the repository root.
 * @returns {boolean}
 */
export function isDocsOnlyFile(file) {
  return file.endsWith('.md') && !file.startsWith('docs/public/') && file !== 'docs/SECURITY.md';
}

/**
 * Paths whose changes require running the Rust/WebAssembly reproducibility job
 * (`wasm-reproducible`) on pull requests and merge groups.
 */
export const WASM_PATHS = [
  'crates/',
  'src/wasm/',
  'scripts/build_wasm.js',
  'scripts/utils/execHelper.js',
  'scripts/utils/rustWorkspace.js',
  'scripts/rust_no_deps_check.js',
  'package.json',
  '.github/actions/setup/action.yml',
  '.github/actions/rust-checks/action.yml',
  '.github/workflows/main.yml',
];

/**
 * Whether a change to this file affects Rust/WebAssembly builds or verification.
 * @param {string} file POSIX path relative to the repository root.
 * @returns {boolean}
 */
export function isWasmTrigger(file) {
  return WASM_PATHS.some((prefix) => file === prefix || (prefix.endsWith('/') && file.startsWith(prefix)));
}

/**
 * Paths whose changes the slow tests and benchmarks (`*.slow.test.ts`, `*.bench.ts`, run by
 * `pnpm run test:slow`) cover, so a pull request that touches one runs them before it merges
 * instead of waiting for the scheduled run.
 */
export const SLOW_TEST_PATHS = [
  'src/packages/core/',
  'src/packages/optical-modem/',
  'src/packages/optical-scanner/',
  'src/packages/optical-transfer/',
  'src/packages/qr-decode/',
  'src/packages/qr-matrix/',
  'src/packages/scannability/',
  'src/packages/wasm-runtime/',
  'src/wasm/fountain-bcur.wasm',
  'src/wasm/modem.wasm.sha256',
  'src/wasm/optical-sim.wasm',
  'src/wasm/prism-fec.wasm',
  'src/wasm/qr-decode.wasm',
  'src/wasm/qr-encode.wasm',
  'crates/core/',
  'crates/fountain-bcur/',
  'crates/modem/',
  'crates/optical-sim/',
  'crates/prism-fec/',
  'crates/qr-decode/',
  'crates/qr-encode/',
  'scripts/utils/rustWorkspace.js',
  'tests/fixtures/modem-golden.json.gz',
  'tests/fixtures/qrEncoder.ts',
  'tests/fixtures/qrReader.ts',
  'tests/foundry/differential.ts',
  'tests/foundry/modemBattery.ts',
  'tests/foundry/modemCorpus.ts',
  'tests/utils/colourBench.ts',
  'tests/utils/scannerCorpus.ts',
  'tests/utils/tileBench.ts',
  'vitest.slow.config.ts',
];

/**
 * Whether a change to this file can change what a slow test or benchmark sees.
 * @param {string} file POSIX path relative to the repository root.
 * @returns {boolean}
 */
export function isSlowTestTrigger(file) {
  return (
    file.endsWith('.slow.test.ts') ||
    file.endsWith('.bench.ts') ||
    SLOW_TEST_PATHS.some((prefix) => file === prefix || (prefix.endsWith('/') && file.startsWith(prefix)))
  );
}

/**
 * Parses the LABELS input, tolerating an empty or malformed value.
 * @param {string | undefined} raw
 * @returns {string[]}
 */
function parseLabels(raw) {
  try {
    const labels = JSON.parse(raw || '[]');
    return Array.isArray(labels) ? labels.filter(label => typeof label === 'string') : [];
  } catch {
    // fail-open-audit: allow -- malformed LABELS JSON falls back to empty label list rather than crashing CI planning
    return [];
  }
}

/** @type {CiPlan} */
const NOTHING = { runChecks: false, dependencyReview: false, codeChanged: false, unitTests: false, wasmReproducible: false, slowTests: false, e2e: 'none', lighthouse: 'none' };

/**
 * @typedef {{ runChecks: boolean, dependencyReview: boolean, codeChanged: boolean, unitTests: boolean, wasmReproducible: boolean, slowTests: boolean, e2e: 'none' | 'pr' | 'full', lighthouse: 'none' | 'sample' | 'full' }} CiPlan
 */

/** @type {CiPlan} */
const FULL = { runChecks: true, dependencyReview: false, codeChanged: true, unitTests: true, wasmReproducible: true, slowTests: true, e2e: 'full', lighthouse: 'full' };
/** @type {CiPlan} */
const PR = { runChecks: true, dependencyReview: false, codeChanged: true, unitTests: true, wasmReproducible: false, slowTests: false, e2e: 'pr', lighthouse: 'sample' };
/**
 * Static checks, the audit and the builds: what a draft runs.
 * @type {CiPlan}
 */
const QUICK = { runChecks: true, dependencyReview: true, codeChanged: true, unitTests: false, wasmReproducible: false, slowTests: false, e2e: 'none', lighthouse: 'none' };

/**
 * Static validation only: what a push to main runs to refresh the README badge.
 * @type {CiPlan}
 */
const STATIC_ONLY = { runChecks: true, dependencyReview: false, codeChanged: false, unitTests: false, wasmReproducible: false, slowTests: false, e2e: 'none', lighthouse: 'none' };

/**
 * Works out the plan for one run.
 * @param {{ eventName?: string, isDraft?: string, headRef?: string, labels?: string, fullInput?: string, headSha?: string, lastNightlySha?: string, changedFiles?: string[] | null }} input
 *   `changedFiles` is the PR's diff, or null when it could not be computed.
 * @returns {CiPlan}
 */
export function planRun({ eventName = '', isDraft = '', headRef = '', labels = '', fullInput = '', headSha = '', lastNightlySha = '', changedFiles = null }) {
  if (eventName === 'push') {
    return STATIC_ONLY;
  }

  if (eventName === 'schedule') {
    if (headSha && lastNightlySha === headSha) {
      return NOTHING;
    }
    return FULL;
  }

  if (eventName === 'workflow_dispatch') {
    return fullInput === 'true' ? FULL : PR;
  }

  if (eventName === 'merge_group') {
    const diffUnavailable = !changedFiles || changedFiles.length === 0;
    return {
      ...PR,
      wasmReproducible: diffUnavailable || changedFiles.some(isWasmTrigger),
      slowTests: diffUnavailable || changedFiles.some(isSlowTestTrigger),
    };
  }

  if (eventName !== 'pull_request') return FULL;

  if (headRef.startsWith('release/') || parseLabels(labels).includes(FULL_E2E_LABEL)) {
    return { ...FULL, dependencyReview: true };
  }
  if (changedFiles && changedFiles.length > 0 && changedFiles.every(isDocsOnlyFile)) {
    return { runChecks: true, dependencyReview: true, codeChanged: false, unitTests: false, wasmReproducible: false, slowTests: false, e2e: 'none', lighthouse: 'none' };
  }
  const wasmReproducible = !changedFiles || changedFiles.length === 0 || changedFiles.some(isWasmTrigger);
  if (isDraft === 'true') return { ...QUICK, wasmReproducible };
  return { ...PR, dependencyReview: true, wasmReproducible, slowTests: !changedFiles || changedFiles.length === 0 || changedFiles.some(isSlowTestTrigger) };
}

/**
 * Formats the step outputs.
 * @param {CiPlan} plan
 * @returns {string}
 */
export function formatPlan(plan) {
  return `run_checks=${plan.runChecks}\ndependency_review=${plan.dependencyReview}\ncode_changed=${plan.codeChanged}\nunit_tests=${plan.unitTests}\nwasm_reproducible=${plan.wasmReproducible}\nslow_tests=${plan.slowTests}\ne2e=${plan.e2e}\nlighthouse=${plan.lighthouse}\n`;
}

async function main() {
  const eventName = process.env.EVENT_NAME;
  let changedFiles = null;
  if (eventName === 'pull_request') {
    const { files, mode } = computeChangedFiles({ eventName, baseRef: process.env.BASE_REF, includeDeleted: true });
    changedFiles = mode === 'pull_request' ? files : null;
  } else if (eventName === 'merge_group') {
    const { files, mode } = computeChangedFiles({
      eventName,
      mergeGroupBaseSha: process.env.MERGE_GROUP_BASE_SHA,
      includeDeleted: true,
    });
    changedFiles = mode === 'merge_group' ? files : null;
  }

  const plan = planRun({
    eventName,
    isDraft: process.env.IS_DRAFT,
    headRef: process.env.HEAD_REF,
    labels: process.env.LABELS,
    fullInput: process.env.FULL_INPUT,
    headSha: process.env.HEAD_SHA,
    lastNightlySha: process.env.LAST_NIGHTLY_SHA,
    changedFiles,
  });

  console.log(`CI plan for ${eventName}: ${JSON.stringify(plan)}`);
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) fs.appendFileSync(outputPath, formatPlan(plan), 'utf8');
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  await main();
}
