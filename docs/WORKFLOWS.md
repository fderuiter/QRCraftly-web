# Git Workflows and Deployment Lifecycle

This document outlines the standard Git branching strategy, contribution workflows, quality gates, and edge deployment lifecycle for QRCraftly.

---

## 1. Branch Hierarchy and Topology

QRCraftly is **trunk-based**. `main` is the trunk (see [ADR 0020](./adr/0020-trunk-based-releases-on-main.md)), and `production` is the weekly release branch fast-forwarded by the `Release` workflow (see [ADR 0053](./adr/0053-weekly-production-deploys.md)):

```
[ feat/*, fix/*, agent/*, claude/*, release/* ]
             │
             ▼ (Pull Request, squash merge, CI + PR Title required; Workers Builds advisory)
          [ main ]  (Trunk and Staging Preview)
             │      └── Deploys to: https://main-qrcraftly.fpderuiter.workers.dev/
             │
             ▼ (Weekly Release PR merged → Release workflow fast-forwards `production`)
       [ production ]  (Production Branch — never pushed by hand)
                       └── Deploys to: https://qrcraftly.fpderuiter.workers.dev/
                                       https://qrcraftly.com
```

### `main`

- **Role**: The trunk. Default branch for clones, forks and new PRs.
- **Edge Deployment**: Every push is deployed by Cloudflare Workers Builds to the **Staging Preview** at `https://main-qrcraftly.fpderuiter.workers.dev/` (verified by `Verify Staging Deployment`). Changes reach production with the next weekly release when the `Release` workflow fast-forwards `production` ([ADR 0053](./adr/0053-weekly-production-deploys.md)).
- **Invariants**: Changes land only through squash-merged, up-to-date pull requests that pass the `CI` and `PR Title` checks (`Workers Builds: qrcraftly` runs as an advisory preview check on in-repo branches; see [ADR 0056](./adr/0056-advisory-workers-builds-check.md)). Direct pushes and force pushes are blocked.

### `production`

- **Role**: The weekly production deployment branch ([ADR 0053](./adr/0053-weekly-production-deploys.md)).
- **Edge Deployment**: Every fast-forward by the `Release` workflow is deployed by Cloudflare Workers Builds to the **Production Environment** at `https://qrcraftly.fpderuiter.workers.dev/` and `https://qrcraftly.com`.
- **Invariants**: Only the `Release` workflow moves `production` (fast-forward only, after a `chore(release)` PR merges into `main`). Never push `production` by hand; force pushes and deletion are blocked.

---

## 2. Semantic Branch Naming Taxonomy

All working branches created by human developers or autonomous AI agents must adhere to the following naming convention:

| Prefix      | Category      | Purpose                                                  | Example                            |
| ----------- | ------------- | -------------------------------------------------------- | ---------------------------------- |
| `feat/`     | Feature       | New user-facing capability or generator option           | `feat/vcard-notes-field`           |
| `fix/`      | Bugfix        | Defect remediation or error recovery                     | `fix/scannability-contrast-check`  |
| `docs/`     | Documentation | Architecture records (ADRs), guides, or glossary updates | `docs/workflow-standardization`    |
| `refactor/` | Refactoring   | Code restructuring preserving existing behavior          | `refactor/pure-service-signal-bus` |
| `chore/`    | Maintenance   | Tooling, dependency updates, or CI pipeline tweaks       | `chore/update-wrangler-assets`     |
| `agent/`    | Agent Tasks   | Scoped autonomous tasks initiated by AI agents           | `agent/harden-worker-watchdog`     |
| `claude/`   | Agent Tasks   | The branch a Claude session is given; keep its name      | `claude/scanner-retry-a1b2c3`      |

---

## 3. Contributor & Agent Workflow (Step-by-Step)

### Step 1: Create Branch from `main`

```bash
git checkout main
git pull origin main
git checkout -b feat/my-new-feature
```

