---
status: accepted
---

# Public Repository CI Tiers

## Context

[ADR 0050](./0050-ci-tiers-for-a-private-repository.md) introduced tiered CI execution in `.github/workflows/main.yml` and `scripts/ci/ci_plan.js` when the repository moved to private visibility with metered GitHub Actions minutes and 2-vCPU runners.

The repository has returned to public visibility under the GNU AGPL v3.0, so GitHub-hosted Linux runners are free and unmetered again and branch rulesets no longer depend on GitHub Pro. At the same time, [ADR 0044](./0044-own-git-hooks-and-staged-file-runner.md) split local git guardrails into a fast `.githooks/pre-commit` hook and a heavier `.githooks/pre-push` hook:

- `.githooks/pre-commit` runs staged-file checks (`scripts/hooks/staged.config.js`), including `scripts/git_lineage_auditor.js --staged`, plus `pnpm run typecheck` and `vitest related --run` when code files are staged (skipping typecheck and tests on docs-only commits).
- `.githooks/pre-push` runs whole-repository checks (`knip`, `knip --production --include files`, `validate:duplication`, `typecheck`) and the full `pnpm test --run` suite before non-doc pushes reach GitHub (skipping them on docs-only pushes).

Even without metered billing, running four Playwright browser projects and full-site Lighthouse audits on every draft or ready PR push slows contributor feedback without proportionate defect-detection value.

## Decision

This ADR supersedes [ADR 0050](./0050-ci-tiers-for-a-private-repository.md). The repository keeps tiered CI execution in `.github/workflows/main.yml` and `scripts/ci/ci_plan.js` for fast PR feedback on a public repository, aligned with the two-tier local git hooks in [ADR 0044](./0044-own-git-hooks-and-staged-file-runner.md):

| Run                                                              | Static checks and audit | Unit tests                                   | Build and wasm                               | E2E                                      | Lighthouse                        |
| ---------------------------------------------------------------- | ----------------------- | -------------------------------------------- | -------------------------------------------- | ---------------------------------------- | --------------------------------- |
| Draft PR                                                         | Yes                     | No (covered locally by `.githooks/pre-push`) | Yes (`wasm-reproducible` on Rust/WASM diffs) | No                                       | No                                |
| PR that only changes Markdown the build does not read            | Yes                     | No                                           | No                                           | No                                       | No                                |
| Ready PR                                                         | Yes                     | Yes (2 shards + coverage gate)               | Yes (`wasm-reproducible` on Rust/WASM diffs) | `chromium` and `chromium-csp` (2 shards) | 5 sample routes, 2 runs each      |
| Release PR (`release/` branch) or PR labelled `full-e2e`         | Yes                     | Yes (including `slow-tests`)                 | Yes                                          | All four projects                        | Every page, 3 runs each           |
| Push to `main` (after merge)                                     | Yes                     | No                                           | No                                           | No                                       | No                                |
| Weekly scheduled run on `main` (Sunday 07:00 UTC)                | Yes                     | Yes (including `slow-tests`)                 | Yes                                          | All four projects                        | Every page, 3 runs each           |
| Scheduled run when `main` has not moved since the last green run | No                      | No                                           | No                                           | No                                       | No                                |
| Manual run (`workflow_dispatch`)                                 | Yes                     | Yes                                          | Yes                                          | Chromium, or all with `full`             | Sample, or every page with `full` |

- **Static-only CI on pushes to `main`.** The `main` ruleset requires PRs to be up to date and squash-merges them, so the merged commit matches the tree PR CI verified and does not need to repeat unit tests, Rust/WASM builds, app builds, E2E, or Lighthouse. Running only `plan`, `static-validation`, and `ci` on `push` to `main` refreshes the public `CI/CD Pipeline` badge in `README.md` within minutes of every merge (with superseded `push` runs cancelled on the same ref), while `.github/workflows/deploy-verify.yml` verifies the staging preview.
- **Draft PRs skip unit tests, E2E, and Lighthouse.** Drafts cannot merge, `.githooks/pre-commit` validates staged changes with `typecheck` and related tests on commit, and `.githooks/pre-push` runs whole-repository static checks and the full `pnpm test --run` suite before non-doc pushes. Marking a PR ready triggers the full ready-PR tier (including unit tests and coverage thresholds) on the same commit.
- **Security scanning stays in-repo.** Although the repository is public again, `.github/rulesets/main.json` continues to require `CI`, `PR Title`, and `Workers Builds: qrcraftly` without `code_scanning` or `code_quality` rules. Semgrep, the in-repo secret scanner, `pnpm audit`, `pip-audit`, and Dependabot cover security scanning in `CI` unless a future ADR opts back into CodeQL, Code Quality, or OpenSSF Scorecard.

## Consequences

- Contributors get fast feedback on docs-only, draft, and ready PRs instead of waiting on full cross-browser E2E and full-site Lighthouse runs on every push.
- Contributors can iterate quickly locally with targeted Vitest runs (`pnpm exec vitest run <file>`) and `git commit --no-verify` for work-in-progress commits, while `.githooks/pre-push` and ready-PR CI enforce the full suite before merge.
- Changes that may behave differently in Firefox or WebKit (layout, media, camera, file APIs, workers) should carry the `full-e2e` label so all four Playwright projects run before merge; otherwise the weekly scheduled run on `main` catches cross-browser regressions.
