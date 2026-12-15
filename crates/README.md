# QRCraftly Rust Workspace

This workspace holds QRCraftly's in-house Rust compute kernels compiled to WebAssembly (`wasm32-unknown-unknown`) and shipped under `src/wasm/` ([ADR 0033](../docs/adr/0033-rust-webassembly-modules.md)).

Day-to-day TypeScript and React development does not require Rust: committed `.wasm` builds live in `src/wasm/`, and every module has a committed `.wasm.sha256` sidecar verified in CI.

## Workspace Crates

| Crate                                | Type             | Role                                                                                                                                                                    |
| ------------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`core`](./core/) (`qrcraftly-core`) | `rlib`           | Shared `no_std` primitives: GF(256), Reed-Solomon, CRC-32, QR tables, ABI status codes, and the module allocator macro (`module_exports!()`).                           |
| [`excel-parse`](./excel-parse/)      | `cdylib`, `rlib` | In-house XLSX/XLS spreadsheet-to-CSV parser for Bulk CSV imports.                                                                                                       |
| [`fountain-bcur`](./fountain-bcur/)  | `cdylib`, `rlib` | Luby Transform GF(2) fountain matrix solver and BC-UR frame decoder for air-gapped transfers.                                                                           |
| [`modem`](./modem/)                  | `cdylib`, `rlib` | QRCraftly Optical colour modem, Reed-Solomon codec, fiducial search, probe analysis, and colour cross-talk kernels (built on demand; `.wasm.sha256` sidecar committed). |
| [`optical-sim`](./optical-sim/)      | `cdylib`, `rlib` | Print and camera blur/contrast simulation for the scannability check.                                                                                                   |
| [`prism-fec`](./prism-fec/)          | `cdylib`, `rlib` | Prism outer code (LT over sparse LDPC precode) for optical file transfer.                                                                                               |
| [`qr-decode`](./qr-decode/)          | `cdylib`, `rlib` | Multi-code QR decoder and tracked tile fast path (`readTracked`).                                                                                                       |
| [`qr-encode`](./qr-encode/)          | `cdylib`, `rlib` | ISO 18004 QR matrix encoder.                                                                                                                                            |
| [`selftest`](./selftest/)            | `cdylib`, `rlib` | Minimal smoke-test module validating the build pipeline and `wasm-runtime` loader.                                                                                      |

## Zero-Dependency Policy

Every crate in this workspace uses plain Rust with **zero third-party dependencies**. Crates may depend only on local `path` crates inside `crates/` (specifically `qrcraftly-core`).

This policy is enforced in pure Node.js during `pnpm run lint` and CI by [`scripts/rust_no_deps_check.js`](../scripts/rust_no_deps_check.js), which fails if:

1. Any package in [`crates/Cargo.lock`](./Cargo.lock) comes from a registry or git source outside the workspace.
2. Any crate manifest in `crates/*/Cargo.toml` declares a non-`path` dependency.
3. Any committed `src/wasm/<module>.wasm` binary does not match its `src/wasm/<module>.wasm.sha256` sidecar.

## Documentation

- [docs/RUST.md](../docs/RUST.md): Full build setup, crate-by-crate ABI exports, TypeScript loaders, measured `.wasm` sizes and budgets, and benchmark reproduction steps.
- [docs/public/INTEGRATION.md](../docs/public/INTEGRATION.md): TypeScript package APIs, worker boundaries, and integration recipes for consuming these modules from `src/packages/`.
