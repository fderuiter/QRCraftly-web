import fs from 'fs';
import path from 'path';
import { execBinary } from './execHelper.js';

const defaultRepoRoot = path.join(import.meta.dirname, '../..');

/** The next step when there is no usable .git folder. */
export const FIX_NO_GIT =
  'Fix: run the check from a git clone of the repository. SKIP_GIT_VALIDATION=1 skips it, for local use only; CI must run it.';

/**
 * Builds the actionable fix hint when a CI base-branch comparison fails.
 * @param {string} targetBranch - Remote-qualified branch ref (e.g. `origin/main`)
 * @returns {string} Actionable `Fix:` message
 */
export function fixFetch(targetBranch) {
  const slash = targetBranch.indexOf('/');
  const remote = targetBranch.slice(0, slash);
  const branch = targetBranch.slice(slash + 1);
  return `Fix: run \`git fetch ${remote} ${branch}\` (or \`git fetch --unshallow\` in a shallow clone) and retry; reproduce with \`git diff --name-only ${targetBranch}...HEAD\`.`;
}

/**
 * Decodes octal and other backslash escape sequences from git output into a UTF-8 path string.
 * @param {string} filePath - Raw path token emitted by git
 * @returns {string} Decoded file path
 */
export function decodeGitPath(filePath) {
  // Strip enclosing double quotes if present
  if (filePath.startsWith('"') && filePath.endsWith('"')) {
    filePath = filePath.slice(1, -1);
  }

  // Decode backslash-escaped octal sequences and other escape sequences
  const bytes = [];
  let i = 0;
  while (i < filePath.length) {
    if (filePath[i] === '\\') {
      if (i + 1 < filePath.length) {
        const nextChar = filePath[i + 1];

        // Check for octal sequence: \[0-7]{1,3}
        if (/[0-7]/.test(nextChar)) {
          let octalStr = '';
          for (let j = 0; j < 3; j++) {
            if (i + 1 + j < filePath.length && /[0-7]/.test(filePath[i + 1 + j])) {
              octalStr += filePath[i + 1 + j];
            } else {
              break;
            }
          }

          const byteVal = parseInt(octalStr, 8);
          if (byteVal > 255) {
            // Bypass invalid octal sequence (leave as-is: push '\' and the digits)
            bytes.push('\\'.charCodeAt(0));
            for (let c = 0; c < octalStr.length; c++) {
              bytes.push(octalStr.charCodeAt(c));
            }
          } else {
            bytes.push(byteVal);
          }
          i += 1 + octalStr.length;
        } else {
          // Escaped control characters, quotes, or other characters
          if (nextChar === 'n') bytes.push(10);
          else if (nextChar === 't') bytes.push(9);
          else if (nextChar === 'r') bytes.push(13);
          else if (nextChar === 'b') bytes.push(8);
          else if (nextChar === 'f') bytes.push(12);
          else if (nextChar === 'v') bytes.push(11);
          else if (nextChar === 'a') bytes.push(7);
          else if (nextChar === '"' || nextChar === '\\' || nextChar === ' ' || nextChar === '/' || nextChar === "'") {
            bytes.push(nextChar.charCodeAt(0));
          } else {
            // Unrecognized escape: keep the backslash and the character
            bytes.push('\\'.charCodeAt(0));
            bytes.push(nextChar.charCodeAt(0));
          }
          i += 2;
        }
      } else {
        // Trailing backslash
        bytes.push('\\'.charCodeAt(0));
        i += 1;
      }
    } else {
      bytes.push(filePath.charCodeAt(i));
      i += 1;
    }
  }

  let decoded;
  try {
    const uint8Array = new Uint8Array(bytes);
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(uint8Array);
  } catch {
    // fail-open-audit: allow -- falls back to non-fatal UTF-8 decoding so non-UTF-8 git paths are still audited
    try {
      const uint8Array = new Uint8Array(bytes);
      decoded = new TextDecoder('utf-8', { fatal: false }).decode(uint8Array);
    } catch (_) {
      // fail-open-audit: allow -- falls back to raw git path string if TextDecoder fails so the path is still checked
      decoded = filePath;
    }
  }

  return decoded;
}

