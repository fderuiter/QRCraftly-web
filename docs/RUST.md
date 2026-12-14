# Rust and WebAssembly

QRCraftly's compute kernels (QR encoding and decoding, transfer error correction and similar codecs) are written in plain Rust and compiled to WebAssembly. Everything else stays in TypeScript. The rules and the reasoning are in [ADR 0033](./adr/0033-rust-webassembly-modules.md).

You don't need Rust for day-to-day work: `pnpm dev`, `pnpm build` and `pnpm test` run without Rust by default using the committed WebAssembly modules in `src/wasm/`. You only need Rust to change something in `crates/` or to compile uncommitted modules such as `src/wasm/modem.wasm`, which `pnpm run wasm:ensure` builds only when `VITE_OPTICAL_MODEM=true`, in CI (`CI` or `WORKERS_CI`), or when invoked explicitly via `pnpm run wasm:ensure modem`. Every module's `.wasm.sha256` sidecar is committed in `src/wasm/`.

## Setup

1. Install [rustup](https://rustup.rs/).
2. Run any `cargo` command inside `crates/`. rustup reads `crates/rust-toolchain.toml` and installs the pinned version, the `wasm32-unknown-unknown` target, rustfmt and Clippy. In GitHub Actions, `rustup toolchain install` does the same; in clean CI containers without Rust preinstalled (such as Cloudflare Workers Builds, where `WORKERS_CI` or `CI` is set), `scripts/build_wasm.js` automatically checks `$CARGO_HOME/bin` / `~/.cargo/bin` and bootstraps `rustup` non-interactively so `crates/rust-toolchain.toml` installs the pinned toolchain.

## Commands

| Command                                                                          | What it does                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run wasm:build`                                                            | Builds every module and writes `src/wasm/<module>.wasm` and `src/wasm/<module>.wasm.sha256`.                                                                                                              |
| `pnpm run wasm:check`                                                            | Builds every module and fails if any committed file or sidecar differs. The `wasm-reproducible` CI job runs it.                                                                                           |
| `pnpm run wasm:ensure`                                                           | Ensures uncommitted modules when needed: skips `src/wasm/modem.wasm` locally by default, and builds it when `VITE_OPTICAL_MODEM=true`, in CI (`CI` or `WORKERS_CI`), or via `pnpm run wasm:ensure modem`. |
| `cargo test` (in `crates/`)                                                      | Runs the Rust unit tests on your machine.                                                                                                                                                                 |
| `cargo fmt --all` and `cargo clippy --all-targets -- -D warnings` (in `crates/`) | Format and lint, as CI does.                                                                                                                                                                              |
| `node scripts/rust_no_deps_check.js`                                             | Part of `pnpm run lint`. Fails on any crate from outside the workspace, or a committed `.wasm` that does not match its `.sha256`.                                                                         |
| `pnpm run bench:wasm`                                                            | Reports each module's size, cold start and per-call time. Add `--json <file>` to save it.                                                                                                                 |
| `pnpm run bench:qr-encode`                                                       | Times the QR encoder per encode (p50 and p95) through its TypeScript wrapper. Add `--json <file>` to save it.                                                                                             |

## Layout

```text
crates/
  Cargo.toml            workspace and release profile
  Cargo.lock            committed; lists workspace crates only
  rust-toolchain.toml   the pinned Rust version
  core/                 qrcraftly-core: GF(256), Reed-Solomon, CRC-32, the QR tables, the ABI and the module allocator
  excel-parse/          in-house Excel (XLSX, XLS) parser, loaded by src/packages/bulk-csv/lib/excelWasm.ts (30 KB gzip budget)
  fountain-bcur/        unified LT fountain matrix solver and BC-UR frame codec, loaded by src/packages/optical-transfer/lib/fountain/wasmKernel.ts (40 KB gzip budget)
  modem/                QRCraftly Optical's kernels (#1198), loaded by src/packages/optical-modem/lib/kernels.ts
  optical-sim/          the print simulation of the scannability check (#1556), loaded by src/packages/scannability/lib/opticalSimKernel.ts
  prism-fec/            Prism's outer code (#1176), loaded by src/packages/optical-transfer/lib/fec
  qr-decode/            the QR decoder (#1178), loaded by src/packages/qr-decode
  qr-encode/            the QR encoder (#1177), loaded by src/packages/qr-matrix
  selftest/             a tiny module that proves the build and the loader work
src/wasm/               committed builds and their SHA-256 sidecars
src/packages/wasm-runtime/
                        the TypeScript loader
tests/foundry/          the differential harness, the cross-engine batteries, the QR encoder
                        golden test and the benchmarks
```

## Adding a module

1. Create `crates/<name>/` with `crate-type = ["cdylib", "rlib"]` and one dependency, `qrcraftly-core = { path = "../core" }`. Copy `crates/selftest` as a starting point, AGPL header included.
2. At the crate root, add `#![cfg_attr(target_arch = "wasm32", no_std)]`, `extern crate alloc;` and `qrcraftly_core::module_exports!();` (the last two only on `wasm32`). This gives the module its allocator, panic handler and the `alloc`, `free` and `abi_version` exports.
3. Export `#[no_mangle] pub extern "C"` functions that take pointers and lengths and return a status code from `qrcraftly_core::abi`. Use integer maths and never import anything from JavaScript.
4. Add the crate to `members` in `crates/Cargo.toml`, write its unit tests, and run `pnpm run wasm:build`.
5. Load it with `compileWasmUrl` and `instantiateWasm` from `src/packages/wasm-runtime`, and use the instance's `withBytes`, `withOutput` and `fn` helpers.
6. Give the module a gzipped budget in `WASM_MODULE_BUDGETS_KB` in `scripts/check-bundle-size.js`, and list the calls worth timing in `tests/foundry/wasmBench.ts`.
7. If it replaces existing code, add a differential test with `tests/foundry/differential.ts`, a battery for the cross-engine test, its `__FOUNDRY_<MODULE>__` constant in `src/vite-env.d.ts` and a row in the [Foundry scorecard](./FOUNDRY.md).
8. Commit the crate, `crates/Cargo.lock` and both files in `src/wasm/`.

## Updating a committed module

Change the crate, run `pnpm run wasm:build`, and commit `src/wasm/`. If CI's `wasm-reproducible` job fails with `Fix: pnpm run wasm:build`, the committed file is stale or was edited by hand. To bump Rust, change `channel` in `crates/rust-toolchain.toml` in its own PR and rebuild every module.
