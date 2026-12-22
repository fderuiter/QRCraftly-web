# `core` (`qrcraftly-core`)

Shared `no_std` Rust primitives used by every WebAssembly module in QRCraftly's Rust workspace.

## Role and Library Surface

- **Crate type**: `rlib` (linked internally by all workspace `cdylib` crates; not compiled as a standalone `.wasm` binary).
- **Primitives**: GF(256) arithmetic, Reed-Solomon encoding and decoding, CRC-32 checksums, deterministic `Mulberry32` PRNG (`prng`), `no_std` IEEE-754 float math (`fmath`), ISO/IEC 18004 QR tables, and shared ABI status codes (`abi`).
- **Module allocator and ABI macro**: `qrcraftly_core::module_exports!()` provides the `wasm32` allocator, panic handler, and the shared `alloc`, `free`, and `abi_version` `extern "C"` exports consumed by `src/packages/wasm-runtime/index.ts`.

## Zero-Dependency Constraint

This crate uses plain Rust with zero third-party dependencies. The policy is enforced in pure Node.js by [`scripts/rust_no_deps_check.js`](../../scripts/rust_no_deps_check.js) during `pnpm run lint` and CI.

## Build and Test Commands

```bash
# Run unit tests for core
cargo test -p qrcraftly-core --manifest-path crates/Cargo.toml

# Verify workspace zero-dependency policy and committed .wasm hashes
node scripts/rust_no_deps_check.js
```

## Documentation

- [Workspace overview](../README.md)
- [Rust and WebAssembly guide](../../docs/RUST.md)
