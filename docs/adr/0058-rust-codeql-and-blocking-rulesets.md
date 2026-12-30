---
status: accepted
---

# Rust CodeQL Analysis and Blocking Rulesets

## Context

[ADR 0057](./0057-codeql-sast-scanning.md) enabled GitHub CodeQL in `.github/workflows/codeql.yml` for `javascript-typescript` and `actions`, while deferring two items:

1. **Rust crate analysis**: The 9 workspace crates in `crates/Cargo.toml` (`core`, `excel-parse`, `fountain-bcur`, `modem`, `optical-sim`, `prism-fec`, `qr-decode`, `qr-encode`, `selftest`) received no static security analysis from CodeQL.
2. **Merge-blocking enforcement**: `.github/rulesets/main.json` and `.github/rulesets/main-merge-queue.json` omitted a `code_scanning` rule, and `.github/workflows/codeql.yml` did not trigger on `merge_group` events. As a result, pull requests could still merge with new CodeQL alerts, and merge-queue groups would not receive CodeQL results once merge queues are enabled ([ADR 0051](./0051-merge-queue-readiness.md)).

CodeQL's Rust extractor natively supports `build-mode: none`, analyzing the workspace crates directly from `crates/Cargo.toml` without downloading external dependencies (which QRCraftly forbids under `scripts/rust_no_deps_check.js`).

## Decision

This ADR amends [ADR 0057](./0057-codeql-sast-scanning.md) to extend CodeQL coverage to the Rust workspace and adopt a phased rollout for merge-blocking `code_scanning` rulesets:

- **Add `merge_group` and `rust` to `.github/workflows/codeql.yml`.** Add `merge_group` with `types: [checks_requested]` (matching `.github/workflows/main.yml`) and add `{ language: rust, build-mode: none }` to the `analyze` job matrix alongside `javascript-typescript` and `actions` with `fail-fast: false`. Preserve all workflow hardening invariants: top-level `permissions: contents: read`, job-level `security-events: write` / `actions: read` / `contents: read`, `persist-credentials: false` on `actions/checkout`, 40-character lowercase hex SHA-pinned actions, `cancel-in-progress: ${{ github.event_name == 'pull_request' }}` (keeping `merge_group` and `push` non-cancellable while cancelling closed PR runs without starting runners), explicit job-level `timeout-minutes: 30`, and zero inline `${{ ... }}` interpolation inside `run:` or `script:` blocks.
- **Keep existing Rust and Semgrep checks active.** `.github/actions/rust-checks/action.yml` (`cargo fmt`, host and `wasm32-unknown-unknown` `cargo clippy -D warnings`, `cargo test`, `wasm:check`) and custom Semgrep rules in `semgrep.yml` remain unchanged and active.
- **Define blocking `code_scanning` ruleset thresholds.** Both `.github/rulesets/main.json` and `.github/rulesets/main-merge-queue.json` include a `code_scanning` rule for tool `CodeQL` with:
  - `security_alerts_threshold: "high_or_higher"` (blocks merges introducing high or critical security alerts), and
  - `alerts_threshold: "errors"` (blocks merges introducing error-severity code scanning alerts).
- **Gate live ruleset activation on Stage 1 baseline verification (Stage 2 graduation criteria).** Because `.github/rulesets/main.json` sets `bypass_actors: []` and GitHub does not automatically sync `.github/rulesets/*.json`, maintainers must not import the updated `.github/rulesets/main.json` in GitHub Repository Settings until:
  1. `Analyze (rust)` completes a successful baseline SARIF upload on `main` within the 30-minute job timeout.
  2. Any pre-existing baseline findings across the 9 Rust crates are reviewed and triaged in GitHub Code Scanning.
  3. A `workflow_dispatch` run of `.github/workflows/codeql.yml` dispatched by `prepare-release-pr` on a `release/vX.Y.Z` pull request uploads SARIF and satisfies the `CodeQL` check on that pull request (if GitHub requires a `pull_request` event on `refs/pull/<number>/merge`, fall back to a GitHub App token per [ADR 0054](./0054-release-prs-without-a-personal-token.md)).
  4. After importing `.github/rulesets/main.json`, the active `code_scanning` rule is confirmed via `GET /repos/fderuiter/QRCraftly-web/rules/branches/main`.

## Consequences

- Pull requests, pushes to `main`, merge-queue groups, weekly schedules, and manual dispatches run CodeQL static analysis across `javascript-typescript`, `actions`, and all 9 Rust WebAssembly crates in `crates/`.
- `tests/workflow_hardening.test.ts` and `tests/ci_tooling.test.ts` prevent accidental removal of the `merge_group` trigger, `rust` matrix entry, hardening invariants, or `code_scanning` ruleset thresholds.
- Once Stage 1 baseline verification completes and the maintainer imports `.github/rulesets/main.json`, pull requests that introduce high/critical security alerts or error-level CodeQL alerts are blocked from merging into `main` with zero bypass actors.
- Writing custom Rust CodeQL queries remains out of scope; default CodeQL Rust query packs apply.
