/**
 * Node wrapper around the system `shellcheck` binary for `scripts/hooks/staged.js`
 * and `pnpm run check:shellcheck` (ADR 0044).
 *
 * `scripts/hooks/staged.js` only resolves `node` or `node_modules` package binaries so no
 * shell or `.cmd` shim is ever invoked. This wrapper delegates shell scripts and git hooks
 * to `shellcheck` with `shell: false`, failing closed with installation instructions when
 * `shellcheck` is not installed locally.
 *
 * Usage:
 *   node scripts/hooks/shellcheck.js <file...>
 *   node scripts/hooks/shellcheck.js --all
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnBinary } from '../utils/execHelper.js';

const SHELLCHECK_DIRS = ['scripts/ci', 'scripts/wizards', '.githooks'];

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
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number} Process exit code (0 when checks pass, 1 when checks fail or `shellcheck` is missing).
 */
export function runShellcheck(
  files,
  {
    cwd = process.cwd(),
    spawn = spawnBinary,
    error = console.error,
  } = {},
) {
  if (files.length === 0) return 0;

  const result = spawn('shellcheck', files, { cwd, shell: false, stdio: 'inherit' });
  if (result.error) {
    const code = /** @type {NodeJS.ErrnoException} */ (result.error).code;
    if (code === 'ENOENT') {
      error(
        `shellcheck: 'shellcheck' is not installed or not on PATH (needed for ${files.length} file${files.length === 1 ? '' : 's'}). Install it via 'brew install shellcheck' (macOS), 'sudo apt-get install shellcheck' (Debian/Ubuntu), or 'winget install koalaman.shellcheck' (Windows) — see https://www.shellcheck.net/.`,
      );
      return 1;
    }
    error(`shellcheck: failed to execute shellcheck: ${result.error.message}`);
    return 1;
  }

  return typeof result.status === 'number' ? result.status : 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  const args = process.argv.slice(2);
  const files = args[0] === '--all' ? discoverShellcheckFiles() : args;
  process.exitCode = runShellcheck(files);
}