### Step 2: Implement Changes with Local Quality Gates

Ensure pre-commit hooks and local audits pass before committing:

```bash
# Format and lint
pnpm run format:classes
pnpm run lint

# Run unit tests
pnpm test

# Run e2e tests (if modifying UI or interaction flows)
pnpm run test:e2e
```

### Step 3: Open Pull Request Targeting `main`

Push your branch to GitHub and open a pull request targeting the **`main`** branch. The PR title must be a [Conventional Commit](https://www.conventionalcommits.org/) (for example `fix(scanner): handle empty frames`), because it becomes the squashed commit subject that the changelog and version bump are built from. The `PR Title` check enforces this.

### Step 4: Automated CI Quality Gate Validation

GitHub Actions runs the `CI/CD Pipeline` workflow (`.github/workflows/main.yml`) on the PR. How much it runs depends on the PR ([ADR 0055](adr/0055-public-repository-ci-tiers.md), `scripts/ci/ci_plan.js`):

| PR state                                    | What runs                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Draft                                       | Static validation (including dependency audits), build, and WASM checks when Rust/WASM files change.    |
| Only Markdown the build does not read       | Static validation and `CI` gate only (skips unit tests, WASM checks, build, E2E and Lighthouse).        |
| Ready for review                            | Everything, with 2-shard Chromium E2E, 5-route Lighthouse (3 runs), and WASM checks on Rust/WASM diffs. |
| Labelled `full-e2e`, or a `release/` branch | Everything, with E2E in Chromium (2 shards), Firefox and WebKit, and Lighthouse on every page (3 runs). |

`docs/public/` and `docs/SECURITY.md` are compiled into the `/security` page, so a change there counts as code. Pushes to `main` run a static-only tier (`plan`, `static-validation`, and `ci`) to refresh the `README.md` CI badge within minutes of every merge without repeating unit tests, builds, E2E, or Lighthouse. The full tier runs weekly on Sunday on `main` (skipped when `main` has not moved since the last green scheduled run), and a red scheduled run opens an issue (`scripts/ci/nightly_issue.js`).

The jobs:

1. `plan`: decides the tier above (including whether `dependency-review`, `wasm-reproducible` and `slow-tests` apply). Every other job sets itself up with the shared `.github/actions/setup` action: Node.js 22.22.2 (from `.nvmrc`; `package.json` `engines` requires `^22.22.2 || >=24.15.0`) and pnpm 11.1.3.
2. `static-validation`: Storage privacy AST audit, UI catalog checks, markdown audit, TypeScript compiler (`tsc --noEmit`), package boundaries (`scripts/check_boundaries.js`), ESLint, Knip, contrast checks, Prettier, code duplication check, ShellCheck, secret scanner, and Semgrep (with a single `pip install --require-hashes -r requirements.txt`), followed at the end by Node (`pnpm audit --audit-level=high`) and Python (`pip-audit`) dependency audits using `continue-on-error` plus a final failure gate so a newly published upstream advisory never hides static check results.
3. `dependency-review`: on pull requests targeting `main`, runs `actions/dependency-review-action` with read-only permissions to block newly introduced moderate+ advisories and licenses incompatible with GNU AGPL v3.0, writing results to the job summary.
4. `test-shard`: Vitest unit tests split into two shards that run in parallel. Each shard writes a blob report with its coverage; the final `ci` gate merges them and checks the coverage thresholds (`scripts/ci/coverage_thresholds.json`: global floors plus one set per layer, for logic, components, hooks and pages) once, on the whole suite, without spinning up a separate merge runner. A failing shard names its failing test in its own log and as a PR annotation. `scripts/ci/coverage_summary.js` writes the totals, each layer against its floors, and on pull requests each changed file's uncovered lines, to the run's summary page. No test in the shards may set a timeout above 30 s.
   - `slow-tests`: the tests that take 5 s or more (`*.slow.test.ts`, the optical modem's torn-capture, tracking, acquisition and edge-probe sets, the modem differential test in `tests/foundry/` and the colour transfer simulation) and the benchmarks (`*.bench.ts`, which print numbers and never fail on time), with `pnpm run test:slow` (`vitest.slow.config.ts`, #1608). They run weekly, on the full tier and on a ready PR that touches the code they cover (`SLOW_TEST_PATHS` in `scripts/ci/ci_plan.js`). `tests/test_projects.test.ts` fails if a test file belongs to no Vitest project or to two.
5. `build`: Production build verification, the gzipped bundle size budget (`scripts/check-bundle-size.js`) and the checks on the built site (`pnpm run test:build`, `tests/build-output/`). Uploads `dist` and `src/wasm/modem.wasm` as short-lived (1-day) artifacts for downstream jobs.
6. `wasm-reproducible`: `cargo fmt`, Clippy and the Rust tests, then rebuilds the WebAssembly modules and checks they match the committed `src/wasm/*.wasm` files. Runs on the full tier and on PRs touching Rust/WASM/build-script paths (`WASM_PATHS` in `scripts/ci/ci_plan.js`).
7. `lighthouse`: Lighthouse CI audits of the pre-rendered pages in that `dist` (performance at least 0.9). A ready PR audits 5 representative routes × 3 runs (`SAMPLE_ROUTES` in `scripts/ci/lighthouse_sample.js`); the weekly full tier audits every page × 3 runs (using an odd run count so `median-run` computes a true median).
8. `e2e`: Downloads the `build` job's `dist` and `modem.wasm` artifacts (no Rust install or second build) and runs Playwright (`workers: 2` on CI) against `vite preview`. Ready PRs split Chromium (`chromium` and `chromium-csp`) into 2 parallel shards (`--shard=1/2`, `--shard=2/2`), and the full tier adds `firefox` and `webkit` jobs (#1662). Chromium shard 1 also runs `pnpm run test:e2e:dev`, which checks that the Vite development server hydrates without runtime errors. A failed job uploads its traces as `playwright-test-results-<browser>-<shard>-of-<total>`. The job runs on `ubuntu-24.04`, not `ubuntu-latest`: on the ubuntu-26.04 image Playwright's WebKit build reads none of the generated codes (#1662). `update-snapshots.yml` uses the same image so the visual baselines match.
9. `ci`: the aggregate **`CI`** check, and the check the `main` ruleset requires. Using `scripts/ci/ci_gate.js`, it verifies that `plan` succeeded and that every job scheduled by the plan finished with `success` (unexpectedly skipped planned work fails the gate, while intentional skips pass). When `unit_tests` is enabled, `ci` verifies both Vitest shard reports arrived, merges them, enforces coverage thresholds, verifies the merged coverage output exists, and writes the coverage summary.

#### Refreshing visual baselines

The screenshots in `e2e/visual-regression.spec.ts-snapshots/` must come from a CI runner, because fonts and rendering differ on every other machine. When a change moves the layout on purpose, add the `update-snapshots` label to the pull request (or run **Update Visual Baselines** by hand on the branch). The `update-snapshots.yml` workflow splits execution across two isolated jobs pinned to the same source commit SHA (`github.event.pull_request.head.sha || github.sha`): a read-only `generate` job (`contents: read` on `ubuntu-24.04`) builds the app, runs only the visual spec with `--update-snapshots` for Chromium, Firefox and WebKit without any write token, and uploads changed `.png` baselines (plus a `deleted-snapshots.txt` manifest when baselines are removed) as a short-lived artifact; a separate privileged `publish` job (`contents: write`, `pull-requests: write`) checks out that exact source commit on a clean runner without executing branch scripts, downloads the artifact into an isolated staging directory, validates the `e2e` parent directory and creates `e2e/visual-regression.spec.ts-snapshots` when absent (still rejecting symlinks and non-directories), verifies each PNG is a regular non-symlink `.png` with a valid PNG header targeting an absent or regular non-symlink destination (copied with `cp -T`) and each deletion entry is a valid snapshot basename, applies the updates and removals, commits only `e2e/visual-regression.spec.ts-snapshots` with `core.hooksPath=/dev/null`, verifies `HEAD` descends from the pinned source SHA, pushes `HEAD:refs/heads/$BRANCH` with an explicit `--force-with-lease=refs/heads/$BRANCH:$SOURCE_SHA` expected-tip lease and a one-shot `extraheader` credential (leaving the remote unchanged if the branch advanced, was reset, or was deleted), and removes the `update-snapshots` label on pull requests even if `generate` fails. GitHub holds the CI runs for that bot commit until a maintainer approves them on the PR's Checks tab. Add `full-e2e` before the `update-snapshots` label, because CI reads the labels from the push event, so that Firefox and WebKit are checked before the merge.

#### Refreshing README assets

The README screenshots in `docs/assets/screenshots/` and `docs/assets/social-preview.png` come from `scripts/capture_readme_assets.ts`, which serves the build with Vite's preview server and drives it with Playwright's Chromium in light and dark. Run `pnpm build` and `pnpm run readme:capture` locally, or run **README Assets** by hand on a branch (`Actions → README Assets → Run workflow`) to retake them on a CI runner. The `readme-assets.yml` workflow installs only Chromium, runs no tests, re-runs `scripts/readme_audit.js` and commits what changed, with the same token handling as Update Visual Baselines. `pnpm run docs:lint` runs `scripts/readme_audit.js` in every CI tier through `pnpm run lint`.

### Step 5: Ephemeral Branch Preview Verification

Cloudflare Workers Builds automatically detects the PR branch and deploys an ephemeral preview to:
$$\text{https://<branch-name>-qrcraftly.fpderuiter.workers.dev/}$$
Reviewers and agents can verify changes live in an edge environment before approval.

### Step 6: Merge into `main`

Once `CI` and `PR Title` pass and reviews are complete (with `Workers Builds: qrcraftly` available as an advisory preview check on in-repo branches), merge with **Squash and merge**. Cloudflare builds the merge as the staging preview, `https://main-qrcraftly.fpderuiter.workers.dev/`; it reaches production with the next weekly release ([ADR 0053](adr/0053-weekly-production-deploys.md)). The `Verify Staging Deployment` workflow (`.github/workflows/deploy-verify.yml`, which runs on every push to `main`) is the post-merge deployment check. On pushes to `main`, `CI/CD Pipeline` runs only the static-only tier (`plan`, `static-validation`, and `ci`) to refresh the `README.md` CI badge; the ruleset already requires PRs to be up to date, so heavy unit, build, E2E, and Lighthouse jobs do not repeat on the squashed commit. The workflow waits up to 15 minutes for `/version.json` on the staging URL to report the merged commit (`scripts/ci/wait_for_deploy.sh`). If staging does not pick the commit up, the job fails with an error annotation and prints the last response's HTTP status, its caching and routing headers (`cf-cache-status`, `age`, `date`, `server`, `cf-ray`, `content-type`, `cache-control`, `location`) and the start of its body. Once staging serves the commit, the job tests it. It runs the E2E tests tagged `@prod` against the deployed site: the page loads, every page sends the security headers, the CSP holds, an SVG downloads under the CSP, and file transfers complete in both outer codes (#1228). Tag a test `@prod` only when it is read-only and needs nothing but the site itself.

---

## 4. Releases, Rollback and Environments

Releases, versioning, tags, environments and rollback are documented in one place: [RELEASING.md](../RELEASING.md). In short:

1. `pnpm run release:prepare` opens a `release/vX.Y.Z` branch with the version bump and changelog. Open it as a PR into `main`.
2. Merging that PR makes the `Release` workflow tag `vX.Y.Z` and fast-forward the `production` branch to it, which is what deploys production. It then smoke tests production and publishes the GitHub Release.
3. To roll back, roll back the Cloudflare deployment, then fix forward with a PR.

The unified `Release` workflow (`.github/workflows/release.yml`) supports three modes:

- **Preview (`mode=preview`, Mondays 08:00 UTC + manual):** runs `pnpm run release:dry-run` (`scripts/ci/release_preview.sh`) with `contents: read` and writes the next version, whether a release is due, and the changelog to the run summary without modifying files or opening PRs.
- **Weekly (`mode=weekly`, Tuesdays 10:00 UTC + manual):** checks for releasable commits since the last tag, runs the pre-release CI quality gate (`verify`), opens or updates the `release/vX.Y.Z` pull request with the built-in `GITHUB_TOKEN`, then starts `CI` (full tier) and `PR Title` on the release branch with `workflow_dispatch`, since that token's PRs start no `pull_request` runs ([ADR 0054](adr/0054-release-prs-without-a-personal-token.md)).
- **Publish (`mode=publish`, pushes to `main` touching `package.json` + manual):** tags `vX.Y.Z`, fast-forwards `production`, attests the release archive, smoke tests production, and publishes the GitHub Release. See [RELEASING.md](../RELEASING.md).

| Environment    | Branch       | Active Domain                                                          | Access & Indexing                       |
| -------------- | ------------ | ---------------------------------------------------------------------- | --------------------------------------- |
| **Production** | `production` | `https://qrcraftly.fpderuiter.workers.dev`<br/>`https://qrcraftly.com` | Public; only `qrcraftly.com` is indexed |
| **Staging**    | `main`       | `https://main-qrcraftly.fpderuiter.workers.dev`                        | Preview, `X-Robots-Tag: noindex`        |
| **PR Preview** | `<branch>`   | `https://<branch>-qrcraftly.fpderuiter.workers.dev`                    | Ephemeral, `X-Robots-Tag: noindex`      |

---

## 5. Workflow Reference

Every file in `.github/workflows/`, what starts it and what it does. Scheduled times are UTC.

| Workflow (file)                                       | Runs on                                                                                                                                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CI/CD Pipeline` (`main.yml`)                         | PRs into `main` (including `closed` to cancel in-flight runs), pushes to `main` (static-only), merge-queue groups, Sundays 07:00, manual | The quality gate in [Step 4](#step-4-automated-ci-quality-gate-validation); reports the required `CI` check. Pushes to `main` run only `plan`, `static-validation`, and `ci` to refresh the `README.md` badge without repeating heavy jobs. Concurrency groups are isolated per event type and PR number (or ref for non-PR events), so closing a PR or pushing a newer commit cancels only superseded `pull_request` runs for that PR or superseded `push` runs on `main` without cancelling post-merge `push`, `merge_group`, `schedule`, or `workflow_dispatch` runs; `merge_group`, `schedule`, and `workflow_dispatch` runs are non-cancellable. |
| `PR Title` (`pr-title.yml`)                           | PR opened, edited, reopened, pushed or closed; merge-queue groups; dispatched by the weekly Release run                                  | Requires a Conventional Commits title, because the title becomes the squash commit on `main`. Required check; closing a PR cancels in-flight PR runs without starting a runner while `merge_group` and `workflow_dispatch` runs remain non-cancellable.                                                                                                                                                                                                                                                                                                                                                                                               |
| `Verify Staging Deployment` (`deploy-verify.yml`)     | Every push to `main`, manual                                                                                                             | Waits for the `main` preview (staging) to serve the merged commit, then runs the `@prod` E2E tests against it ([Step 6](#step-6-merge-into-main)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Release` (`release.yml`)                             | Push to `main` (`package.json`), Mon 08:00, Tue 10:00, manual                                                                            | Unified release workflow: `preview` (read-only summary), `weekly` (pre-release gate + `release/vX.Y.Z` PR, then dispatches its required checks), and `publish` (tag, move `production`, smoke test, publish GitHub Release).                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Update Visual Baselines` (`update-snapshots.yml`)    | `update-snapshots` label on a PR (plus `closed` to cancel in-flight in-repo runs), manual on a branch                                    | Regenerates the visual-regression screenshots on a CI runner and commits them ([Refreshing visual baselines](#refreshing-visual-baselines)). Unrelated labels and fork PRs enter isolated no-op concurrency groups so they never cancel active baseline builds.                                                                                                                                                                                                                                                                                                                                                                                       |
| `README Assets` (`readme-assets.yml`)                 | Manual on a branch                                                                                                                       | Retakes the README screenshots and social preview on a CI runner and commits them ([Refreshing README assets](#refreshing-readme-assets)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Scanner Benchmark` (`scanner-bench.yml`)             | Manual (optionally against a second ref)                                                                                                 | Runs `pnpm run bench:scanner` and reports decode rate and time per frame. A report, never a gate ([SCALING.md](public/SCALING.md)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Artifact & Branch Cleanup` (`cleanup.yml`)           | Sundays 02:00, manual                                                                                                                    | Deletes merged branches, workflow artifacts older than seven days, and stale/excess GitHub Actions caches.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Scheduled Dependency Audit` (`audit-moderate.yml`)   | Daily 04:00, manual                                                                                                                      | Runs `pnpm audit --audit-level=moderate` and `pip-audit`, syncing a single GitHub alert issue via `scripts/ci/audit_issue.js`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `CodeQL` (`codeql.yml`)                               | PRs into `main` (including `closed` to cancel in-flight runs), pushes to `main`, merge-queue groups, Mondays 05:17, manual               | Runs GitHub CodeQL SAST analysis (`build-mode: none`) for `javascript-typescript`, `actions`, and `rust` (`crates/`) ([ADR 0057](adr/0057-codeql-sast-scanning.md), [ADR 0058](adr/0058-rust-codeql-and-blocking-rulesets.md)). Concurrency groups are isolated per event type and PR number (or ref for non-PR events), so closing a PR cancels only in-flight `pull_request` analysis runs for that PR without starting new jobs or cancelling post-merge `push`, `merge_group`, `schedule`, or `workflow_dispatch` runs, all of which stay non-cancellable.                                                                                        |
| `Sync Repository Metadata` (`sync-repo-metadata.yml`) | Push to `main` (metadata/workflow/social preview paths), Mon 06:00, manual                                                               | Secretless drift check (`check-drift` using built-in `GITHUB_TOKEN`, no PAT secret): verifies live GitHub repository metadata and Social preview parity against `.github/repo-metadata.json`, opens/closes one drift alert issue via `scripts/ci/metadata_issue.js`, and can be dispatched immediately (`gh workflow run sync-repo-metadata.yml --ref main` or `pnpm run repo:sync-metadata -- --dispatch-check`) after a local sync.                                                                                                                                                                                                                 |
| `Tracker Hygiene` (`tracker-hygiene.yml`)             | Mondays 09:00, manual                                                                                                                    | Runs `scripts/ci/tracker_hygiene.js` to audit open `good first issue` / `help wanted` counts and obsolete private-repo issues, writing `$GITHUB_STEP_SUMMARY` and syncing one alert issue via `scripts/ci/alert_issue.js`.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Copilot Setup Steps` (`copilot-setup-steps.yml`)     | Manual                                                                                                                                   | The environment GitHub Copilot's coding agent prepares; run it by hand to check the steps still work.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Workflows pin third-party actions to a commit SHA, ask only for the `permissions:` each job needs, and never put `${{ ... }}` expressions inside `run:` blocks; `tests/workflow_hardening.test.ts` enforces the last rule.
