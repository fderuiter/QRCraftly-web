import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from '../utils/execHelper';
import { verifyCoverageOutput, verifyPlanResults, verifyShardReports } from '../../scripts/ci/ci_gate.js';

const CI_GATE_SCRIPT = path.join(import.meta.dirname, '../../scripts/ci/ci_gate.js');

function makeEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    PLAN_RESULT: 'success',
    PLAN_RUN_CHECKS: 'true',
    PLAN_DEPENDENCY_REVIEW: 'true',
    PLAN_CODE_CHANGED: 'true',
    PLAN_UNIT_TESTS: 'true',
    PLAN_WASM_REPRODUCIBLE: 'false',
    PLAN_SLOW_TESTS: 'false',
    PLAN_E2E: 'pr',
    PLAN_LIGHTHOUSE: 'sample',
    RESULT_STATIC_VALIDATION: 'success',
    RESULT_DEPENDENCY_REVIEW: 'success',
    RESULT_TEST_SHARD: 'success',
    RESULT_SLOW_TESTS: 'skipped',
    RESULT_WASM_REPRODUCIBLE: 'skipped',
    RESULT_BUILD: 'success',
    RESULT_E2E: 'success',
    RESULT_LIGHTHOUSE: 'success',
    ...overrides,
  };
}

describe('scripts/ci/ci_gate.js — verifyPlanResults', () => {
  it('passes when intentional skips match the ready-PR plan', () => {
    expect(verifyPlanResults(makeEnv())).toEqual({ ok: true, errors: [] });
  });

  it('passes when intentional skips match a docs-only PR plan', () => {
    const env = makeEnv({
      PLAN_RUN_CHECKS: 'true',
      PLAN_CODE_CHANGED: 'false',
      PLAN_UNIT_TESTS: 'false',
      PLAN_WASM_REPRODUCIBLE: 'false',
      PLAN_SLOW_TESTS: 'false',
      PLAN_E2E: 'none',
      PLAN_LIGHTHOUSE: 'none',
      RESULT_STATIC_VALIDATION: 'success',
      RESULT_TEST_SHARD: 'skipped',
      RESULT_SLOW_TESTS: 'skipped',
      RESULT_WASM_REPRODUCIBLE: 'skipped',
      RESULT_BUILD: 'skipped',
      RESULT_E2E: 'skipped',
      RESULT_LIGHTHOUSE: 'skipped',
    });
    expect(verifyPlanResults(env)).toEqual({ ok: true, errors: [] });
  });

  it('passes when intentional skips match a draft PR plan', () => {
    const env = makeEnv({
      PLAN_RUN_CHECKS: 'true',
      PLAN_CODE_CHANGED: 'true',
      PLAN_UNIT_TESTS: 'false',
      PLAN_WASM_REPRODUCIBLE: 'false',
      PLAN_SLOW_TESTS: 'false',
      PLAN_E2E: 'none',
      PLAN_LIGHTHOUSE: 'none',
      RESULT_STATIC_VALIDATION: 'success',
      RESULT_TEST_SHARD: 'skipped',
      RESULT_SLOW_TESTS: 'skipped',
      RESULT_WASM_REPRODUCIBLE: 'skipped',
      RESULT_BUILD: 'success',
      RESULT_E2E: 'skipped',
      RESULT_LIGHTHOUSE: 'skipped',
    });
    expect(verifyPlanResults(env)).toEqual({ ok: true, errors: [] });
  });

  it('passes when intentional skips match a no-op scheduled run', () => {
    const env = makeEnv({
      PLAN_RUN_CHECKS: 'false',
      PLAN_DEPENDENCY_REVIEW: 'false',
      PLAN_CODE_CHANGED: 'false',
      PLAN_UNIT_TESTS: 'false',
      PLAN_WASM_REPRODUCIBLE: 'false',
      PLAN_SLOW_TESTS: 'false',
      PLAN_E2E: 'none',
      PLAN_LIGHTHOUSE: 'none',
      RESULT_STATIC_VALIDATION: 'skipped',
      RESULT_DEPENDENCY_REVIEW: 'skipped',
      RESULT_TEST_SHARD: 'skipped',
      RESULT_SLOW_TESTS: 'skipped',
      RESULT_WASM_REPRODUCIBLE: 'skipped',
      RESULT_BUILD: 'skipped',
      RESULT_E2E: 'skipped',
      RESULT_LIGHTHOUSE: 'skipped',
    });
    expect(verifyPlanResults(env)).toEqual({ ok: true, errors: [] });
  });

  it('passes when dependency-review is skipped for non-PR events (PLAN_DEPENDENCY_REVIEW=false)', () => {
    const env = makeEnv({
      PLAN_DEPENDENCY_REVIEW: 'false',
      RESULT_DEPENDENCY_REVIEW: 'skipped',
    });
    expect(verifyPlanResults(env)).toEqual({ ok: true, errors: [] });
  });

  it('passes when every job succeeds on a full-tier plan', () => {
    const env = makeEnv({
      PLAN_WASM_REPRODUCIBLE: 'true',
      PLAN_SLOW_TESTS: 'true',
      PLAN_E2E: 'full',
      PLAN_LIGHTHOUSE: 'full',
      RESULT_WASM_REPRODUCIBLE: 'success',
      RESULT_SLOW_TESTS: 'success',
    });
    expect(verifyPlanResults(env)).toEqual({ ok: true, errors: [] });
  });

  it.each([
    {
      label: 'static-validation skipped when run_checks=true',
      overrides: { PLAN_RUN_CHECKS: 'true', RESULT_STATIC_VALIDATION: 'skipped' },
      expectedJob: 'static-validation',
    },
    {
      label: 'dependency-review skipped when dependency_review=true',
      overrides: { PLAN_DEPENDENCY_REVIEW: 'true', RESULT_DEPENDENCY_REVIEW: 'skipped' },
      expectedJob: 'dependency-review',
    },
    {
      label: 'test-shard skipped when unit_tests=true',
      overrides: { PLAN_UNIT_TESTS: 'true', RESULT_TEST_SHARD: 'skipped' },
      expectedJob: 'test-shard',
    },
    {
      label: 'slow-tests skipped when slow_tests=true',
      overrides: { PLAN_SLOW_TESTS: 'true', RESULT_SLOW_TESTS: 'skipped' },
      expectedJob: 'slow-tests',
    },
    {
      label: 'wasm-reproducible skipped when wasm_reproducible=true',
      overrides: { PLAN_WASM_REPRODUCIBLE: 'true', RESULT_WASM_REPRODUCIBLE: 'skipped' },
      expectedJob: 'wasm-reproducible',
    },
    {
      label: 'build skipped when code_changed=true',
      overrides: { PLAN_CODE_CHANGED: 'true', RESULT_BUILD: 'skipped' },
      expectedJob: 'build',
    },
    {
      label: 'e2e skipped when e2e=pr',
      overrides: { PLAN_E2E: 'pr', RESULT_E2E: 'skipped' },
      expectedJob: 'e2e',
    },
    {
      label: 'e2e skipped when e2e=full',
      overrides: { PLAN_E2E: 'full', RESULT_E2E: 'skipped' },
      expectedJob: 'e2e',
    },
    {
      label: 'lighthouse skipped when lighthouse=sample',
      overrides: { PLAN_LIGHTHOUSE: 'sample', RESULT_LIGHTHOUSE: 'skipped' },
      expectedJob: 'lighthouse',
    },
    {
      label: 'lighthouse skipped when lighthouse=full',
      overrides: { PLAN_LIGHTHOUSE: 'full', RESULT_LIGHTHOUSE: 'skipped' },
      expectedJob: 'lighthouse',
    },
  ])('fails when planned work is unexpectedly skipped: $label', ({ overrides, expectedJob }) => {
    const result = verifyPlanResults(makeEnv(overrides));
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain(`'${expectedJob}'`);
    expect(result.errors.join('\n')).toContain("expected 'success'");
  });

  it('fails when the plan job itself fails or plan outputs are missing/invalid', () => {
    expect(verifyPlanResults(makeEnv({ PLAN_RESULT: 'failure' })).ok).toBe(false);
    expect(verifyPlanResults(makeEnv({ PLAN_DEPENDENCY_REVIEW: '' })).ok).toBe(false);
    expect(verifyPlanResults(makeEnv({ PLAN_UNIT_TESTS: '' })).ok).toBe(false);
    expect(verifyPlanResults(makeEnv({ PLAN_E2E: 'invalid' })).ok).toBe(false);
  });

  it('fails when any job fails or is cancelled', () => {
    expect(verifyPlanResults(makeEnv({ RESULT_DEPENDENCY_REVIEW: 'failure' })).ok).toBe(false);
    expect(verifyPlanResults(makeEnv({ RESULT_BUILD: 'failure' })).ok).toBe(false);
    expect(verifyPlanResults(makeEnv({ RESULT_E2E: 'cancelled' })).ok).toBe(false);
  });
});

