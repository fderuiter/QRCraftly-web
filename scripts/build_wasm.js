/**
 * Builds Rust WebAssembly modules in crates/ and writes them to src/wasm/ (#1182, ADR 0033).
 *
 *   pnpm run wasm:build   build all modules, then write src/wasm/<module>.wasm and .wasm.sha256
 *   pnpm run wasm:check   build all modules, then fail if any committed file or sidecar differs (CI job wasm-reproducible)
 *   pnpm run wasm:ensure  build uncommitted modules when requested (modem.wasm only when VITE_OPTICAL_MODEM=true, in CI, or passed explicitly)
 *
 * The toolchain comes from crates/rust-toolchain.toml. Build paths are remapped,
 * so the bytes do not depend on where the repository is checked out.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execBinary, spawnBinary } from './utils/execHelper.js';
import {
  CRATES_DIR,
  REPO_ROOT,
  UNCOMMITTED_MODULES,
  WASM_DIR,
  WASM_TARGET,
  hashLine,
  readCrates,
  sha256,
} from './utils/rustWorkspace.js';

const BOOTSTRAP_ROOT = path.join(os.tmpdir(), 'qrcraftly-rustup');
const BOOTSTRAP_CARGO_HOME = path.join(BOOTSTRAP_ROOT, 'cargo');
const BOOTSTRAP_RUSTUP_HOME = path.join(BOOTSTRAP_ROOT, 'rustup');

export const RUSTUP_VERSION = '1.29.3';
export const RUSTUP_INIT_SHA256 = Object.freeze({
  'x86_64-unknown-linux-gnu': 'b1c8cb14e30889e7e2999e6b69e62d9e9b9ffc0f4df8180564d306d9680e6c55',
  'aarch64-unknown-linux-gnu': '9f608c142e0e38a78957d0661ba1dfaf0b6fb37184cfaa4b9a0aa57af6184282',
});

const LINUX_ARCH_TARGETS = Object.freeze({
  x64: 'x86_64-unknown-linux-gnu',
  arm64: 'aarch64-unknown-linux-gnu',
});

/**
 * Maps a Node.js host platform and architecture to a supported Linux `rustup-init` target triple.
 * @param {string} [platform]
 * @param {string} [arch]
 * @returns {keyof typeof RUSTUP_INIT_SHA256}
 */
export function resolveRustupTarget(platform = process.platform, arch = process.arch) {
  if (platform !== 'linux') {
    throw new Error(
      `Unsupported platform "${platform}" for automatic rustup-init bootstrap. Install rustup manually from https://rustup.rs/.`,
    );
  }
  const target = Object.hasOwn(LINUX_ARCH_TARGETS, arch) ? LINUX_ARCH_TARGETS[arch] : null;
  if (!target) {
    throw new Error(
      `Unsupported Linux architecture "${arch}" for automatic rustup-init bootstrap. Supported architectures: ${Object.keys(LINUX_ARCH_TARGETS).join(', ')}.`,
    );
  }
  return target;
}

/**
 * Returns the pinned static.rust-lang.org download URL for `rustup-init`.
 * @param {string} target
 * @returns {string}
 */
export function rustupInitUrl(target) {
  return `https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/${target}/rustup-init`;
}

/**
 * Downloads the pinned `rustup-init` binary into an isolated temporary directory, verifies its
 * SHA-256 checksum before marking it executable, runs it, and removes the temporary directory.
 * @param {NodeJS.ProcessEnv} bootstrapEnv
 * @param {{
 *   platform?: string,
 *   arch?: string,
 *   exec?: typeof execBinary,
 *   tmpBase?: string,
 *   checksums?: Record<string, string>,
 * }} [options]
 */