/**
 * Parses `git status --porcelain` output into POSIX-normalized relative file paths.
 * @param {string} stdout - Output from `git status --porcelain`
 * @returns {Set<string>} Set of normalized relative paths
 */
export function parseGitStatus(stdout) {
  const modifiedFiles = new Set();
  const lines = stdout.split(/\r?\n/);
  for (const line of lines) {
    if (line.length < 3) continue;
    let rawPath = line.substring(3).trim();

    if (rawPath.includes(' -> ')) {
      rawPath = rawPath.split(' -> ')[1].trim();
    }

    const decoded = decodeGitPath(rawPath);
    const normalized = decoded.replace(/\\/g, '/');
    modifiedFiles.add(normalized);
  }
  return modifiedFiles;
}

/**
 * Parses newline-delimited output from `git diff --name-only` into POSIX-normalized relative paths.
 * @param {string} stdout - Output from `git diff --name-only`
 * @returns {Set<string>} Set of normalized relative paths
 */
export function parseGitDiff(stdout) {
  const modifiedFiles = new Set();
  if (!stdout) return modifiedFiles;
  const lines = stdout.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const decoded = decodeGitPath(trimmed);
    const normalized = decoded.replace(/\\/g, '/');
    modifiedFiles.add(normalized);
  }
  return modifiedFiles;
}

/**
 * Parses NUL-delimited output from `git diff --cached --name-only -z` into
 * POSIX-normalized relative paths.
 * @param {string} stdout - Output from `git diff --cached --name-only -z`
 * @returns {Set<string>} Set of normalized relative paths
 */
export function parseGitDiffNul(stdout) {
  const modifiedFiles = new Set();
  if (!stdout) return modifiedFiles;
  for (const entry of stdout.split('\0')) {
    if (!entry) continue;
    modifiedFiles.add(entry.replace(/\\/g, '/'));
  }
  return modifiedFiles;
}

/**
 * Parses positional CLI arguments into POSIX-normalized relative file paths.
 * Preserves paths containing spaces or commas when they exist on disk or satisfy `isKnownPath`.
 * @param {string[]} args - CLI arguments (typically `process.argv.slice(2)`)
 * @param {{
 *   repoRoot?: string,
 *   isKnownPath?: (normalizedPath: string) => boolean,
 *   existsSync?: typeof fs.existsSync,
 * }} [options]
 * @returns {string[]} Normalized file paths
 */
export function parseArgs(args, options = {}) {
  const root = options.repoRoot || defaultRepoRoot;
  const isKnownPath = options.isKnownPath;
  const checkExists = options.existsSync || fs.existsSync;

  const files = [];
  const positionalArgs = args.filter((arg) => !arg.startsWith('-'));

  for (const arg of positionalArgs) {
    if (!arg || !arg.trim()) continue;

    const hasSpaceOrComma = /[\s,]/.test(arg);

    if (hasSpaceOrComma) {
      const normalized = arg.replace(/\\/g, '/');
      const isKnown = isKnownPath ? Boolean(isKnownPath(normalized)) : false;
      const existsOnDisk = checkExists(normalized) || checkExists(path.join(root, normalized));

      if (isKnown || existsOnDisk) {
        files.push(normalized);
        continue;
      }
    }

    const parts = arg.split(/[\s,]+/);
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed) {
        files.push(trimmed.replace(/\\/g, '/'));
      }
    }
  }
  return files;
}

/**
 * Classifies the CI environment so governance scripts consistently skip Cloudflare and
 * non-GitHub-Actions CI or explicit `SKIP_GIT_VALIDATION` runs.
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @returns {{
 *   isCloudflare: boolean,
 *   isGHA: boolean,
 *   isOtherCI: boolean,
 *   isCI: boolean,
 *   shouldSkip: boolean,
 * }}
 */
