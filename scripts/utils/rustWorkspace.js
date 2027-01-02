/**
 * Reads the Rust workspace in crates/ (#1182) without needing Rust installed.
 * Shared by scripts/build_wasm.js and scripts/rust_no_deps_check.js.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
export const CRATES_DIR = path.join(REPO_ROOT, 'crates');
export const WASM_DIR = path.join(REPO_ROOT, 'src', 'wasm');
export const WASM_TARGET = 'wasm32-unknown-unknown';

/**
 * Modules built from `crates/` on demand instead of committed as `.wasm` binaries in git.
 * Their `.wasm.sha256` sidecars stay committed so `wasm:check` still verifies byte-for-byte
 * reproducibility.
 */
export const UNCOMMITTED_MODULES = new Set(['modem']);

/**
 * Tells whether an environment flag is enabled (anything other than empty, `0`, or `false`),
 * matching `scripts/hooks/install.js`.
 * @param {string | undefined} raw
 * @returns {boolean}
 */
function isEnvFlagSet(raw) {
  const value = (raw ?? '').trim().toLowerCase();
  return value !== '' && value !== '0' && value !== 'false';
}

/**
 * Tells whether the environment requires the uncommitted `modem.wasm` module to be built
 * (`VITE_OPTICAL_MODEM=true`, or `CI` / `WORKERS_CI` set to anything other than `0` or `false`).
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function isModemRequired(env = process.env) {
  return env.VITE_OPTICAL_MODEM === 'true' || isEnvFlagSet(env.CI) || isEnvFlagSet(env.WORKERS_CI);
}

/**
 * The `members = [...]` list of a workspace manifest.
 * @param {string} manifest
 * @returns {string[]}
 */
export function parseMembers(manifest) {
  const match = manifest.match(/^\s*members\s*=\s*\[([^\]]*)\]/m);
  if (!match) return [];
  return [...match[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
}

/**
 * The value of a `key = "value"` line inside one `[section]` of a manifest.
 * @param {string} manifest
 * @param {string} section
 * @param {string} key
 * @returns {string | null}
 */
function sectionValue(manifest, section, key) {
  const lines = manifest.split(/\r?\n/);
  let inSection = false;
  for (const line of lines) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (header) {
      inSection = header[1].trim() === section;
      continue;
    }
    if (!inSection) continue;
    const value = line.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`));
    if (value) return value[1];
  }
  return null;
}

/**
 * Every crate in the workspace.
 * @param {string} [cratesDir]
 * @returns {{ name: string, dir: string, manifest: string, isModule: boolean }[]}
 */
export function readCrates(cratesDir = CRATES_DIR) {
  const workspace = fs.readFileSync(path.join(cratesDir, 'Cargo.toml'), 'utf8');
  return parseMembers(workspace).map(member => {
    const dir = path.join(cratesDir, member);
    const manifest = fs.readFileSync(path.join(dir, 'Cargo.toml'), 'utf8');
    const rawName = sectionValue(manifest, 'package', 'name');
    const name = rawName ? rawName.replace(/^"|"$/g, '') : member;
    const crateType = sectionValue(manifest, 'lib', 'crate-type') ?? '';
    return { name, dir, manifest, isModule: crateType.includes('"cdylib"') };
  });
}

/**
 * SHA-256 of a buffer as lowercase hex.
 * @param {Buffer | Uint8Array} bytes
 * @returns {string}
 */
export function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/**
 * The sidecar line written next to each committed module, in `sha256sum` format.
 * @param {string} moduleName
 * @param {Buffer | Uint8Array} bytes
 * @returns {string}
 */
export function hashLine(moduleName, bytes) {
  return `${sha256(bytes)}  ${moduleName}.wasm\n`;
}

/**
 * Every known module in `src/wasm/`, by name (from `.wasm` binaries and `.wasm.sha256` sidecars,
 * so modules built from source on demand are still recognized before their `.wasm` is generated).
 * @param {string} [wasmDir]
 * @returns {string[]}
 */
export function committedModuleNames(wasmDir = WASM_DIR) {
  if (!fs.existsSync(wasmDir)) return [];
  const names = new Set();
  for (const file of fs.readdirSync(wasmDir)) {
    if (file.endsWith('.wasm')) names.add(file.slice(0, -'.wasm'.length));
    else if (file.endsWith('.wasm.sha256')) names.add(file.slice(0, -'.wasm.sha256'.length));
  }
  return [...names].sort();
}

/**
 * The build-time Foundry canary switch of a module: `selftest` is `FOUNDRY_SELFTEST` in the
 * environment and `__FOUNDRY_SELFTEST__` in code.
 * @param {string} moduleName
 * @returns {string}
 */
export function foundrySwitchName(moduleName) {
  return `FOUNDRY_${moduleName.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

/**
 * Modules whose Foundry canary switch defaults to `"wasm"` (Cutover / Shipped stage, ADR 0033).
 * Setting `FOUNDRY_<MODULE>=js` at build time still overrides the default for emergency rollback.
 */
export const FOUNDRY_WASM_DEFAULT_MODULES = new Set(['fountain-bcur']);

/**
 * Vite `define` entries for the Foundry canary switches (ADR 0033): one `__FOUNDRY_<MODULE>__`
 * constant per committed module. Modules in {@link FOUNDRY_WASM_DEFAULT_MODULES} default to `"wasm"`
 * unless the build sets `FOUNDRY_<MODULE>=js`; all other modules default to `"js"` unless the build
 * sets `FOUNDRY_<MODULE>=wasm`. Code picks an implementation with it, so the bundler drops the other
 * one. A switch with any other value, or one naming no module, fails the build.
 * @param {Record<string, string | undefined>} [env]
 * @param {string[]} [modules]
 * @returns {Record<string, string>}
 */
export function foundryDefines(env = process.env, modules = committedModuleNames()) {
  const switches = new Map(modules.map(name => [foundrySwitchName(name), name]));
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('FOUNDRY_') || value === undefined) continue;
    if (!switches.has(key)) {
      throw new Error(`${key} names no module in src/wasm/. Known switches: ${[...switches.keys()].join(', ') || 'none'}.`);
    }
    if (value !== 'wasm' && value !== 'js') {
      throw new Error(`${key} must be "wasm" or "js", not "${value}".`);
    }
  }
  return Object.fromEntries(
    [...switches.entries()].map(([key, name]) => {
      const defaultMode = FOUNDRY_WASM_DEFAULT_MODULES.has(name) ? 'wasm' : 'js';
      const resolved = env[key] ?? defaultMode;
      return [`__${key}__`, JSON.stringify(resolved)];
    })
  );
}
