import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from '../utils/execHelper';
import { formatPlan, isDocsOnlyFile, isSlowTestTrigger, isWasmTrigger, planRun } from '../../scripts/ci/ci_plan.js';
import { buildGraph, toPosix } from '../../scripts/check_boundaries.js';
import { readCrates, UNCOMMITTED_MODULES } from '../../scripts/utils/rustWorkspace.js';
import { SAMPLE_ROUTES, sampleUrls } from '../../scripts/ci/lighthouse_sample.js';

const SHA = 'a'.repeat(40);
const CI_PLAN_SCRIPT = path.join(import.meta.dirname, '../../scripts/ci/ci_plan.js');

describe('scripts/ci/ci_plan.js', () => {
  it('runs Chromium E2E and sampled Lighthouse on a ready pull request', () => {
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/App.tsx'] })).toEqual({
      runChecks: true,
      dependencyReview: true,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: false,
      slowTests: false,
      e2e: 'pr',
      lighthouse: 'sample',
    });
  });

  it('skips unit tests, E2E and Lighthouse on a draft pull request', () => {
    const plan = planRun({ eventName: 'pull_request', isDraft: 'true', changedFiles: ['src/App.tsx'] });
    expect(plan).toEqual({
      runChecks: true,
      dependencyReview: true,
      codeChanged: true,
      unitTests: false,
      wasmReproducible: false,
      slowTests: false,
      e2e: 'none',
      lighthouse: 'none',
    });
  });

  it('treats Markdown the build does not read as docs only and skips unit tests, build, E2E and Lighthouse', () => {
    expect(isDocsOnlyFile('README.md')).toBe(true);
    expect(isDocsOnlyFile('docs/adr/0050-ci-tiers-for-a-private-repository.md')).toBe(true);
    expect(isDocsOnlyFile('docs/public/SCALING.md')).toBe(false);
    expect(isDocsOnlyFile('docs/SECURITY.md')).toBe(false);
    expect(isDocsOnlyFile('src/App.tsx')).toBe(false);

    const plan = planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['README.md', 'docs/RUST.md'] });
    expect(plan).toEqual({
      runChecks: true,
      dependencyReview: true,
      codeChanged: false,
      unitTests: false,
      wasmReproducible: false,
      slowTests: false,
      e2e: 'none',
      lighthouse: 'none',
    });
  });

  it('runs wasm-reproducible when Rust, WASM, or build-script paths change or diff is unknown', () => {
    expect(isWasmTrigger('crates/modem/src/lib.rs')).toBe(true);
    expect(isWasmTrigger('src/wasm/modem.wasm.sha256')).toBe(true);
    expect(isWasmTrigger('scripts/build_wasm.js')).toBe(true);
    expect(isWasmTrigger('scripts/utils/execHelper.js')).toBe(true);
    expect(isWasmTrigger('package.json')).toBe(true);
    expect(isWasmTrigger('.github/actions/rust-checks/action.yml')).toBe(true);
    expect(isWasmTrigger('src/App.tsx')).toBe(false);

    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['crates/modem/src/lib.rs'] }).wasmReproducible).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'true', changedFiles: ['scripts/build_wasm.js'] }).wasmReproducible).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['scripts/utils/execHelper.js'] }).wasmReproducible).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['package.json'] }).wasmReproducible).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: null }).wasmReproducible).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/App.tsx'] }).wasmReproducible).toBe(false);
  });

  it('runs everything when the diff is unknown or empty', () => {
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: null }).e2e).toBe('pr');
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: [] }).codeChanged).toBe(true);
  });

  it('runs the full tier for release branches and the full-e2e label, even on docs-only diffs', () => {
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', headRef: 'release/v1.2.0', changedFiles: ['package.json'] }).e2e).toBe('full');
    const labelled = planRun({ eventName: 'pull_request', isDraft: 'true', labels: '["bug","full-e2e"]', changedFiles: ['src/App.tsx'] });
    expect(labelled).toMatchObject({ e2e: 'full', lighthouse: 'full', wasmReproducible: true });
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', labels: 'not json', changedFiles: ['src/App.tsx'] }).e2e).toBe('pr');

    const docsOnlyFullLabel = planRun({
      eventName: 'pull_request',
      isDraft: 'false',
      labels: '["full-e2e"]',
      changedFiles: ['README.md', 'docs/RUST.md'],
    });
    expect(docsOnlyFullLabel).toEqual({
      runChecks: true,
      dependencyReview: true,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: true,
      slowTests: true,
      e2e: 'full',
      lighthouse: 'full',
    });

    const docsOnlyReleaseBranch = planRun({
      eventName: 'pull_request',
      isDraft: 'false',
      headRef: 'release/v1.2.0',
      changedFiles: ['README.md', 'CHANGELOG.md'],
    });
    expect(docsOnlyReleaseBranch).toEqual({
      runChecks: true,
      dependencyReview: true,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: true,
      slowTests: true,
      e2e: 'full',
      lighthouse: 'full',
    });
  });

  it('runs the scheduled full tier only when main has moved', () => {
    expect(planRun({ eventName: 'schedule', headSha: SHA, lastNightlySha: 'b'.repeat(40) })).toMatchObject({
      runChecks: true,
      dependencyReview: false,
      e2e: 'full',
      lighthouse: 'full',
    });
    expect(planRun({ eventName: 'schedule', headSha: SHA, lastNightlySha: '' })).toMatchObject({
      runChecks: true,
      dependencyReview: false,
      e2e: 'full',
    });
    expect(planRun({ eventName: 'schedule', headSha: SHA, lastNightlySha: SHA })).toEqual({
      runChecks: false,
      dependencyReview: false,
      codeChanged: false,
      unitTests: false,
      wasmReproducible: false,
      slowTests: false,
      e2e: 'none',
      lighthouse: 'none',
    });
  });

  it('runs diff-aware wasm-reproducible and slow-tests on a merge-queue group and fails safe when diff is missing or empty', () => {
    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['src/App.tsx'] })).toEqual({
      runChecks: true,
      dependencyReview: false,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: false,
      slowTests: false,
      e2e: 'pr',
      lighthouse: 'sample',
    });

    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['scripts/build_wasm.js'] })).toEqual({
      runChecks: true,
      dependencyReview: false,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: true,
      slowTests: false,
      e2e: 'pr',
      lighthouse: 'sample',
    });

    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['package.json'] }).wasmReproducible).toBe(true);
    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['scripts/utils/execHelper.js'] }).wasmReproducible).toBe(true);

    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['src/packages/optical-transfer/lib/frame.ts'] })).toEqual({
      runChecks: true,
      dependencyReview: false,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: false,
      slowTests: true,
      e2e: 'pr',
      lighthouse: 'sample',
    });

    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['crates/modem/src/lib.rs'] })).toEqual({
      runChecks: true,
      dependencyReview: false,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: true,
      slowTests: true,
      e2e: 'pr',
      lighthouse: 'sample',
    });

    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: null })).toEqual({
      runChecks: true,
      dependencyReview: false,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: true,
      slowTests: true,
      e2e: 'pr',
      lighthouse: 'sample',
    });

    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: [] })).toEqual({
      runChecks: true,
      dependencyReview: false,
      codeChanged: true,
      unitTests: true,
      wasmReproducible: true,
      slowTests: true,
      e2e: 'pr',
      lighthouse: 'sample',
    });
  });

  it('runs the slow tests on the full tier and on ready pull requests that touch what they cover (#1608)', () => {
    expect(planRun({ eventName: 'schedule', headSha: SHA, lastNightlySha: '' }).slowTests).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', headRef: 'release/v1.2.0', changedFiles: ['package.json'] }).slowTests).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/packages/optical-modem/lib/tear.ts'] }).slowTests).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/App.tsx', 'crates/modem/src/lib.rs'] }).slowTests).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: null }).slowTests).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/App.tsx'] }).slowTests).toBe(false);
    expect(planRun({ eventName: 'pull_request', isDraft: 'true', changedFiles: ['src/packages/optical-modem/lib/tear.ts'] }).slowTests).toBe(false);

    expect(isSlowTestTrigger('tests/colourTransfer.slow.test.ts')).toBe(true);
    expect(isSlowTestTrigger('src/wasm/modem.wasm.sha256')).toBe(true);
    expect(isSlowTestTrigger('src/wasm/modem.wasm')).toBe(false);
    expect(isSlowTestTrigger('src/packages/optical-modemx/a.ts')).toBe(false);
  });

  const discoverSlowTestFiles = () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const walkPosix = (dir: string): string[] => {
      const results: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push(...walkPosix(full));
        } else if (entry.isFile()) {
          results.push(toPosix(path.relative(repoRoot, full)));
        }
      }
      return results;
    };

    const slowTestFiles = [...walkPosix(path.join(repoRoot, 'src')), ...walkPosix(path.join(repoRoot, 'tests'))].filter((file) =>
      file.endsWith('.slow.test.ts'),
    );
    const benchFiles = walkPosix(path.join(repoRoot, 'src')).filter((file) => file.endsWith('.bench.ts'));
    return { repoRoot, slowTestFiles, benchFiles };
  };

  it('triggers slowTests for every *.slow.test.ts and *.bench.ts file matching vitest.slow.config.ts and for src/packages/qr-matrix/', () => {
    const { slowTestFiles, benchFiles } = discoverSlowTestFiles();

    expect(slowTestFiles.length).toBeGreaterThan(0);
    expect(benchFiles.length).toBeGreaterThan(0);

    for (const file of [...slowTestFiles, ...benchFiles]) {
      expect(isSlowTestTrigger(file), `isSlowTestTrigger should match ${file}`).toBe(true);
    }

    expect(isSlowTestTrigger('src/packages/qr-matrix/tests/renderModules.bench.ts')).toBe(true);
    expect(isSlowTestTrigger('src/packages/qr-matrix/tests/logoCoverage.bench.ts')).toBe(true);
    expect(isSlowTestTrigger('src/packages/other/newFeature.bench.ts')).toBe(true);
    expect(isSlowTestTrigger('src/packages/qr-matrix/index.ts')).toBe(true);
    expect(isSlowTestTrigger('src/App.tsx')).toBe(false);

    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/packages/qr-matrix/index.ts'] }).slowTests).toBe(true);
    expect(
      planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/packages/qr-matrix/tests/renderModules.bench.ts'] })
        .slowTests,
    ).toBe(true);
    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['src/packages/qr-matrix/index.ts'] }).slowTests).toBe(true);
    expect(
      planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['src/packages/qr-matrix/tests/logoCoverage.bench.ts'] }).slowTests,
    ).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/App.tsx'] }).slowTests).toBe(false);
    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['src/App.tsx'] }).slowTests).toBe(false);
  });

  it('covers every direct and transitive TS/JS, WASM, and Rust crate dependency reachable from vitest.slow.config.ts and slow/bench entry points', () => {
    const { repoRoot, slowTestFiles, benchFiles } = discoverSlowTestFiles();
    const entryPoints = ['vitest.slow.config.ts', ...slowTestFiles, ...benchFiles];

    const graph = buildGraph({ rootDir: repoRoot, entries: entryPoints });
    expect(graph.modules.length).toBeGreaterThan(entryPoints.length);

    const wasmArtifacts = new Set<string>();
    const referencedModules = new Set<string>();
    const wasmRefPattern = /(?:src\/|\.\.\/)wasm\/([a-z0-9-]+)\.wasm(\.sha256)?/g;

    for (const modulePath of graph.modules) {
      const text = fs.readFileSync(path.join(repoRoot, modulePath), 'utf8');
      for (const match of text.matchAll(wasmRefPattern)) {
        const moduleName = match[1];
        const hasSha256 = Boolean(match[2]);
        referencedModules.add(moduleName);
        const artifact =
          UNCOMMITTED_MODULES.has(moduleName) || hasSha256
            ? `src/wasm/${moduleName}.wasm.sha256`
            : `src/wasm/${moduleName}.wasm`;
        wasmArtifacts.add(artifact);
      }
    }

    expect(referencedModules.size).toBeGreaterThan(0);

    const crates = readCrates();
    const crateByName = new Map(crates.map((crate) => [crate.name, toPosix(path.relative(repoRoot, crate.dir))]));
    const crateByDirName = new Map(crates.map((crate) => [path.basename(crate.dir), toPosix(path.relative(repoRoot, crate.dir))]));
    const cratePaths = new Set<string>(['crates/core/src/lib.rs']);

    for (const moduleName of referencedModules) {
      const crateRelDir = crateByName.get(moduleName) ?? crateByDirName.get(moduleName);
      expect(crateRelDir, `Expected a Rust crate under crates/ for referenced WASM module "${moduleName}"`).toBeDefined();
      if (crateRelDir) {
        cratePaths.add(`${crateRelDir}/src/lib.rs`);
      }
    }

    const uncovered: string[] = [];
    for (const depPath of [...graph.modules, ...[...wasmArtifacts].sort(), ...[...cratePaths].sort()]) {
      if (!isSlowTestTrigger(depPath)) {
        uncovered.push(depPath);
      }
    }

    expect(
      uncovered,
      `Uncovered slow-test dependency path(s) missing from SLOW_TEST_PATHS in scripts/ci/ci_plan.js:\n${uncovered.join('\n')}`,
    ).toEqual([]);
  });

  it('enables slowTests on ready pull_request and merge_group runs for all newly covered dependency paths', () => {
    const newlyCoveredPaths = [
      'crates/qr-encode/src/lib.rs',
      'src/wasm/qr-encode.wasm',
      'crates/prism-fec/src/lib.rs',
      'src/wasm/prism-fec.wasm',
      'src/packages/qr-decode/index.ts',
      'src/packages/core/types.ts',
      'tests/fixtures/qrEncoder.ts',
      'tests/fixtures/qrReader.ts',
      'tests/utils/scannerCorpus.ts',
      'tests/utils/tileBench.ts',
      'scripts/utils/rustWorkspace.js',
      'src/packages/optical-scanner/index.ts',
      'src/packages/scannability/index.ts',
      'src/wasm/fountain-bcur.wasm',
      'crates/fountain-bcur/src/lib.rs',
      'src/wasm/optical-sim.wasm',
      'crates/optical-sim/src/lib.rs',
    ];

    for (const file of newlyCoveredPaths) {
      expect(isSlowTestTrigger(file), `isSlowTestTrigger should match ${file}`).toBe(true);
      expect(
        planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: [file] }).slowTests,
        `ready pull_request touching ${file} should enable slowTests`,
      ).toBe(true);
      expect(
        planRun({ eventName: 'merge_group', isDraft: '', changedFiles: [file] }).slowTests,
        `merge_group touching ${file} should enable slowTests`,
      ).toBe(true);
    }

    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/App.tsx'] }).slowTests).toBe(false);
    expect(planRun({ eventName: 'merge_group', isDraft: '', changedFiles: ['src/App.tsx'] }).slowTests).toBe(false);
  });

  it('runs static validation only on push events to main', () => {
    const expected = {
      runChecks: true,
      dependencyReview: false,
      codeChanged: false,
      unitTests: false,
      wasmReproducible: false,
      slowTests: false,
      e2e: 'none',
      lighthouse: 'none',
    };

    expect(planRun({ eventName: 'push' })).toEqual(expected);
    expect(
      planRun({
        eventName: 'push',
        headRef: 'release/v1.2.0',
        labels: '["full-e2e"]',
        changedFiles: ['src/App.tsx', 'crates/modem/src/lib.rs'],
      }),
    ).toEqual(expected);
  });

  it('runs the PR tier on a manual run unless full is asked for', () => {
    expect(planRun({ eventName: 'workflow_dispatch', fullInput: 'false' })).toMatchObject({ dependencyReview: false, e2e: 'pr' });
    expect(planRun({ eventName: 'workflow_dispatch', fullInput: 'true' })).toMatchObject({ dependencyReview: false, e2e: 'full' });
  });

  it('enables dependencyReview for all pull_request runs and disables it for non-PR events', () => {
    expect(planRun({ eventName: 'pull_request', isDraft: 'true', changedFiles: ['src/App.tsx'] }).dependencyReview).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['README.md'] }).dependencyReview).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', changedFiles: ['src/App.tsx'] }).dependencyReview).toBe(true);
    expect(planRun({ eventName: 'pull_request', isDraft: 'false', headRef: 'release/v1.2.0', changedFiles: ['package.json'] }).dependencyReview).toBe(true);
    expect(planRun({ eventName: 'push' }).dependencyReview).toBe(false);
    expect(planRun({ eventName: 'merge_group', changedFiles: ['src/App.tsx'] }).dependencyReview).toBe(false);
    expect(planRun({ eventName: 'schedule', headSha: SHA, lastNightlySha: '' }).dependencyReview).toBe(false);
    expect(planRun({ eventName: 'workflow_dispatch', fullInput: 'false' }).dependencyReview).toBe(false);
    expect(planRun({ eventName: 'workflow_dispatch', fullInput: 'true' }).dependencyReview).toBe(false);
  });

  it('writes one output per line', () => {
    expect(
      formatPlan({
        runChecks: true,
        dependencyReview: true,
        codeChanged: false,
        unitTests: false,
        wasmReproducible: false,
        slowTests: false,
        e2e: 'none',
        lighthouse: 'none',
      }),
    ).toBe(
      'run_checks=true\ndependency_review=true\ncode_changed=false\nunit_tests=false\nwasm_reproducible=false\nslow_tests=false\ne2e=none\nlighthouse=none\n',
    );
  });
});