describe('scripts/ci/ci_gate.js — shard reports and coverage output', () => {
  const dirs: string[] = [];

  function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-gate-'));
    dirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('requires both unit-test shard blob reports to exist and be non-empty', () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, 'blob-1-2.json'), '{"files":[]}', 'utf8');
    expect(verifyShardReports({ reportsDir: dir, totalShards: 2 }).ok).toBe(false);

    fs.writeFileSync(path.join(dir, 'blob-2-2.json'), '', 'utf8');
    expect(verifyShardReports({ reportsDir: dir, totalShards: 2 }).ok).toBe(false);

    fs.writeFileSync(path.join(dir, 'blob-2-2.json'), '{"files":[]}', 'utf8');
    expect(verifyShardReports({ reportsDir: dir, totalShards: 2 })).toEqual({ ok: true, errors: [] });
  });

  it('requires valid merged coverage-summary.json and non-empty coverage-final.json', () => {
    const dir = makeTempDir();
    expect(verifyCoverageOutput({ coverageDir: dir }).ok).toBe(false);

    const validSummary = {
      total: {
        lines: { total: 100, covered: 95, pct: 95 },
        statements: { total: 100, covered: 95, pct: 95 },
        functions: { total: 20, covered: 19, pct: 95 },
        branches: { total: 40, covered: 35, pct: 87.5 },
      },
    };
    fs.writeFileSync(path.join(dir, 'coverage-summary.json'), JSON.stringify(validSummary), 'utf8');
    expect(verifyCoverageOutput({ coverageDir: dir }).ok).toBe(false);

    fs.writeFileSync(path.join(dir, 'coverage-final.json'), '{}', 'utf8');
    expect(verifyCoverageOutput({ coverageDir: dir }).ok).toBe(false);

    fs.writeFileSync(path.join(dir, 'coverage-final.json'), JSON.stringify({ 'src/App.tsx': { s: { '0': 1 } } }), 'utf8');
    expect(verifyCoverageOutput({ coverageDir: dir })).toEqual({ ok: true, errors: [] });
  });

  it('exits 0 on valid CLI plan check and non-zero when a planned job is skipped', () => {
    const okOut = execFile(process.execPath, [CI_GATE_SCRIPT, 'plan'], {
      env: { ...process.env, ...makeEnv() },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(okOut).toContain("CI gate 'plan' check passed.");

    expect(() =>
      execFile(process.execPath, [CI_GATE_SCRIPT, 'plan'], {
        env: { ...process.env, ...makeEnv({ RESULT_TEST_SHARD: 'skipped' }) },
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    ).toThrow();
  });
});
