/**
 * Verifies the aggregate `CI` gate in `.github/workflows/main.yml`.
 *
 * Ensures that:
 * 1. Every job scheduled by `plan` actually ran and finished with `success`
 *    (so an unexpectedly skipped planned job can never turn `CI` green), while
 *    intentional skips permitted by the plan pass.
 * 2. When the unit-test tier is enabled (`unit_tests=true`), every expected
 *    Vitest shard blob report was downloaded before merging, and the merged
 *    coverage reports (`coverage-summary.json` and `coverage-final.json`) were
 *    actually written.
 */

import fs from 'node:fs';
import path from 'node:path';

const BOOL_VALUES = new Set(['true', 'false']);
const E2E_VALUES = new Set(['none', 'pr', 'full']);
const LIGHTHOUSE_VALUES = new Set(['none', 'sample', 'full']);
const COVERAGE_METRICS = /** @type {const} */ (['lines', 'statements', 'functions', 'branches']);

/**
 * Checks every named job result against the outputs produced by the `plan` job.
 * @param {Record<string, string | undefined>} env
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function verifyPlanResults(env) {
  /** @type {string[]} */
  const errors = [];

  const planResult = env.PLAN_RESULT ?? '';
  if (planResult !== 'success') {
    errors.push(`The Plan job finished with '${planResult || 'missing'}' (expected 'success').`);
    return { ok: false, errors };
  }

  /** @type {Array<{ output: string, envVar: string, allowed: Set<string> }>} */
  const planFields = [
    { output: 'run_checks', envVar: 'PLAN_RUN_CHECKS', allowed: BOOL_VALUES },
    { output: 'dependency_review', envVar: 'PLAN_DEPENDENCY_REVIEW', allowed: BOOL_VALUES },
    { output: 'code_changed', envVar: 'PLAN_CODE_CHANGED', allowed: BOOL_VALUES },
    { output: 'unit_tests', envVar: 'PLAN_UNIT_TESTS', allowed: BOOL_VALUES },
    { output: 'wasm_reproducible', envVar: 'PLAN_WASM_REPRODUCIBLE', allowed: BOOL_VALUES },
    { output: 'slow_tests', envVar: 'PLAN_SLOW_TESTS', allowed: BOOL_VALUES },
    { output: 'e2e', envVar: 'PLAN_E2E', allowed: E2E_VALUES },
    { output: 'lighthouse', envVar: 'PLAN_LIGHTHOUSE', allowed: LIGHTHOUSE_VALUES },
  ];

  for (const field of planFields) {
    const value = env[field.envVar] ?? '';
    if (!field.allowed.has(value)) {
      errors.push(`Plan output '${field.output}' had unexpected value '${value || 'missing'}'.`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  /** @type {Array<{ name: string, scheduled: boolean, planOutput: string, planValue: string, result: string }>} */
  const jobs = [
    {
      name: 'static-validation',
      scheduled: env.PLAN_RUN_CHECKS === 'true',
      planOutput: 'run_checks',
      planValue: env.PLAN_RUN_CHECKS ?? '',
      result: env.RESULT_STATIC_VALIDATION ?? '',
    },
    {
      name: 'dependency-review',
      scheduled: env.PLAN_DEPENDENCY_REVIEW === 'true',
      planOutput: 'dependency_review',
      planValue: env.PLAN_DEPENDENCY_REVIEW ?? '',
      result: env.RESULT_DEPENDENCY_REVIEW ?? '',
    },
    {
      name: 'test-shard',
      scheduled: env.PLAN_UNIT_TESTS === 'true',
      planOutput: 'unit_tests',
      planValue: env.PLAN_UNIT_TESTS ?? '',
      result: env.RESULT_TEST_SHARD ?? '',
    },
    {
      name: 'slow-tests',
      scheduled: env.PLAN_SLOW_TESTS === 'true',
      planOutput: 'slow_tests',
      planValue: env.PLAN_SLOW_TESTS ?? '',
      result: env.RESULT_SLOW_TESTS ?? '',
    },
    {
      name: 'wasm-reproducible',
      scheduled: env.PLAN_WASM_REPRODUCIBLE === 'true',
      planOutput: 'wasm_reproducible',
      planValue: env.PLAN_WASM_REPRODUCIBLE ?? '',
      result: env.RESULT_WASM_REPRODUCIBLE ?? '',
    },
    {
      name: 'build',
      scheduled: env.PLAN_CODE_CHANGED === 'true',
      planOutput: 'code_changed',
      planValue: env.PLAN_CODE_CHANGED ?? '',
      result: env.RESULT_BUILD ?? '',
    },
    {
      name: 'e2e',
      scheduled: env.PLAN_E2E !== 'none',
      planOutput: 'e2e',
      planValue: env.PLAN_E2E ?? '',
      result: env.RESULT_E2E ?? '',
    },
    {
      name: 'lighthouse',
      scheduled: env.PLAN_LIGHTHOUSE !== 'none',
      planOutput: 'lighthouse',
      planValue: env.PLAN_LIGHTHOUSE ?? '',
      result: env.RESULT_LIGHTHOUSE ?? '',
    },
  ];

  for (const job of jobs) {
    const expected = job.scheduled ? 'success' : 'skipped';
    if (job.result !== expected) {
      const expectation = job.scheduled ? 'was scheduled' : 'was not scheduled';
      errors.push(
        `Job '${job.name}' ${expectation} (${job.planOutput}=${job.planValue}) but finished with '${job.result || 'missing'}' (expected '${expected}').`,
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Verifies that every expected Vitest shard blob report exists and is non-empty.
 * @param {{ reportsDir: string, totalShards?: number }} options
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function verifyShardReports({ reportsDir, totalShards = 2 }) {
  /** @type {string[]} */
  const errors = [];

  if (!Number.isInteger(totalShards) || totalShards < 1) {
    errors.push(`Invalid totalShards value: ${totalShards}.`);
    return { ok: false, errors };
  }

  for (let shard = 1; shard <= totalShards; shard += 1) {
    const fileName = `blob-${shard}-${totalShards}.json`;
    const filePath = path.join(reportsDir, fileName);
    if (!fs.existsSync(filePath)) {
      errors.push(`Missing unit-test shard report '${fileName}' in '${reportsDir}'.`);
      continue;
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) {
      errors.push(`Unit-test shard report '${fileName}' is empty or not a regular file.`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Verifies that merged Vitest coverage reports exist and contain non-empty data.
 * @param {{ coverageDir: string }} options
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function verifyCoverageOutput({ coverageDir }) {
  /** @type {string[]} */
  const errors = [];

  const summaryPath = path.join(coverageDir, 'coverage-summary.json');
  if (!fs.existsSync(summaryPath)) {
    errors.push(`Missing merged coverage summary '${summaryPath}'.`);
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
      const total = parsed && typeof parsed === 'object' ? parsed.total : null;
      if (!total || typeof total !== 'object') {
        errors.push(`Merged coverage summary '${summaryPath}' is missing a 'total' entry.`);
      } else {
        for (const metric of COVERAGE_METRICS) {
          const entry = total[metric];
          if (!entry || typeof entry !== 'object' || typeof entry.total !== 'number' || typeof entry.covered !== 'number') {
            errors.push(`Merged coverage summary '${summaryPath}' is missing numeric '${metric}' totals.`);
          }
        }
      }
    } catch (error) {
      errors.push(`Merged coverage summary '${summaryPath}' is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const finalPath = path.join(coverageDir, 'coverage-final.json');
  if (!fs.existsSync(finalPath)) {
    errors.push(`Missing merged coverage details '${finalPath}'.`);
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(finalPath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length === 0) {
        errors.push(`Merged coverage details '${finalPath}' contains no file coverage entries.`);
      }
    } catch (error) {
      errors.push(`Merged coverage details '${finalPath}' is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

function main() {
  const mode = process.argv[2] ?? 'plan';
  let result;

  if (mode === 'plan') {
    result = verifyPlanResults(process.env);
  } else if (mode === 'shards') {
    result = verifyShardReports({
      reportsDir: path.resolve(process.env.REPORTS_DIR || '.vitest-reports'),
      totalShards: Number(process.env.TOTAL_SHARDS || 2),
    });
  } else if (mode === 'coverage') {
    result = verifyCoverageOutput({
      coverageDir: path.resolve(process.env.COVERAGE_DIR || 'coverage'),
    });
  } else {
    console.error(`::error::Unknown ci_gate mode '${mode}'. Expected 'plan', 'shards', or 'coverage'.`);
    process.exit(1);
  }

  if (!result.ok) {
    for (const error of result.errors) {
      console.error(`::error::${error}`);
    }
    process.exit(1);
  }

  console.log(`CI gate '${mode}' check passed.`);
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  main();
}
