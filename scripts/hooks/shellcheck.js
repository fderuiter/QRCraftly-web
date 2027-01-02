/**
 * Node wrapper around the system `shellcheck` binary for `scripts/hooks/staged.js`,
 * `.githooks/pre-push`, and `pnpm run check:shellcheck` (ADR 0044).
 *
 * `scripts/hooks/staged.js` only resolves `node` or `node_modules` package binaries so no
 * shell or `.cmd` shim is ever invoked. This wrapper delegates shell scripts and git hooks
 * to `shellcheck` with `shell: false`, failing closed with installation instructions when
 * `shellcheck` is not installed locally unless `--warn-missing` is passed locally with
 * `CI` and `STRICT_HOOKS` unset/false.
 *
 * Usage:
 *   node scripts/hooks/shellcheck.js [--warn-missing] <file...>
 *   node scripts/hooks/shellcheck.js --all [--warn-missing]
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnBinary } from '../utils/execHelper.js';
import { shouldWarnMissing } from './install.js';

const SHELLCHECK_DIRS = ['scripts/ci', 'scripts/wizards', '.githooks'];
const SHELLCHECK_INSTALL_HINT =
  "Install it via 'brew install shellcheck' (macOS), 'sudo apt-get install shellcheck' (Debian/Ubuntu), or 'winget install koalaman.shellcheck' (Windows) — see https://www.shellcheck.net/.";

/**
 * Parses CLI arguments for `scripts/hooks/shellcheck.js`.
 * @param {string[]} argv
 * @returns {{ all: boolean, warnMissing: boolean, files: string[] }}
 */
export function parseShellcheckArgs(argv) {
  let all = false;
  let warnMissing = false;
  /** @type {string[]} */
  const files = [];
  for (const arg of argv) {
    if (files.length === 0 && arg === '--all') {
      all = true;
    } else if (files.length === 0 && arg === '--warn-missing') {
      warnMissing = true;
    } else {
      files.push(arg);
    }
  }
  return { all, warnMissing, files };
}

/**
 * Whether a POSIX repository-relative path is checked by ShellCheck in CI and hooks.
 *
 * @param {string} file POSIX path relative to the repository root.
 * @returns {boolean}
 */
export function isShellcheckTarget(file) {
  return /^scripts\/(?:ci|wizards)\/[^/]+\.sh$/.test(file) || /^\.githooks\/[^/]+$/.test(file);
}

/**
 * Discovers all repository shell scripts and git hooks checked by ShellCheck.
 *
 * @param {string} [cwd] Repository root directory.
 * @returns {string[]} Sorted POSIX paths relative to `cwd`.
 */
export function discoverShellcheckFiles(cwd = process.cwd()) {
  /** @type {string[]} */
  const files = [];
  for (const relDir of SHELLCHECK_DIRS) {
    const absDir = path.join(cwd, ...relDir.split('/'));
    if (!fs.existsSync(absDir)) continue;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const relPath = `${relDir}/${entry.name}`;
      if (isShellcheckTarget(relPath)) files.push(relPath);
    }
  }
  return files.sort();
}

/**
 * Runs `shellcheck` on the given files.
 *
 * @param {string[]} files Shell script or git hook paths.
 * @param {{
 *   cwd?: string,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 *   warn?: (line: string) => void,
 *   warnMissing?: boolean,
 * }} [options]
 * @returns {number} Process exit code (0 when checks pass or advisory warning applies, 1 when checks fail or `shellcheck` is missing in strict mode).
 */
export function runShellcheck(
  files,
  {
    cwd = process.cwd(),
    env = process.env,
    spawn = spawnBinary,
    error = console.error,
    warn = console.warn,
    warnMissing = false,
  } = {},
) {
  if (files.length === 0) return 0;

  const result = spawn('shellcheck', files, { cwd, shell: false, stdio: 'inherit' });
  if (result.error) {
    const code = /** @type {NodeJS.ErrnoException} */ (result.error).code;
    if (code === 'ENOENT') {
      const fileCount = `${files.length} file${files.length === 1 ? '' : 's'}`;
      if (shouldWarnMissing(warnMissing, env)) {
        warn(
          `shellcheck: warning: 'shellcheck' is not installed or not on PATH (needed for ${fileCount}); skipping local hook check (CI still enforces ShellCheck, or set STRICT_HOOKS=1 to fail locally). ${SHELLCHECK_INSTALL_HINT}`,
        );
        return 0;
      }
      error(`shellcheck: 'shellcheck' is not installed or not on PATH (needed for ${fileCount}). ${SHELLCHECK_INSTALL_HINT}`);
      return 1;
    }
    error(`shellcheck: failed to execute shellcheck: ${result.error.message}`);
    return 1;
  }

  return typeof result.status === 'number' ? result.status : 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  const { all, warnMissing, files } = parseShellcheckArgs(process.argv.slice(2));
  const targets = all ? discoverShellcheckFiles() : files;
  process.exitCode = runShellcheck(targets, { warnMissing });
}