describe('scripts/ci/ci_plan.js CLI diff classification', () => {
  const inheritedGitEnv = Object.keys(process.env).filter(key => key.startsWith('GIT_'));
  const savedGitEnv = new Map(inheritedGitEnv.map(key => [key, process.env[key]]));
  let tmp: string;
  let origin: string;

  const runGit = (cwd: string, ...args: string[]) => execFile('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  const writeFile = (cwd: string, rel: string, content: string) => {
    const full = path.join(cwd, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };

  function runCiPlanOnBranch(
    name: string,
    mutate: (repo: string) => void,
    envOverrides: Record<string, string | undefined> = {},
  ): Record<string, string> {
    const repo = path.join(tmp, name);
    runGit(tmp, 'clone', '--quiet', origin, repo);
    runGit(repo, 'config', 'user.email', 'test@example.com');
    runGit(repo, 'config', 'user.name', 'Test');
    runGit(repo, 'config', 'commit.gpgsign', 'false');
    const baseSha = runGit(repo, 'rev-parse', 'HEAD').trim();
    runGit(repo, 'checkout', '--quiet', '-b', name);
    mutate(repo);
    runGit(repo, 'add', '-A');
    runGit(repo, 'commit', '--quiet', '-m', name);

    const outputPath = path.join(tmp, `${name}.out`);
    const env: Record<string, string | undefined> = {
      ...process.env,
      EVENT_NAME: 'pull_request',
      BASE_REF: 'main',
      IS_DRAFT: 'false',
      HEAD_REF: name,
      LABELS: '[]',
      GITHUB_OUTPUT: outputPath,
      ...envOverrides,
    };
    if (env.MERGE_GROUP_BASE_SHA === '__BASE_SHA__') {
      env.MERGE_GROUP_BASE_SHA = baseSha;
    }

    execFile(process.execPath, [CI_PLAN_SCRIPT], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });

    const lines = fs.readFileSync(outputPath, 'utf8').trim().split(/\r?\n/);
    return Object.fromEntries(lines.map(line => line.split('=')));
  }

  beforeAll(() => {
    for (const key of inheritedGitEnv) delete process.env[key];
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-plan-'));
    origin = path.join(tmp, 'origin');
    fs.mkdirSync(origin);
    runGit(origin, 'init', '--quiet', '--initial-branch=main');
    runGit(origin, 'config', 'user.email', 'test@example.com');
    runGit(origin, 'config', 'user.name', 'Test');
    runGit(origin, 'config', 'commit.gpgsign', 'false');
    writeFile(origin, 'README.md', '# readme\n');
    writeFile(origin, 'docs/SECURITY.md', '# security\n');
    writeFile(origin, 'src/App.tsx', 'export const App = () => null;\n');
    writeFile(origin, 'src/unused.ts', 'export const unused = 1;\n');
    writeFile(origin, 'src/packages/optical-modem/lib/tear.ts', 'export const tear = 1;\n');
    runGit(origin, 'add', '-A');
    runGit(origin, 'commit', '--quiet', '-m', 'base');
  });

  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const [key, value] of savedGitEnv) process.env[key] = value;
  });

  it('sets codeChanged=true when deleting a source file alongside a Markdown edit', () => {
    const plan = runCiPlanOnBranch('delete-code-with-md', repo => {
      runGit(repo, 'rm', '--quiet', 'src/unused.ts');
      writeFile(repo, 'README.md', '# updated readme\n');
    });
    expect(plan).toMatchObject({
      run_checks: 'true',
      dependency_review: 'true',
      code_changed: 'true',
      unit_tests: 'true',
      slow_tests: 'false',
      e2e: 'pr',
      lighthouse: 'sample',
    });
  });

  it('sets slowTests=true when deleting a file under SLOW_TEST_PATHS alongside another code edit', () => {
    const plan = runCiPlanOnBranch('delete-slow-test-path', repo => {
      runGit(repo, 'rm', '--quiet', 'src/packages/optical-modem/lib/tear.ts');
      writeFile(repo, 'src/App.tsx', 'export const App = () => "v2";\n');
    });
    expect(plan).toMatchObject({
      code_changed: 'true',
      slow_tests: 'true',
      e2e: 'pr',
      lighthouse: 'sample',
    });
  });

  it('sets codeChanged=true when renaming a non-docs-only file to a docs-only Markdown path', () => {
    const plan = runCiPlanOnBranch('rename-security-doc', repo => {
      runGit(repo, 'mv', 'docs/SECURITY.md', 'docs/ARCHIVE.md');
    });
    expect(plan).toMatchObject({
      code_changed: 'true',
      e2e: 'pr',
      lighthouse: 'sample',
    });
  });

  it('plans merge_group diffs using MERGE_GROUP_BASE_SHA and fails safe when missing', () => {
    const unrelated = runCiPlanOnBranch(
      'merge-group-unrelated',
      repo => {
        writeFile(repo, 'src/App.tsx', 'export const App = () => "v3";\n');
      },
      { EVENT_NAME: 'merge_group', BASE_REF: '', MERGE_GROUP_BASE_SHA: '__BASE_SHA__' },
    );
    expect(unrelated).toMatchObject({
      run_checks: 'true',
      dependency_review: 'false',
      code_changed: 'true',
      unit_tests: 'true',
      wasm_reproducible: 'false',
      slow_tests: 'false',
      e2e: 'pr',
      lighthouse: 'sample',
    });

    const wasmEdit = runCiPlanOnBranch(
      'merge-group-wasm',
      repo => {
        writeFile(repo, 'package.json', '{"name":"test"}\n');
      },
      { EVENT_NAME: 'merge_group', BASE_REF: '', MERGE_GROUP_BASE_SHA: '__BASE_SHA__' },
    );
    expect(wasmEdit).toMatchObject({
      wasm_reproducible: 'true',
      slow_tests: 'false',
    });

    const slowDelete = runCiPlanOnBranch(
      'merge-group-slow-delete',
      repo => {
        runGit(repo, 'rm', '--quiet', 'src/packages/optical-modem/lib/tear.ts');
      },
      { EVENT_NAME: 'merge_group', BASE_REF: '', MERGE_GROUP_BASE_SHA: '__BASE_SHA__' },
    );
    expect(slowDelete).toMatchObject({
      wasm_reproducible: 'false',
      slow_tests: 'true',
    });

    const missingBase = runCiPlanOnBranch(
      'merge-group-missing-base',
      repo => {
        writeFile(repo, 'src/App.tsx', 'export const App = () => "v4";\n');
      },
      { EVENT_NAME: 'merge_group', BASE_REF: '', MERGE_GROUP_BASE_SHA: '' },
    );
    expect(missingBase).toMatchObject({
      wasm_reproducible: 'true',
      slow_tests: 'true',
    });
  });

  it('plans a static-only tier on push events via CLI', () => {
    const plan = runCiPlanOnBranch(
      'push-static-only',
      repo => {
        writeFile(repo, 'src/App.tsx', 'export const App = () => "pushed";\n');
      },
      { EVENT_NAME: 'push', BASE_REF: '', HEAD_REF: '' },
    );
    expect(plan).toEqual({
      run_checks: 'true',
      dependency_review: 'false',
      code_changed: 'false',
      unit_tests: 'false',
      wasm_reproducible: 'false',
      slow_tests: 'false',
      e2e: 'none',
      lighthouse: 'none',
    });
  });
});

describe('scripts/ci/lighthouse_sample.js', () => {
  const urls = ['/', '/about', ...SAMPLE_ROUTES.slice(1), '/text-qr-code'].map(route => `http://localhost${route}`);

  it('keeps 5 representative routes in the sample order', () => {
    expect(SAMPLE_ROUTES).toHaveLength(5);
    const { kept, missing } = sampleUrls(urls);
    expect(missing).toEqual([]);
    expect(kept).toEqual(SAMPLE_ROUTES.map(route => `http://localhost${route}`));
  });

  it('reports sampled routes that are no longer pre-rendered', () => {
    expect(sampleUrls(['http://localhost/', 'http://localhost/videos/']).missing).toEqual(
      SAMPLE_ROUTES.filter(route => route !== '/' && route !== '/videos'),
    );
  });
});
