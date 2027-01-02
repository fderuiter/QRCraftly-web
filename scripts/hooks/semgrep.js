/**
 * Cross-platform Node wrapper around the `semgrep` binary for `scripts/hooks/staged.js`,
 * `.githooks/pre-push`, and `pnpm run check:semgrep` (ADR 0044).
 *
 * Runs Semgrep locally (`SEMGREP_APP_TOKEN=""`) via `scripts/utils/execHelper.js` with
 * `shell: false`. Fails closed with installation instructions when `semgrep` is missing,
 * unless `--warn-missing` is passed locally with `CI` and `STRICT_HOOKS` unset/false.
 *
 * Usage:
 *   node scripts/hooks/semgrep.js --staged [--warn-missing] <file...>
 *   node scripts/hooks/semgrep.js --test [--warn-missing]
 *   node scripts/hooks/semgrep.js --check [--warn-missing]
 */

import fs from 'node:fs';
import { spawnBinary } from '../utils/execHelper.js';
import { shouldWarnMissing } from './install.js';

const SEMGREP_INSTALL_HINT =
  "Install pinned Python tools from requirements.txt via 'pip install --require-hashes -r requirements.txt' (Python 3.11+ virtualenv recommended) — see https://semgrep.dev/docs/getting-started/.";

/**
 * Parses CLI arguments for `scripts/hooks/semgrep.js`.
 * @param {string[]} argv
 * @returns {{ mode: '--staged' | '--test' | '--check' | null, warnMissing: boolean, files: string[] }}
 */
export function parseSemgrepArgs(argv) {
  /** @type {'--staged' | '--test' | '--check' | null} */
  let mode = null;
  let warnMissing = false;
  /** @type {string[]} */
  const files = [];
  for (const arg of argv) {
    if (mode === null && (arg === '--staged' || arg === '--test' || arg === '--check')) {
      mode = arg;
    } else if (files.length === 0 && arg === '--warn-missing') {
      warnMissing = true;
    } else {
      files.push(arg);
    }
  }
  return { mode, warnMissing, files };
}

/**
 * Runs a single `semgrep` invocation locally with `shell: false`.
 *
 * @param {string[]} args Semgrep CLI arguments.
 * @param {{
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 *   warn?: (line: string) => void,
 *   warnMissing?: boolean,
 * }} [options]
 * @returns {{ status: number, missing: boolean }}
 */
function runSemgrepInvocation(
  args,
  {
    cwd = process.cwd(),
    env = process.env,
    spawn = spawnBinary,
    error = console.error,
    warn = console.warn,
    warnMissing = false,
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
      if (shouldWarnMissing(warnMissing, env)) {
        warn(
          `semgrep: warning: 'semgrep' is not installed or not on PATH; skipping local hook check (CI still enforces Semgrep, or set STRICT_HOOKS=1 to fail locally). ${SEMGREP_INSTALL_HINT}`,
        );
        return { status: 0, missing: true };
      }
      error(`semgrep: 'semgrep' is not installed or not on PATH. ${SEMGREP_INSTALL_HINT}`);
      return { status: 1, missing: true };
    }
    error(`semgrep: failed to execute semgrep: ${result.error.message}`);
    return { status: 1, missing: false };
  }
  return { status: typeof result.status === 'number' ? result.status : 1, missing: false };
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
 *   warn?: (line: string) => void,
 *   warnMissing?: boolean,
 * }} [options]
 * @returns {number}
 */
export function runSemgrepStaged(files, options = {}) {
  const targets = files.filter((file) => !file.startsWith('tests/semgrep/'));
  if (targets.length === 0) return 0;
  return runSemgrepInvocation(
    ['scan', '--config=semgrep.yml', '--error', '--metrics=off', '--disable-version-check', ...targets],
    options,
  ).status;
}

/**
 * Runs the Semgrep rule regression test suite (`tests/semgrep/semgrep.tsx`).
 *
 * @param {{
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 *   warn?: (line: string) => void,
 *   warnMissing?: boolean,
 * }} [options]
 * @returns {number}
 */
export function runSemgrepTest(options = {}) {
  return runSemgrepInvocation(
    ['--test', '--config', 'semgrep.yml', 'tests/semgrep/semgrep.tsx', '--metrics=off', '--disable-version-check'],
    options,
  ).status;
}

/**
 * Runs the full CI Semgrep checks locally: `semgrep ci` followed by Semgrep rule tests.
 *
 * @param {{
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 *   warn?: (line: string) => void,
 *   warnMissing?: boolean,
 * }} [options]
 * @returns {number}
 */
export function runSemgrepCheck(options = {}) {
  const scanResult = runSemgrepInvocation(
    ['ci', '--config=semgrep.yml', '--metrics=off', '--disable-version-check'],
    options,
  );
  if (scanResult.status !== 0 || scanResult.missing) return scanResult.status;
  return runSemgrepTest(options);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  const { mode, warnMissing, files } = parseSemgrepArgs(process.argv.slice(2));
  if (mode === '--staged') {
    process.exitCode = runSemgrepStaged(files, { warnMissing });
  } else if (mode === '--test') {
    process.exitCode = runSemgrepTest({ warnMissing });
  } else if (mode === '--check') {
    process.exitCode = runSemgrepCheck({ warnMissing });
  } else {
    console.error('Usage: node scripts/hooks/semgrep.js <--staged <files...>|--test|--check> [--warn-missing]');
    process.exitCode = 1;
  }
}