export function classifyCiEnvironment(env = process.env) {
  const isCloudflare =
    Boolean(env.CF_PAGES) ||
    Object.keys(env).some((key) => key.startsWith('CF_') || key.startsWith('CLOUDFLARE_'));
  const isGHA = Boolean(env.GITHUB_ACTIONS) || (Boolean(env.CI) && !isCloudflare && !env.SKIP_GIT_VALIDATION);
  const isOtherCI = Boolean(env.CI) && !isGHA;
  const isCI = Boolean(env.CI);
  const shouldSkip = Boolean(env.SKIP_GIT_VALIDATION) || isOtherCI;

  return { isCloudflare, isGHA, isOtherCI, isCI, shouldSkip };
}

const BASE_REF_CANDIDATES = ['origin/main', 'main', 'origin/master', 'master'];

/**
 * Finds the first existing local base branch reference in the repository.
 * @param {string} root
 * @param {typeof execBinary} customExecSync
 * @returns {string | null}
 */
function findLocalBaseRef(root, customExecSync) {
  for (const candidate of BASE_REF_CANDIDATES) {
    try {
      customExecSync('git', ['rev-parse', '--verify', '--quiet', candidate], {
        encoding: 'utf8',
        cwd: root,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return candidate;
    } catch {
      // fail-open-audit: allow -- probe the next base branch candidate when this ref does not exist
    }
  }
  return null;
}

/**
 * Diffs committed branch changes between `baseRef` and `HEAD`, failing closed on error.
 * @param {string} baseRef
 * @param {string} root
 * @param {typeof execBinary} customExecSync
 * @param {string} logPrefix
 * @param {string} scriptPath
 * @returns {Set<string> | null}
 */
function diffAgainstBaseRef(baseRef, root, customExecSync, logPrefix, scriptPath) {
  try {
    const branchStdout = customExecSync('git', ['diff', '--name-only', `${baseRef}...HEAD`], {
      encoding: 'utf8',
      cwd: root,
      shell: false,
    });
    return parseGitDiff(branchStdout);
  } catch (err) {
    console.error(`❌ ${logPrefix} Failed to diff branch against '${baseRef}'. Failed closed.`, err.message);
    console.error(
      `Fix: run \`git diff --name-only ${baseRef}...HEAD\` in the repository root and fix what it reports, or pass the changed files as arguments: node ${scriptPath} <file>...`
    );
    return null;
  }
}

/**
 * Resolves the set of modified files for fail-closed governance checks across CI, `--staged`,
 * `--branch`, explicit CLI file arguments, and local working-tree + branch diff modes.
 *
 * @param {{
 *   logPrefix: string,
 *   scriptPath: string,
 *   preferExplicitArgsInCi?: boolean,
 *   execSync?: typeof execBinary,
 *   existsSync?: typeof fs.existsSync,
 *   repoRoot?: string,
 *   env?: NodeJS.ProcessEnv,
 *   argv?: string[],
 *   isKnownPath?: (normalizedPath: string) => boolean,
 * }} options
 * @returns {
 *   | { status: 'ok', files: Set<string> }
 *   | { status: 'skip', reason: 'env' | 'no-staged-changes' | 'no-branch-changes' | 'no-local-changes' }
 *   | { status: 'error' }
 * }
 */
export function resolveChangedFiles(options) {
  const {
    logPrefix,
    scriptPath,
    preferExplicitArgsInCi = false,
    execSync: customExecSync = execBinary,
    existsSync: customExistsSync = fs.existsSync,
    repoRoot: root = defaultRepoRoot,
    env = process.env,
    argv = process.argv,
    isKnownPath,
  } = options;

  const { isCI, shouldSkip } = classifyCiEnvironment(env);

  if (shouldSkip) {
    console.log(`${logPrefix} SKIP_GIT_VALIDATION or non-GHA CI environment detected. Skipping git lineage check.`);
    return { status: 'skip', reason: 'env' };
  }

  const args = argv.slice(2);
  const explicitFiles = parseArgs(args, { repoRoot: root, isKnownPath, existsSync: customExistsSync });
  const stagedOnly = args.includes('--staged');
  const branchOnly = args.includes('--branch');

  if (explicitFiles.length > 0 && (preferExplicitArgsInCi || !isCI)) {
    console.log(`${logPrefix} Running check on ${explicitFiles.length} explicit file(s):`);
    explicitFiles.forEach((f) => console.log(`  - ${f}`));
    return { status: 'ok', files: new Set(explicitFiles) };
  }

  const gitDir = path.join(root, '.git');
  if (!customExistsSync(gitDir)) {
    console.error(`❌ ${logPrefix} Not a git repository or .git folder missing. Failed closed.`);
    console.error(FIX_NO_GIT);
    return { status: 'error' };
  }

  if (isCI) {
    console.log(`${logPrefix} CI environment detected. Resolving modified files via Git history...`);

    const targetBranch = env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : 'origin/main';
    let diffStdout = '';

    console.log(`${logPrefix} Attempting target branch comparison against: ${targetBranch}`);
    try {
      diffStdout = customExecSync('git', ['diff', '--name-only', `${targetBranch}...HEAD`], {
        encoding: 'utf8',
        cwd: root,
        shell: false,
      });
      console.log(`${logPrefix} Successfully resolved files via target branch diff.`);
    } catch (err) {
      console.warn(`${logPrefix} Initial target branch comparison failed, attempting to fetch and retry...`);
      const slashIndex = targetBranch.indexOf('/');
      if (slashIndex !== -1) {
        const remote = targetBranch.substring(0, slashIndex);
        const branch = targetBranch.substring(slashIndex + 1);
        console.log(`${logPrefix} Fetching '${branch}' from remote '${remote}' to refs/remotes/${targetBranch}...`);
        try {
          customExecSync('git', ['fetch', remote, `${branch}:refs/remotes/${targetBranch}`], {
            encoding: 'utf8',
            cwd: root,
            shell: false,
          });
          console.log(`${logPrefix} Successfully fetched target branch ref. Retrying diff...`);
          try {
            diffStdout = customExecSync('git', ['diff', '--name-only', `${targetBranch}...HEAD`], {
              encoding: 'utf8',
              cwd: root,
              shell: false,
            });
            console.log(`${logPrefix} Successfully resolved files via target branch diff after fetch.`);
          } catch (diffErr) {
            // fail-open-audit: allow -- falls back to double-dot git diff; any failure propagates to outer retryErr catch which fails closed
            console.warn(`${logPrefix} Triple-dot diff failed: ${diffErr.message}. Falling back to double-dot diff...`);
            try {
              diffStdout = customExecSync('git', ['diff', '--name-only', `${targetBranch}..HEAD`], {
                encoding: 'utf8',
                cwd: root,
                shell: false,
              });
              console.log(`${logPrefix} Successfully resolved files via double-dot diff.`);
            } catch (doubleDotErr) {
              // fail-open-audit: allow -- falls back to direct git diff; any failure propagates to outer retryErr catch which fails closed
              console.warn(`${logPrefix} Double-dot diff failed: ${doubleDotErr.message}. Falling back to direct diff...`);
              diffStdout = customExecSync('git', ['diff', '--name-only', targetBranch, 'HEAD'], {
                encoding: 'utf8',
                cwd: root,
                shell: false,
              });
              console.log(`${logPrefix} Successfully resolved files via direct diff.`);
            }
          }
        } catch (retryErr) {
          console.error(`❌ ${logPrefix} Retry comparison failed: ${retryErr.message}`);
          console.error(`❌ ${logPrefix} Failed closed in CI environment due to git comparison failure.`);
          console.error(fixFetch(targetBranch));
          return { status: 'error' };
        }
      } else {
        console.error(`❌ ${logPrefix} Target branch comparison failed and could not parse remote: ${err.message}`);
        console.error(`❌ ${logPrefix} Failed closed in CI environment due to git comparison failure.`);
        console.error(`Fix: GITHUB_BASE_REF must name a branch on a remote (origin/<branch>); got '${targetBranch}'.`);
        return { status: 'error' };
      }
    }

    return { status: 'ok', files: parseGitDiff(diffStdout) };
  }

  if (stagedOnly) {
    console.log(`${logPrefix} Checking staged files in the git index...`);
    let stdout;
    try {
      stdout = customExecSync('git', ['diff', '--cached', '--name-only', '-z'], {
        encoding: 'utf8',
        cwd: root,
        shell: false,
      });
    } catch (err) {
      console.error(`❌ ${logPrefix} Failed to query staged git files. Failed closed.`, err.message);
      console.error(
        `Fix: run \`git diff --cached --name-only\` in the repository root and fix what it reports, or pass the changed files as arguments: node ${scriptPath} <file>...`
      );
      return { status: 'error' };
    }

    const modifiedFiles = parseGitDiffNul(stdout);
    if (modifiedFiles.size === 0) {
      console.log(`${logPrefix} No staged changes detected. Skipping lineage check.`);
      return { status: 'skip', reason: 'no-staged-changes' };
    }

    return { status: 'ok', files: modifiedFiles };
  }

  if (branchOnly) {
    console.log(`${logPrefix} Checking committed branch changes against local base ref...`);
    const baseRef = findLocalBaseRef(root, customExecSync);
    if (!baseRef) {
      console.error(`❌ ${logPrefix} Failed to locate a local base branch ref (${BASE_REF_CANDIDATES.join(', ')}). Failed closed.`);
      console.error(
        `Fix: fetch or create a local base branch ref (e.g. \`git fetch origin main\`), or pass the changed files as arguments: node ${scriptPath} <file>...`
      );
      return { status: 'error' };
    }

    const modifiedFiles = diffAgainstBaseRef(baseRef, root, customExecSync, logPrefix, scriptPath);
    if (!modifiedFiles) {
      return { status: 'error' };
    }
    if (modifiedFiles.size === 0) {
      console.log(`${logPrefix} No committed branch changes detected against ${baseRef}. Skipping lineage check.`);
      return { status: 'skip', reason: 'no-branch-changes' };
    }

    return { status: 'ok', files: modifiedFiles };
  }

  console.log(`${logPrefix} No explicit file list provided. Checking local git status and committed branch changes...`);
  let stdout;
  try {
    stdout = customExecSync('git', ['status', '--porcelain'], {
      encoding: 'utf8',
      cwd: root,
      shell: false,
    });
  } catch (err) {
    console.error(`❌ ${logPrefix} Failed to query git status. Failed closed.`, err.message);
    console.error(
      `Fix: run \`git status\` in the repository root and fix what it reports, or pass the changed files as arguments: node ${scriptPath} <file>...`
    );
    return { status: 'error' };
  }

  const modifiedFiles = stdout.trim() ? parseGitStatus(stdout) : new Set();
  const baseRef = findLocalBaseRef(root, customExecSync);
  if (baseRef) {
    const branchFiles = diffAgainstBaseRef(baseRef, root, customExecSync, logPrefix, scriptPath);
    if (!branchFiles) {
      return { status: 'error' };
    }

    for (const file of branchFiles) {
      modifiedFiles.add(file);
    }
  }

  if (modifiedFiles.size === 0) {
    console.log(`${logPrefix} No uncommitted or committed branch changes detected. Skipping lineage check.`);
    return { status: 'skip', reason: 'no-local-changes' };
  }

  return { status: 'ok', files: modifiedFiles };
}
