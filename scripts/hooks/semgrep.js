/**
 * Cross-platform Node wrapper around the `semgrep` binary for `scripts/hooks/staged.js`,
 * `.githooks/pre-push`, and `pnpm run check:semgrep` (ADR 0044).
 *
 * Runs Semgrep locally (`SEMGREP_APP_TOKEN=""`) via `scripts/utils/execHelper.js` with
 * `shell: false`, failing closed with installation instructions when `semgrep` is missing.
 *
 * Usage:
 *   node scripts/hooks/semgrep.js --staged <file...>
 *   node scripts/hooks/semgrep.js --test
 *   node scripts/hooks/semgrep.js --check
 */

import fs from 'node:fs';
import { spawnBinary } from '../utils/execHelper.js';

const SEMGREP_INSTALL_HINT =
  "Install pinned Python tools from requirements.txt via 'pip install --require-hashes -r requirements.txt' (Python 3.11+ virtualenv recommended) — see https://semgrep.dev/docs/getting-started/.";

/**
 * Runs a single `semgrep` invocation locally with `shell: false`.
 *
 * @param {string[]} args Semgrep CLI arguments.
 * @param {{
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number}
 */
function runSemgrepBinary(
  args,
  {
    cwd = process.cwd(),
    env = process.env,
    spawn = spawnBinary,
    error = console.error,
  } = {},
) {
  const result = spawn('semgrep', args, {
    cwd,
    env: { ...env, SEMGREP_APP_TOKEN: '' },
    shell: false,
    stdio: 'inherit',
  });
  if (result.error) {
    const code = /** @type {NodeJS.ErrnoException} */ (result.error).code;
    if (code === 'ENOENT') {
      error(`semgrep: 'semgrep' is not installed or not on PATH. ${SEMGREP_INSTALL_HINT}`);
      return 1;
    }
    error(`semgrep: failed to execute semgrep: ${result.error.message}`);
    return 1;
  }
  return typeof result.status === 'number' ? result.status : 1;
}

/**
 * Scans staged JS/TS files with the repository Semgrep ruleset, skipping intentional
 * rule test fixtures under `tests/semgrep/`.
 *
 * @param {string[]} files Staged file paths.
 * @param {{
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number}
 */
export function runSemgrepStaged(files, options = {}) {
  const targets = files.filter((file) => !file.startsWith('tests/semgrep/'));
  if (targets.length === 0) return 0;
  return runSemgrepBinary(
    ['scan', '--config=semgrep.yml', '--error', '--metrics=off', '--disable-version-check', ...targets],
    options,
  );
}

/**
 * Runs the Semgrep rule regression test suite (`tests/semgrep/semgrep.tsx`).
 *
 * @param {{
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number}
 */
export function runSemgrepTest(options = {}) {
  return runSemgrepBinary(
    ['--test', '--config', 'semgrep.yml', 'tests/semgrep/semgrep.tsx', '--metrics=off', '--disable-version-check'],
    options,
  );
}

/**
 * Runs the full CI Semgrep checks locally: `semgrep ci` followed by Semgrep rule tests.
 *
 * @param {{
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number}
 */
export function runSemgrepCheck(options = {}) {
  const scanStatus = runSemgrepBinary(
    ['ci', '--config=semgrep.yml', '--metrics=off', '--disable-version-check'],
    options,
  );
  if (scanStatus !== 0) return scanStatus;
  return runSemgrepTest(options);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === '--staged') {
    process.exitCode = runSemgrepStaged(rest);
  } else if (mode === '--test') {
    process.exitCode = runSemgrepTest();
  } else if (mode === '--check') {
    process.exitCode = runSemgrepCheck();
  } else {
    console.error('Usage: node scripts/hooks/semgrep.js <--staged <files...>|--test|--check>');
    process.exitCode = 1;
  }
}
