/**
 * Cross-platform Node wrapper around `cargo` and `scripts/build_wasm.js --check`
 * for `scripts/hooks/staged.js`, `.githooks/pre-push`, and `pnpm run check:rust` (ADR 0044).
 *
 * Executes every command via `scripts/utils/execHelper.js` with `shell: false` and fails
 * closed with `rustup` installation instructions when `cargo` is missing locally.
 *
 * Usage:
 *   node scripts/hooks/rust.js --fmt-check
 *   node scripts/hooks/rust.js --check
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnBinary } from '../utils/execHelper.js';

const CARGO_INSTALL_HINT =
  "Install Rust via rustup (https://rustup.rs/), then run 'rustup toolchain install' inside crates/ to install the pinned toolchain and wasm32-unknown-unknown target from crates/rust-toolchain.toml.";

/**
 * Runs a single Cargo command inside `crates/`, failing closed on spawn errors.
 *
 * @param {string[]} args Cargo CLI arguments.
 * @param {{
 *   cwd?: string,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number}
 */
function runCargo(args, { cwd = process.cwd(), spawn = spawnBinary, error = console.error } = {}) {
  const cratesDir = path.join(cwd, 'crates');
  const result = spawn('cargo', args, { cwd: cratesDir, shell: false, stdio: 'inherit' });
  if (result.error) {
    const code = /** @type {NodeJS.ErrnoException} */ (result.error).code;
    if (code === 'ENOENT') {
      error(`rust: 'cargo' is not installed or not on PATH. ${CARGO_INSTALL_HINT}`);
      return 1;
    }
    error(`rust: failed to execute cargo: ${result.error.message}`);
    return 1;
  }
  return typeof result.status === 'number' ? result.status : 1;
}

/**
 * Checks Rust formatting across the workspace (`cargo fmt --all --check`).
 *
 * @param {{
 *   cwd?: string,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number}
 */
export function runRustFmtCheck(options = {}) {
  return runCargo(['fmt', '--all', '--check'], options);
}

/**
 * Runs the full CI `wasm-reproducible` check suite locally:
 * formatting, host Clippy, `wasm32-unknown-unknown` Clippy, `cargo test --locked`,
 * and `node scripts/build_wasm.js --check`.
 *
 * @param {{
 *   cwd?: string,
 *   spawn?: typeof spawnBinary,
 *   error?: (line: string) => void,
 * }} [options]
 * @returns {number}
 */
export function runRustCheck({ cwd = process.cwd(), spawn = spawnBinary, error = console.error } = {}) {
  const cargoSteps = [
    ['fmt', '--all', '--check'],
    ['clippy', '--locked', '--all-targets', '--', '-D', 'warnings'],
    ['clippy', '--locked', '--target', 'wasm32-unknown-unknown', '--', '-D', 'warnings'],
    ['test', '--locked'],
  ];

  for (const args of cargoSteps) {
    const status = runCargo(args, { cwd, spawn, error });
    if (status !== 0) return status;
  }

  const buildWasmScript = path.join(cwd, 'scripts', 'build_wasm.js');
  const wasmResult = spawn(process.execPath, [buildWasmScript, '--check'], {
    cwd,
    shell: false,
    stdio: 'inherit',
  });
  if (wasmResult.error) {
    error(`rust: failed to execute wasm:check: ${wasmResult.error.message}`);
    return 1;
  }
  return typeof wasmResult.status === 'number' ? wasmResult.status : 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  const mode = process.argv[2];
  if (mode === '--fmt-check') {
    process.exitCode = runRustFmtCheck();
  } else if (mode === '--check') {
    process.exitCode = runRustCheck();
  } else {
    console.error('Usage: node scripts/hooks/rust.js <--fmt-check|--check>');
    process.exitCode = 1;
  }
}