export function bootstrapRustup(bootstrapEnv, options = {}) {
  const target = resolveRustupTarget(options.platform, options.arch);
  const checksums = options.checksums ?? RUSTUP_INIT_SHA256;
  const expectedHash = Object.hasOwn(checksums, target) ? checksums[target] : null;
  if (!expectedHash) {
    throw new Error(`No pinned SHA-256 checksum configured for rustup-init target "${target}".`);
  }

  const exec = options.exec ?? execBinary;
  const tmpBase = options.tmpBase ?? os.tmpdir();
  const tempDir = fs.mkdtempSync(path.join(tmpBase, 'qrcraftly-rustup-init-'));
  const installerPath = path.join(tempDir, 'rustup-init');
  const url = rustupInitUrl(target);

  try {
    exec('curl', ['--proto', '=https', '--tlsv1.2', '-sSf', url, '-o', installerPath], {
      env: bootstrapEnv,
      stdio: 'inherit',
    });
    const actualHash = sha256(fs.readFileSync(installerPath));
    if (actualHash !== expectedHash) {
      throw new Error(
        `rustup-init SHA-256 mismatch for ${target} (${RUSTUP_VERSION}): expected ${expectedHash}, got ${actualHash}.`,
      );
    }
    fs.chmodSync(installerPath, 0o700);
    exec(installerPath, ['-y', '--no-modify-path', '--profile', 'minimal', '--default-toolchain', 'none'], {
      env: bootstrapEnv,
      stdio: 'inherit',
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Checks whether `cargo` can be executed in the given environment.
 * Also returns `true` when `rustup`'s `cargo` shim is present with `--default-toolchain none`
 * (where `cargo --version` exits non-zero outside `crates/`, while `rustup --version` succeeds
 * and running `cargo` inside `crates/` resolves `crates/rust-toolchain.toml`).
 * @param {NodeJS.ProcessEnv} env
 * @returns {boolean}
 */
function hasCargo(env) {
  const cargoCheck = spawnBinary('cargo', ['--version'], { env, stdio: 'ignore' });
  if (cargoCheck.status === 0) return true;
  return !cargoCheck.error && spawnBinary('rustup', ['--version'], { env, stdio: 'ignore' }).status === 0;
}

/**
 * Builds an environment with `binDir` prepended to `PATH` and optional Cargo/Rustup homes.
 * @param {NodeJS.ProcessEnv} baseEnv
 * @param {string} cargoHome
 * @param {string} [rustupHome]
 * @returns {NodeJS.ProcessEnv}
 */
function withCargoHome(baseEnv, cargoHome, rustupHome) {
  const binDir = path.join(cargoHome, 'bin');
  const nextEnv = {
    ...baseEnv,
    CARGO_HOME: cargoHome,
    PATH: baseEnv.PATH ? `${binDir}${path.delimiter}${baseEnv.PATH}` : binDir,
  };
  if (rustupHome) nextEnv.RUSTUP_HOME = rustupHome;
  return nextEnv;
}

/**
 * Resolves an environment where `cargo` is runnable.
 * Checks `PATH`, standard Cargo home locations, and (in CI / Cloudflare Workers Builds where
 * Rust is not preinstalled) bootstraps `rustup` into `CARGO_HOME`/`RUSTUP_HOME` (or a temporary
 * directory) so `crates/rust-toolchain.toml` can install the pinned toolchain automatically.
 * @param {NodeJS.ProcessEnv} [baseEnv]
 * @param {{
 *   checkCargo?: (env: NodeJS.ProcessEnv) => boolean,
 *   bootstrap?: (env: NodeJS.ProcessEnv) => void,
 *   platform?: string,
 *   arch?: string,
 *   exec?: typeof execBinary,
 *   tmpBase?: string,
 *   checksums?: Record<string, string>,
 * }} [hooks]
 * @returns {NodeJS.ProcessEnv}
 */
export function resolveCargoEnv(baseEnv = process.env, hooks = {}) {
  const checkCargo = hooks.checkCargo ?? hasCargo;
  if (checkCargo(baseEnv)) return { ...baseEnv };

  const homeDir = os.homedir();
  const candidates = [
    baseEnv.CARGO_HOME ? { cargoHome: baseEnv.CARGO_HOME, rustupHome: baseEnv.RUSTUP_HOME } : null,
    homeDir ? { cargoHome: path.join(homeDir, '.cargo'), rustupHome: baseEnv.RUSTUP_HOME || path.join(homeDir, '.rustup') } : null,
    { cargoHome: BOOTSTRAP_CARGO_HOME, rustupHome: BOOTSTRAP_RUSTUP_HOME },
  ].filter(Boolean);

  for (const candidate of candidates) {
    const candidateEnv = withCargoHome(baseEnv, candidate.cargoHome, candidate.rustupHome);
    if (checkCargo(candidateEnv)) return candidateEnv;
  }

  if (!baseEnv.WORKERS_CI && !baseEnv.CI) {
    throw new Error('Rust toolchain (cargo) is not installed. Install rustup from https://rustup.rs/ and re-run.');
  }

  const bootstrapCargoHome = baseEnv.CARGO_HOME || BOOTSTRAP_CARGO_HOME;
  const bootstrapRustupHome = baseEnv.RUSTUP_HOME || BOOTSTRAP_RUSTUP_HOME;
  const bootstrapEnv = withCargoHome(baseEnv, bootstrapCargoHome, bootstrapRustupHome);
  if (hooks.bootstrap) {
    hooks.bootstrap(bootstrapEnv);
    return bootstrapEnv;
  }

  console.log('Cargo not found in CI environment; bootstrapping pinned rustup-init to compile WebAssembly modules...');
  bootstrapRustup(bootstrapEnv, hooks);
  return bootstrapEnv;
}

/**
 * Rust flags for a build that is the same on every machine. Passed through
 * CARGO_ENCODED_RUSTFLAGS (0x1f separated) so paths with spaces survive.
 * @param {string} [repoRoot]
 * @param {string} [cargoHome]
 * @returns {string}
 */
export function reproducibleRustFlags(repoRoot = REPO_ROOT, cargoHome = process.env.CARGO_HOME ?? '') {
  const flags = [`--remap-path-prefix=${repoRoot}=/qrcraftly`];
  if (cargoHome) flags.push(`--remap-path-prefix=${cargoHome}=/cargo`);
  return flags.join('\x1f');
}

/**
 * Whether `src/wasm/<name>.wasm` already exists on disk and matches its committed `.sha256` sidecar.
 * @param {string} name
 * @param {string} [wasmDir]
 * @returns {boolean}
 */
export function isModuleUpToDate(name, wasmDir = WASM_DIR) {
  const wasmPath = path.join(wasmDir, `${name}.wasm`);
  if (!fs.existsSync(wasmPath)) return false;
  const hashPath = `${wasmPath}.sha256`;
  if (!fs.existsSync(hashPath)) return false;
  return fs.readFileSync(hashPath, 'utf8') === hashLine(name, fs.readFileSync(wasmPath));
}

/**
 * Verifies that every freshly built module matches its committed `src/wasm/<name>.wasm.sha256` sidecar.
 * @param {Map<string, Buffer>} built
 * @param {string} [wasmDir]
 * @returns {string[]} one message per problem
 */
export function verifyBuiltAgainstSidecars(built, wasmDir = WASM_DIR) {
  const problems = [];
  for (const [name, bytes] of built) {
    const hashPath = path.join(wasmDir, `${name}.wasm.sha256`);
    if (!fs.existsSync(hashPath)) {
      problems.push(`src/wasm/${name}.wasm.sha256 is missing.`);
      continue;
    }
    const expected = fs.readFileSync(hashPath, 'utf8');
    if (expected !== hashLine(name, bytes)) {
      problems.push(
        `Built src/wasm/${name}.wasm (${sha256(bytes).slice(0, 12)}) does not match committed src/wasm/${name}.wasm.sha256.`,
      );
    }
  }
  return problems;
}

/**
 * Builds missing or stale modules and writes them only after verifying each binary against its
 * committed `.wasm.sha256` sidecar. Fails closed without writing any `.wasm` file on mismatch or
 * missing sidecar.
 * @param {string[]} [targets]
 * @param {{ wasmDir?: string, build?: (onlyNames?: string[]) => Map<string, Buffer> }} [options]
 * @returns {string[]} names of modules written
 */
export function ensureModules(targets = [...UNCOMMITTED_MODULES], options = {}) {
  const wasmDir = options.wasmDir ?? WASM_DIR;
  const build = options.build ?? buildModules;
  const missing = targets.filter(name => !isModuleUpToDate(name, wasmDir));
  if (missing.length === 0) return [];
  const built = build(missing);
  const problems = verifyBuiltAgainstSidecars(built, wasmDir);
  if (problems.length > 0) {
    throw new Error(`${problems.join('\n')}\nFix: run \`pnpm run wasm:build\` and commit the updated sidecar.`);
  }
  fs.mkdirSync(wasmDir, { recursive: true });
  const written = [];
  for (const [name, bytes] of built) {
    fs.writeFileSync(path.join(wasmDir, `${name}.wasm`), bytes);
    written.push(name);
    console.log(`Built src/wasm/${name}.wasm (${bytes.length} bytes, sha256 ${sha256(bytes).slice(0, 12)})`);
  }
  return written;
}

/**
 * Builds the requested modules (or every module in crates/ when omitted) and returns their bytes by name.
 * @param {string[]} [onlyNames]
 * @returns {Map<string, Buffer>}
 */
function buildModules(onlyNames) {
  const allModules = readCrates().filter(crate => crate.isModule);
  const modules = onlyNames && onlyNames.length > 0 ? allModules.filter(crate => onlyNames.includes(crate.name)) : allModules;
  if (onlyNames && onlyNames.length > 0 && modules.length !== onlyNames.length) {
    const known = new Set(allModules.map(crate => crate.name));
    const unknown = onlyNames.filter(name => !known.has(name));
    throw new Error(`Unknown WebAssembly module(s): ${unknown.join(', ')}.`);
  }
  const cargoEnv = resolveCargoEnv();
  const env = { ...cargoEnv, CARGO_ENCODED_RUSTFLAGS: reproducibleRustFlags(REPO_ROOT, cargoEnv.CARGO_HOME ?? '') };
  delete env.RUSTFLAGS;
  const args = ['build', '--release', '--locked', '--target', WASM_TARGET];
  for (const mod of modules) args.push('-p', mod.name);
  execBinary('cargo', args, { cwd: CRATES_DIR, env, stdio: 'inherit' });

  const outDir = path.join(CRATES_DIR, 'target', WASM_TARGET, 'release');
  const built = new Map();
  for (const mod of modules) {
    const file = path.join(outDir, `${mod.name.replace(/-/g, '_')}.wasm`);
    built.set(mod.name, fs.readFileSync(file));
  }
  return built;
}

/**
 * Compares freshly built modules with the committed files and sidecar hashes.
 * Modules in `uncommittedModules` are built on demand and not committed as `.wasm` binaries,
 * so their `.wasm` file is optional on disk while their `.wasm.sha256` sidecar is still verified.
 * @param {Map<string, Buffer>} built
 * @param {string} [wasmDir]
 * @param {Set<string>} [uncommittedModules]
 * @returns {string[]} one message per problem
 */
export function compareWithCommitted(built, wasmDir = WASM_DIR, uncommittedModules = UNCOMMITTED_MODULES) {
  const problems = [];
  for (const [name, bytes] of built) {
    const wasmPath = path.join(wasmDir, `${name}.wasm`);
    const hashPath = `${wasmPath}.sha256`;
    const isUncommitted = uncommittedModules.has(name);
    if (!fs.existsSync(wasmPath)) {
      if (!isUncommitted) {
        problems.push(`src/wasm/${name}.wasm is missing.`);
        continue;
      }
    } else {
      const committed = fs.readFileSync(wasmPath);
      if (!committed.equals(bytes)) {
        problems.push(
          `src/wasm/${name}.wasm differs from a fresh build (committed ${sha256(committed).slice(0, 12)}, built ${sha256(bytes).slice(0, 12)}).`
        );
      }
    }
    if (!fs.existsSync(hashPath) || fs.readFileSync(hashPath, 'utf8') !== hashLine(name, bytes)) {
      problems.push(`src/wasm/${name}.wasm.sha256 does not match a fresh build.`);
    }
  }
  if (fs.existsSync(wasmDir)) {
    for (const file of fs.readdirSync(wasmDir)) {
      const name = file.replace(/\.wasm(\.sha256)?$/, '');
      if (file.endsWith('.wasm') || file.endsWith('.wasm.sha256')) {
        if (!built.has(name)) problems.push(`src/wasm/${file} has no crate in crates/.`);
      }
    }
  }
  return problems;
}

/**
 * Resolves the module targets for `pnpm run wasm:ensure`.
 * Explicit positional targets are always respected. When no positional targets are given,
 * `modem` is skipped locally unless `VITE_OPTICAL_MODEM=true`, `CI`, or `WORKERS_CI` is set,
 * keeping default local `pnpm dev`, `pnpm build`, and `pnpm test` runs zero-Rust.
 * @param {string[]} [positional]
 * @param {NodeJS.ProcessEnv} [env]
 * @param {Set<string>} [uncommittedModules]
 * @returns {string[]}
 */
export function resolveEnsureTargets(positional = [], env = process.env, uncommittedModules = UNCOMMITTED_MODULES) {
  if (positional.length > 0) return [...positional];
  const includeModem = env.VITE_OPTICAL_MODEM === 'true' || Boolean(env.CI) || Boolean(env.WORKERS_CI);
  return [...uncommittedModules].filter(name => name !== 'modem' || includeModem);
}

function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const ensure = args.includes('--ensure');
  const positional = args.filter(arg => !arg.startsWith('--'));

  if (ensure) {
    const targets = resolveEnsureTargets(positional);
    try {
      ensureModules(targets);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      for (const line of message.split(/\r?\n/)) console.error(`✖ ${line}`);
      process.exit(1);
    }
    return;
  }

  const built = buildModules();

  if (check) {
    const problems = compareWithCommitted(built);
    if (problems.length > 0) {
      for (const problem of problems) console.error(`✖ ${problem}`);
      console.error('Fix: pnpm run wasm:build, then commit src/wasm/.');
      process.exit(1);
    }
    console.log(`✅ ${built.size} WebAssembly module(s) rebuild byte-for-byte.`);
    return;
  }

  fs.mkdirSync(WASM_DIR, { recursive: true });
  for (const [name, bytes] of built) {
    fs.writeFileSync(path.join(WASM_DIR, `${name}.wasm`), bytes);
    fs.writeFileSync(path.join(WASM_DIR, `${name}.wasm.sha256`), hashLine(name, bytes), 'utf8');
    console.log(`Wrote src/wasm/${name}.wasm (${bytes.length} bytes, sha256 ${sha256(bytes).slice(0, 12)})`);
  }
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  main();
}
