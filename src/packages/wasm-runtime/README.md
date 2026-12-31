# `wasm-runtime` (`@/packages/wasm-runtime`)

Shared TypeScript loader and ABI bridge for QRCraftly's in-house Rust WebAssembly modules (`crates/`). Enforces same-origin module loading with a per-URL compilation cache, import-free instantiation, typed memory copy helpers that free on every path, and structured `WasmModuleError` reporting.

## Entry points

- `index.ts`: `compileWasmUrl`, `compileWasmBytes`, `compileWasmFileSync`, `wasmModuleUrl`, `clearWasmCache`, `instantiateWasm`, `instantiateWasmSync`, `WasmInstance`, `WasmModuleError`, `isFatalWasmError`, `createWasmSingletonLoader`, `WasmSingletonLoader`, `checkStatus`, `resolveSameOrigin`, `ABI_VERSION`, and `WASM_STATUS`.

## Boundary rules

- Import only through `@/packages/wasm-runtime` (`index.ts`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
