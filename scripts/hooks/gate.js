/**
 * Path-gating and related-test helper for `.githooks/pre-commit` and `.githooks/pre-push`
 * (ADR 0044). Keeps the POSIX `sh` hook scripts small, portable, and ShellCheck-clean.
 *
 * Modes:
 * - `--pre-commit`: prints `skip` when no staged non-doc files exist, else `run`.
 * - `--run-related-tests`: runs `vitest related --run --passWithNoTests` on staged code files.
 * - `--pre-push`: reads git's pre-push stdin (`<localRef> <localSha> <remoteRef> <remoteSha>`),
 *   prints `skip` when all pushed changes are docs-only (or deletions only), else `run`.
 * - `--pre-push-rust`: prints `run` when the pushed diff touches `WASM_PATHS` or cannot be
 *   computed, else `skip`.
 * - `--pre-push-shell`: prints `run` when the pushed diff touches shell scripts or git hooks
 *   or cannot be computed, else `skip`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { isDocsOnlyFile, isWasmTrigger } from '../ci/ci_plan.js';
import { execBinary, resolveExecutable } from '../utils/execHelper.js';
import { isShellcheckTarget } from './shellcheck.js';
import { splitNul } from './staged.js';

export const ZERO_SHA = '0'.repeat(40);

const BASE_REF_CANDIDATES = ['origin/main', 'main', 'origin/master', 'master'];

/**
 * Runs git with an argument array and returns its stdout.
 * @param {string[]} args
 * @param {string} cwd
 * @returns {string}
 */
