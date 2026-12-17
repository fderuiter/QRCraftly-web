---
status: accepted
---

# Hardened CodeQL SAST Scanning

## Context

[ADR 0055](./0055-public-repository-ci-tiers.md) retained tiered CI execution after the repository returned to public visibility under the GNU AGPL v3.0, and kept GitHub CodeQL omitted unless a future ADR opted back in.

Without CodeQL, static security scanning in CI is limited to three QRCraftly domain rules in `semgrep.yml` (executed by `.github/workflows/main.yml`), syntactic ESLint security rules (`docs/SECURITY.md`), and regex-based workflow invariants in `tests/workflow_hardening.test.ts`. None of these perform interprocedural taint analysis across TypeScript modules or semantic data-flow analysis across GitHub Actions workflows.

Because the repository is public under the GNU AGPL v3.0, GitHub Code Scanning with CodeQL is available at no cost, and Dependabot in `.github/dependabot.yml` already tracks weekly pinned SHA updates for external GitHub Actions.

## Decision

This ADR amends [ADR 0055](./0055-public-repository-ci-tiers.md) to opt back into GitHub CodeQL static analysis on the public repository using GitHub's managed **Default CodeQL Setup**:

- **Use GitHub's Default CodeQL Setup for `javascript-typescript`, `actions`, and `rust`.** GitHub automatically runs CodeQL on pull requests to `main`, pushes to `main`, and on a regular schedule without a custom `.github/workflows/codeql.yml` workflow file. Because GitHub Code Scanning rejects SARIF uploads from advanced-setup workflow files whenever Default Setup is enabled (`CodeQL analyses from advanced configurations cannot be processed when the default setup is enabled`), no `.github/workflows/codeql.yml` workflow is committed alongside Default Setup.
- **Keep existing custom Semgrep rules active.** `.github/workflows/main.yml` and `semgrep.yml` remain unchanged so QRCraftly's domain-specific invariants (`require-isdangerousurl`, `require-safejsonldstringify`, `enforce-cleanphonenumber`) continue to be enforced alongside CodeQL.
- **Keep `code_scanning` ruleset blocking optional until baseline triage finishes.** `.github/rulesets/main.json` does not add a blocking `code_scanning` rule in the initial rollout so pre-existing baseline findings can be triaged without blocking unrelated pull requests.

## Consequences

- Pull requests and pushes to `main` receive interprocedural TypeScript, Rust, and GitHub Actions workflow security alerts in the GitHub Security Code Scanning tab and directly on pull request diffs.
- GitHub manages CodeQL query packs and runner updates automatically without conflicting duplicate SARIF uploads.
- Maintainers will triage initial baseline alerts before deciding in a future change whether to enable blocking `code_scanning` rules in `.github/rulesets/main.json`.
