import { execFileSync, execSync, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const WINDOWS_CMD_EXECUTABLES = new Set(['npx', 'npm', 'pnpm', 'yarn', 'tsc', 'wrangler', 'eslint', 'knip', 'prettier']);
const PACKAGE_BY_BIN = new Map([['tsc', 'typescript']]);
let cachedBash = null;

/**
 * Resolves the executable name for the current platform.
 * On Windows, npm/pnpm/npx binaries require .cmd extension.
 *
 * @param {string} command - Command name (e.g. 'npx', 'pnpm')
 * @returns {string} Platform-resolved command name
 */
export function resolveCommand(command) {
  // path-invariance: allow -- this helper is where platform differences live
  if (process.platform === 'win32') {
    if (WINDOWS_CMD_EXECUTABLES.has(command)) {
      return `${command}.cmd`;
    }
  }
  return command;
}

/**
 * Executes a binary file synchronously with platform resolution and UTF-8 output normalization.
 *
 * @param {string} file - Binary/command name or path
 * @param {string[]} [args=[]] - Arguments array
 * @param {import('child_process').ExecFileSyncOptions} [options={}] - Node child_process options
 * @returns {string} Normalized standard output with LF line endings
 */
export function execBinary(file, args = [], options = {}) {
  const resolved = resolveCommand(file);
  // path-invariance: allow -- this helper is where platform differences live
  const isWin = process.platform === 'win32';
  const opts = {
    encoding: 'utf8',
    shell: isWin,
    ...options,
  };

  const output = execFileSync(resolved, args, opts);
  return typeof output === 'string' ? output.replace(/\r\n/g, '\n') : output;
}

/**
 * Runs a binary synchronously and returns its exit status instead of throwing, for
 * interactive tools that inherit the terminal (`stdio: 'inherit'`).
 *
 * @param {string} file - Binary/command name or path
 * @param {string[]} [args=[]] - Arguments array
 * @param {import('child_process').SpawnSyncOptions} [options={}] - Node child_process options
 * @returns {import('child_process').SpawnSyncReturns<string | Buffer>} The spawn result
 */
export function spawnBinary(file, args = [], options = {}) {
  return spawnSync(resolveCommand(file), args, options);
}

/**
 * Runs a binary without blocking and collects its stdout and stderr, interleaved as they
 * arrive, so several commands can run at once and each prints as one block afterwards.
 *
 * On Windows, commands that resolve to a `.cmd` shim (those in `WINDOWS_CMD_EXECUTABLES`)
 * default to `shell: true` so Node can launch them; all other commands default to
 * `shell: false`. When invoking a `.cmd` shim with the default shell, Node concatenates
 * `args` without escaping, so callers must not pass untrusted, space-containing, or
 * shell-metacharacter arguments.
 *
 * @param {string} file - Binary/command name or path
 * @param {string[]} [args=[]] - Arguments array
 * @param {import('child_process').SpawnOptions} [options={}] - Node child_process options
 * @returns {Promise<{ status: number, output: string }>} Exit status (1 when it could not start) and output
 */
export function runBinary(file, args = [], options = {}) {
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      resolve({ status, output: output.replace(/\r\n/g, '\n') });
    };
    const resolved = resolveCommand(file);
    const child = spawn(resolved, args, {
      shell: resolved !== file,
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (chunk) => (output += chunk));
    child.stderr?.on('data', (chunk) => (output += chunk));
    child.on('error', (err) => {
      output += `${err.message}\n`;
      finish(1);
    });
    child.on('close', (code) => finish(code ?? 1));
  });
}

/**
 * Turns a command's first entry into an executable and its leading arguments:
 * `node` is this Node binary, anything else is a package's Node `bin` script.
 *
 * @param {string} name
 * @param {string} root Repository root.
 * @returns {string[]}
 */
export function resolveExecutable(name, root) {
  if (name === 'node') return [process.execPath];
  const packageName = PACKAGE_BY_BIN.get(name) ?? name;
  const manifestPath = path.join(root, 'node_modules', packageName, 'package.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Cannot find the '${packageName}' package in node_modules. Run 'pnpm install'.`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.[name];
  if (typeof bin !== 'string') {
    throw new Error(`The '${packageName}' package has no '${name}' bin script.`);
  }
  return [process.execPath, path.join(root, 'node_modules', packageName, bin)];
}

/**
 * Resolves the bash executable for the current platform with caching.
 *
 * @returns {string} Bash executable command or path
 */
export function resolveBash() {
  if (cachedBash) {
    return cachedBash;
  }

  // Check PATH first
  try {
    execSync('bash --version', { stdio: 'ignore' });
    cachedBash = 'bash';
    return 'bash';
  } catch {
    // bash is not on PATH; fall through to platform-specific locations below.
  }

  // path-invariance: allow -- this helper is where platform differences live
  if (process.platform === 'win32') {
    const sysDrive = process.env.SystemDrive || '';
    const progFiles = process.env.ProgramFiles || (sysDrive ? `${sysDrive}\\Program Files` : '');
    const progFilesX86 = process.env['ProgramFiles(x86)'] || (sysDrive ? `${sysDrive}\\Program Files (x86)` : '');
    const localAppData = process.env.LOCALAPPDATA || '';

    const fsCandidates = [
      progFiles ? `${progFiles}\\Git\\bin\\bash.exe` : '',
      progFiles ? `${progFiles}\\Git\\usr\\bin\\bash.exe` : '',
      progFilesX86 ? `${progFilesX86}\\Git\\bin\\bash.exe` : '',
      localAppData ? `${localAppData}\\Programs\\Git\\bin\\bash.exe` : '',
    ].filter(Boolean);

    for (const candidate of fsCandidates) {
      if (fs.existsSync(candidate)) {
        cachedBash = candidate.includes(' ') ? `"${candidate}"` : candidate;
        return cachedBash;
      }
    }
  }

  cachedBash = 'bash';
  return 'bash';
}