function runGit(args, cwd) {
  return execBinary('git', args, {
    cwd,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
}

/**
 * Whether any path in a list touches code or build-consumed docs (not docs-only Markdown).
 * @param {string[]} files POSIX paths relative to the repository root.
 * @returns {boolean}
 */
export function hasCodeFiles(files) {
  return files.some((file) => !isDocsOnlyFile(file));
}

/**
 * Whether any path in a list triggers Rust/WebAssembly verification (`WASM_PATHS`).
 * @param {string[]} files POSIX paths relative to the repository root.
 * @returns {boolean}
 */
export function hasWasmTriggerFiles(files) {
  return files.some((file) => isWasmTrigger(file));
}

/**
 * Whether any path in a list is a ShellCheck-checked shell script or git hook.
 * @param {string[]} files POSIX paths relative to the repository root.
 * @returns {boolean}
 */
export function hasShellFiles(files) {
  return files.some((file) => isShellcheckTarget(file));
}

/**
 * Filters existing staged files down to non-doc targets for `vitest related --run`.
 * @param {string[]} stagedExistingFiles
 * @returns {string[]}
 */
export function getRelatedTestTargets(stagedExistingFiles) {
  return stagedExistingFiles.filter((file) => !isDocsOnlyFile(file));
}

/**
 * Parses lines sent by git to a `pre-push` hook on stdin.
 * @param {string} stdinText
 * @returns {{ localRef: string, localSha: string, remoteRef: string, remoteSha: string }[]}
 */
export function parsePrePushRefs(stdinText) {
  const refs = [];
  for (const rawLine of stdinText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;
    refs.push({
      localRef: parts[0],
      localSha: parts[1],
      remoteRef: parts[2],
      remoteSha: parts[3],
    });
  }
  return refs;
}

/**
 * Finds the first existing base branch reference in the repository.
 * @param {string} root
 * @param {(args: string[], cwd: string) => string} git
 * @returns {string | null}
 */
function findBaseRef(root, git) {
  for (const candidate of BASE_REF_CANDIDATES) {
    try {
      git(['rev-parse', '--verify', '--quiet', candidate], root);
      return candidate;
    } catch {
      // fail-open-audit: allow -- probe the next base branch candidate when this ref does not exist
    }
  }
  return null;
}

/**
 * Decides whether `.githooks/pre-commit` should run `typecheck` and related unit tests.
 * @param {{ root: string, git?: (args: string[], cwd: string) => string }} options
 * @returns {'run' | 'skip'}
 */
export function decidePreCommit({ root, git = runGit }) {
  const allStaged = splitNul(git(['diff', '--cached', '--name-only', '-z', '--no-renames'], root));
  return hasCodeFiles(allStaged) ? 'run' : 'skip';
}

/**
 * Evaluates pushed diff ranges against a file-list predicate, failing safe to `'run'`
 * whenever a diff range cannot be computed.
 *
 * @param {{
 *   stdinText: string,
 *   root: string,
 *   git?: (args: string[], cwd: string) => string,
 *   predicate: (files: string[]) => boolean,
 * }} options
 * @returns {'run' | 'skip'}
 */
function decidePrePushWithPredicate({ stdinText, root, git = runGit, predicate }) {
  const refs = parsePrePushRefs(stdinText);

  if (refs.length === 0) {
    const baseRef = findBaseRef(root, git);
    if (!baseRef) return 'run';
    try {
      const files = splitNul(git(['diff', '--name-only', '-z', '--no-renames', `${baseRef}...HEAD`], root));
      return predicate(files) ? 'run' : 'skip';
    } catch {
      // fail-open-audit: allow -- fail safe by running pre-push checks when git diff cannot be computed
      return 'run';
    }
  }

  let baseRefCache;
  const resolveBase = () => {
    if (baseRefCache === undefined) baseRefCache = findBaseRef(root, git);
    return baseRefCache;
  };

  for (const ref of refs) {
    // Deleting a remote ref pushes no new code.
    if (ref.localSha === ZERO_SHA) continue;

    let range;
    if (ref.remoteSha !== ZERO_SHA) {
      range = `${ref.remoteSha}..${ref.localSha}`;
    } else {
      const baseRef = resolveBase();
      if (!baseRef) return 'run';
      range = `${baseRef}...${ref.localSha}`;
    }

    try {
      const files = splitNul(git(['diff', '--name-only', '-z', '--no-renames', range], root));
      if (predicate(files)) return 'run';
    } catch {
      // fail-open-audit: allow -- fail safe by running pre-push checks when git diff cannot be computed
      return 'run';
    }
  }

  return 'skip';
}

/**
 * Decides whether `.githooks/pre-push` should run heavy whole-repository checks.
 * Fails safe to `'run'` whenever a diff range cannot be computed.
 *
 * @param {{ stdinText: string, root: string, git?: (args: string[], cwd: string) => string }} options
 * @returns {'run' | 'skip'}
 */
export function decidePrePush({ stdinText, root, git = runGit }) {
  return decidePrePushWithPredicate({ stdinText, root, git, predicate: hasCodeFiles });
}

/**
 * Decides whether `.githooks/pre-push` should run `pnpm run check:rust` (`WASM_PATHS`).
 * Fails safe to `'run'` whenever a diff range cannot be computed.
 *
 * @param {{ stdinText: string, root: string, git?: (args: string[], cwd: string) => string }} options
 * @returns {'run' | 'skip'}
 */
export function decidePrePushRust({ stdinText, root, git = runGit }) {
  return decidePrePushWithPredicate({ stdinText, root, git, predicate: hasWasmTriggerFiles });
}

/**
 * Decides whether `.githooks/pre-push` should run `pnpm run check:shellcheck`.
 * Fails safe to `'run'` whenever a diff range cannot be computed.
 *
 * @param {{ stdinText: string, root: string, git?: (args: string[], cwd: string) => string }} options
 * @returns {'run' | 'skip'}
 */
export function decidePrePushShell({ stdinText, root, git = runGit }) {
  return decidePrePushWithPredicate({ stdinText, root, git, predicate: hasShellFiles });
}

/**
 * Ensures WASM artifacts exist and runs `vitest related --run --passWithNoTests` for staged code files.
 *
 * @param {{
 *   root: string,
 *   git?: (args: string[], cwd: string) => string,
 *   exec?: typeof execBinary,
 *   log?: (line: string) => void,
 * }} options
 * @returns {number}
 */
export function runRelatedTests({ root, git = runGit, exec = execBinary, log = console.log }) {
  const stagedExisting = splitNul(git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'], root));
  const targets = getRelatedTestTargets(stagedExisting);
  if (targets.length === 0) {
    log('pre-commit: no existing code files staged for related tests.');
    return 0;
  }

  const wasmScript = path.join(root, 'scripts', 'build_wasm.js');
  exec(process.execPath, [wasmScript, '--ensure'], { cwd: root, shell: false, stdio: 'inherit' });

  const [vitestExec, ...vitestLeading] = resolveExecutable('vitest', root);
  exec(vitestExec, [...vitestLeading, 'related', '--run', '--passWithNoTests', ...targets], {
    cwd: root,
    shell: false,
    stdio: 'inherit',
  });
  return 0;
}

function main() {
  const mode = process.argv[2];
  const root = runGit(['rev-parse', '--show-toplevel'], process.cwd()).trim();

  if (mode === '--pre-commit') {
    console.log(decidePreCommit({ root }));
    return;
  }

  if (mode === '--run-related-tests') {
    process.exitCode = runRelatedTests({ root });
    return;
  }

  if (mode === '--pre-push' || mode === '--pre-push-rust' || mode === '--pre-push-shell') {
    const stdinText = process.stdin.isTTY ? '' : fs.readFileSync(0, 'utf8');
    if (mode === '--pre-push') {
      console.log(decidePrePush({ stdinText, root }));
    } else if (mode === '--pre-push-rust') {
      console.log(decidePrePushRust({ stdinText, root }));
    } else {
      console.log(decidePrePushShell({ stdinText, root }));
    }
    return;
  }

  console.error(
    `Usage: node scripts/hooks/gate.js <--pre-commit|--run-related-tests|--pre-push|--pre-push-rust|--pre-push-shell>`,
  );
  process.exit(1);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  main();
}
