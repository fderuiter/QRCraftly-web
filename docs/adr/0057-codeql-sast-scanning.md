---
status: accepted
---

# Hardened CodeQL SAST Scanning

## Context

[ADR 0055](./0055-public-repository-ci-tiers.md) retained tiered CI execution after the repository returned to public visibility under the GNU AGPL v3.0, and kept GitHub CodeQL omitted unless a future ADR opted back in.

Without CodeQL, static security scanning in CI is limited to three QRCraftly domain rules in `semgrep.yml` (executed by `.github/workflows/main.yml`), syntactic ESLint security rules (`docs/SECURITY.md`), and regex-based workflow invariants in `tests/workflow_hardening.test.ts`. None of these perform interprocedural taint analysis across TypeScript modules or semantic data-flow analysis across GitHub Actions workflows.

Because the repository is public under the GNU AGPL v3.0, GitHub Code Scanning with CodeQL is available at no cost, and Dependabot in `.github/dependabot.yml` already tracks weekly pinned SHA updates for external GitHub Actions.

## Decision

This ADR amends [ADR 0055](./0055-public-repository-ci-tiers.md) to opt back into GitHub CodeQL static analysis on the public repository:

- **Add `.github/workflows/codeql.yml` for `javascript-typescript` and `actions`.** The workflow analyzes both languages in a matrix with `fail-fast: false` and `build-mode: none`, running in parallel with `.github/workflows/main.yml` on `pull_request` to `main`, `push` to `main`, a weekly `schedule` (Monday 05:17 UTC), and `workflow_dispatch`.
- **Enforce all repository workflow hardening invariants.** `.github/workflows/codeql.yml` declares top-level `permissions: contents: read` (granting `security-events: write`, `actions: read`, and `contents: read` only at the `analyze` job level for SARIF upload), top-level `concurrency` cancelling in-progress runs only on `pull_request`, explicit job-level `timeout-minutes`, `persist-credentials: false` on `actions/checkout`, 40-character lowercase hex commit SHA pinning on every external action (`actions/checkout`, `github/codeql-action/init`, `github/codeql-action/analyze`), and zero inline `${{ ... }}` interpolation inside `run:` or `script:` blocks.
- **Keep existing custom Semgrep rules active.** `.github/workflows/main.yml` and `semgrep.yml` remain unchanged so QRCraftly's domain-specific invariants (`require-isdangerousurl`, `require-safejsonldstringify`, `enforce-cleanphonenumber`) continue to be enforced alongside CodeQL.
- **Keep `code_scanning` ruleset blocking optional until baseline triage finishes.** `.github/rulesets/main.json` does not add a blocking `code_scanning` rule in the initial rollout so pre-existing baseline findings can be triaged without blocking unrelated pull requests.
- **Defer Rust crate analysis.** Analyzing `crates/` with CodeQL requires compiled build-mode configuration and separate toolchain tuning, and remains out of scope for this ADR.

## Consequences

- Pull requests and pushes to `main` receive interprocedural TypeScript and GitHub Actions workflow security alerts in the GitHub Security Code Scanning tab and directly on pull request diffs.
- Weekly scheduled runs on `main` catch newly published CodeQL query packs even when older modules are not touched by pull requests.
- Dependabot automatically opens weekly pull requests to update the pinned `github/codeql-action` commit SHAs alongside other GitHub Actions.
- Maintainers will triage initial baseline alerts before deciding in a future change whether to enable blocking `code_scanning` rules in `.github/rulesets/main.json`.
