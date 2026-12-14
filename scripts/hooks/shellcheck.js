/**
 * Node wrapper around the system `shellcheck` binary for `scripts/hooks/staged.js` (ADR 0044).
 *
 * `scripts/hooks/staged.js` only resolves `node` or `node_modules` package binaries so no
 * shell or `.cmd` shim is ever invoked. This wrapper delegates staged shell scripts and git
 * hooks to `shellcheck` with `shell: false`, and prints a clear diagnostic when `shellcheck`
 * is not installed locally instead of crashing the hook.
 *
 * Usage: node scripts/hooks/shellcheck.js <file...>
 */

import fs from 'node:fs';
import { spawnBinary } from '../utils/execHelper.js';

/**
 * Runs `shellcheck` on the given files.
 *
 * @param {string[]} files Staged shell script paths.
 * @param {{
 *   cwd?: string,
 *   spawn?: typeof spawnBinary,
 *   warn?: (line: string) => void,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number} Process exit code (0 when checks pass or `shellcheck` is absent locally).
 */
export function runShellcheck(
  files,
  {
    cwd = process.cwd(),
    spawn = spawnBinary,
    warn = console.warn,
    error = console.error,
  } = {},
) {
  if (files.length === 0) return 0;

  const result = spawn('shellcheck', files, { cwd, shell: false, stdio: 'inherit' });
  if (result.error) {
    const code = /** @type {NodeJS.ErrnoException} */ (result.error).code;
    if (code === 'ENOENT') {
      warn(
        `pre-commit: shellcheck is not installed locally; skipping ShellCheck on ${files.length} file${files.length === 1 ? '' : 's'}. CI will still run ShellCheck.`,
      );
      return 0;
    }
    error(`pre-commit: failed to execute shellcheck: ${result.error.message}`);
    return 1;
  }

  return typeof result.status === 'number' ? result.status : 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  process.exitCode = runShellcheck(process.argv.slice(2));
}
