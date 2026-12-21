# Releasing QRCraftly

This is the single runbook for how code reaches production, how versions and tags are made, and how to roll back. QRCraftly is trunk-based: all work merges into `main`. Production updates once a week from the `production` branch, which only the Release workflow moves. The decision records are [ADR 0020](docs/adr/0020-trunk-based-releases-on-main.md), [ADR 0053](docs/adr/0053-weekly-production-deploys.md) and [ADR 0054](docs/adr/0054-release-prs-without-a-personal-token.md).

## The flow at a glance

```
feat/*, fix/*, …  ──PR (squash, required checks green)──►  main ──► staging (Workers Builds preview)
                                                                     main-qrcraftly.fpderuiter.workers.dev

release/vX.Y.Z    ──release PR (chore(release): vX.Y.Z)──►  main ──► Release workflow:
  (opened every Tuesday by Weekly Release,                           build & package (read-only)
   merged by hand)                                                   → tag vX.Y.Z
                                                                     → fast-forward production to vX.Y.Z
                                                                       ──► production (Workers Builds)
                                                                           qrcraftly.com
                                                                           qrcraftly.fpderuiter.workers.dev
                                                                     → draft GitHub Release
                                                                     → wait for deploy → smoke tests
                                                                     → publish the GitHub Release
```

| Piece                                    | Owner                     | What it does                                                                                                                                                                                |
| ---------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main`                                   | Pull requests only        | The trunk and repository default. Every commit on it passed CI through a squash-merged PR.                                                                                                  |
| Deploys                                  | Cloudflare Workers Builds | Builds every push. `production` deploys to production; every other branch, `main` included, gets a preview with its own URL.                                                                |
| `package.json` `version`, `CHANGELOG.md` | Release PR                | Written by `pnpm run release:prepare`, reviewed and merged like any other change.                                                                                                           |
| `vX.Y.Z` tags                            | Release workflow          | Created on the release commit when the release PR merges. Protected from being moved or deleted.                                                                                            |
| `.github/workflows/main.yml`             | GitHub Actions            | Quality gate on PRs, plus the weekly full tier on `main` (see [CI tiers](#ci-tiers)). The `CI` job aggregates every quality job.                                                            |
| `.github/workflows/deploy-verify.yml`    | GitHub Actions            | After each push to `main`, waits for the staging preview to serve it and smoke tests it.                                                                                                    |
| `.github/workflows/release.yml`          | GitHub Actions            | Unified release workflow (`preview`, `weekly`, and `publish` modes): previews the next release, opens the weekly release PR, tags `vX.Y.Z`, moves `production`, smoke tests, and publishes. |

## Environments

| Environment | Branch       | URL                                                                 | Deployed by                                                  |
| ----------- | ------------ | ------------------------------------------------------------------- | ------------------------------------------------------------ |
| Production  | `production` | `https://qrcraftly.com`, `https://qrcraftly.fpderuiter.workers.dev` | Workers Builds, when the Release workflow moves `production` |
| Staging     | `main`       | `https://main-qrcraftly.fpderuiter.workers.dev` (noindex)           | Workers Builds preview, on every push to `main`              |
| PR previews | any branch   | `https://<branch>-qrcraftly.fpderuiter.workers.dev` (noindex)       | Workers Builds preview version for that branch               |

A merge to `main` reaches staging at once and production with the next release, normally the weekly one. The PR preview URL is the place to check a change before it merges; the Cloudflare bot posts it on each PR. Staging shows everything the next release will ship. Never push `production` by hand: the Release workflow fast-forwards it, and its ruleset blocks force pushes and deletion.

Every build writes `/version.json` (`{"version": "...", "commit": "..."}`), so you can check what an environment is serving:

```bash
curl -s https://qrcraftly.com/version.json
```

GitHub Actions holds no Cloudflare credentials and never deploys. Workers Builds reports its result as the advisory `Workers Builds: qrcraftly` check on each pushed repository commit, preview builds included ([ADR 0056](docs/adr/0056-advisory-workers-builds-check.md)).

## Day-to-day changes

Prefer fewer, larger PRs that each carry a complete, tested change, over many small ones. Every merge ships with the next release, so each PR should be something you would ship on its own.

1. Branch from `main` with a standard prefix: `feat/`, `fix/`, `docs/`, `refactor/`, `chore/`, `agent/`. A Claude session works on the `claude/` branch it is given.
2. Open a PR into `main`. Give it a [Conventional Commit](https://www.conventionalcommits.org/) title, such as `fix(scanner): handle empty frames`. The `PR Title` check enforces this.
3. Check the change on the branch preview URL (when pushed to an in-repo branch; `Workers Builds: qrcraftly` is advisory), and wait for every required check to pass: `CI` and `PR Title`. If `main` moved, update the branch and let the checks run again. Nothing merges on a red or stale PR, admins included.
4. The maintainer turns on **auto-merge (squash)** once the PR is ready, or merges with **Squash and merge**. Claude threads mark their PR ready for review when it is green and wait for the maintainer's go-ahead; they never merge or turn on auto-merge by themselves. The PR title becomes the commit subject on `main`, which is what the changelog and version bump are built from.
5. Cloudflare builds it as staging. The `Verify Staging Deployment` workflow (`deploy-verify.yml`) is the post-merge check: it builds `dist/client` and computes `MANIFEST.sha256` for the merged commit, waits up to 15 minutes for `/version.json` on `https://main-qrcraftly.fpderuiter.workers.dev/` to report that commit, fails with an error annotation and the last response's status, headers and body start if it does not, and otherwise runs the smoke tests against staging—cross-checking live HTTP responses byte-for-byte against `MANIFEST.sha256`. Nobody needs to check it by hand; a red `Verify Staging Deployment` run on `main` is the signal, and it should be fixed before the next release ships the commit.

### CI tiers

`main.yml` does not run on pushes to `main`, and on PRs it runs in tiers to keep feedback fast ([ADR 0055](docs/adr/0055-public-repository-ci-tiers.md)):

- **Draft PRs** run static checks (including dependency audits), the build, and the WebAssembly build when Rust/WASM files change. Local git hooks (`.githooks/pre-commit` for staged checks and related tests, `.githooks/pre-push` for whole-repo checks and the full unit suite) cover local verification before code reaches GitHub. Keep work in draft until it is ready.
- **Ready PRs** add 2-shard unit tests with the coverage gate (merged in `CI`), 2-shard Chromium E2E (`chromium` and `chromium-csp`), and Lighthouse on 5 representative sample pages (2 runs each).
- **PRs that only change Markdown** the build does not read run static checks and the `CI` gate only (skipping unit tests, build, E2E and Lighthouse).
- **Release PRs and PRs labelled `full-e2e`** run E2E on all four projects and Lighthouse on every page (3 runs each). Add the label to changes that may differ by browser.
- **Weekly on Sunday at 07:00 UTC**, `main` gets the full tier, unless it has not changed since the last green scheduled run. A red scheduled run is fixed before the next merge.

Run `pnpm run lint`, `pnpm test` and, for navigation, rendering or input changes, `pnpm test:e2e` locally before pushing.

### Auto-merge

Auto-merge lets a PR merge itself the moment it is green, so nobody has to come back and press the button.

- **Turn it on per PR** once the change is complete: **Enable auto-merge → Squash and merge** on the PR page, or `gh pr merge <number> --auto --squash`. The maintainer turns it on; a Claude thread does so only when the maintainer asks in words for that PR.
- GitHub then merges when every required check passes: `CI` (dependency audit, static validation, unit tests, WebAssembly build, build, and the E2E and Lighthouse tier the plan picked) and `PR Title` (`Workers Builds: qrcraftly` is advisory on in-repo branches). A red check leaves the PR open; push a fix and it merges when the checks go green.
- **Up to date first.** `main` requires branches to be current, and GitHub does not update them for you. When another PR merges first, press **Update branch** (or merge `main` in); CI runs again and the PR merges when it passes. Claude threads do this for their own PRs when they get the base-changed notice.
- **Never on release PRs.** A `chore(release): vX.Y.Z` PR publishes a version, so a maintainer merges it by hand.
- Enable it as a person (the button, `gh`, or a Claude thread you asked to), not from a workflow using `GITHUB_TOKEN`. GitHub does not start workflows from pushes made with that token, so the production smoke test and the Release workflow would never run after the merge.

### How titles map to versions

`.github/workflows/pr-title.yml` enforces Conventional Commit titles using the 11 allowed types (`feat`, `fix`, `perf`, `refactor`, `docs`, `chore`, `test`, `ci`, `build`, `style`, `revert`), an optional lowercase scope matching `[a-z0-9._/-]+`, an optional `!` for breaking changes, and `: <summary>` (for example, `fix(scanner): handle empty frames`).

| Title                                                                                                | Bump            |
| ---------------------------------------------------------------------------------------------------- | --------------- |
| `feat!: …`, `fix!: …`, or a `BREAKING CHANGE:` footer                                                | major (`X.0.0`) |
| `feat: …`                                                                                            | minor (`0.X.0`) |
| anything else (`fix`, `perf`, `refactor`, `docs`, `chore`, `test`, `ci`, `build`, `style`, `revert`) | patch (`0.0.X`) |

While the version is `0.x`, breaking changes still bump the major version. Pass `--bump=minor` to `release:prepare` to stay on `0.x`.

## Release cadence

Production updates when a release PR merges, so the release cadence is the deploy cadence: once a week when `main` has user-visible changes (`feat`, `fix` or breaking) since the last tag, and right away after any security fix. Release PRs still wait for the maintainer.

The unified **Release** workflow (`.github/workflows/release.yml`) automates all three release stages:

- **Preview (`mode=preview`, Mondays 08:00 UTC + manual via Actions → Release → Run workflow):** runs `pnpm run release:dry-run` on `main` and writes the next version, the commit count, whether a release is due and the changelog section it would add to the run summary. It has only `contents: read`: it changes no file, opens no PR and creates no tag.
- **Weekly (`mode=weekly`, Tuesdays 10:00 UTC + manual via Actions → Release → Run workflow):** mid-week morning to avoid Friday/weekend deployments and leave business hours to monitor and roll back, and supports manual dispatch for ad-hoc or hotfix releases:

1. **Plan & empty-release guard (`scripts/ci/weekly_release_plan.js`)**: pins the current `main` commit (`base_rev`) and inspects commits since the latest SemVer tag using `scripts/release_engine.js`. Skips cleanly when zero commits or only maintenance commits (`docs`, `chore`, `ci`, `refactor`, `test`, `build`) have landed since the last tag, unless `force: true` is passed on manual dispatch. Also skips if the computed `vX.Y.Z` tag already exists.
2. **Pre-release CI gate**: checks out the exact pinned `base_rev` commit and runs the shared `.github/actions/static-security-checks` composite action (`pnpm run lint`, ShellCheck, full-tree secret scan, Semgrep, and Semgrep rule tests), `pnpm exec vitest run --coverage` with `VITEST_COVERAGE=true` and `node scripts/ci/ci_gate.js coverage`, `.github/actions/rust-checks` (`cargo fmt`, host and `wasm32-unknown-unknown` Clippy, `cargo test --locked`, and `pnpm run wasm:check`), `pnpm run build`, `node scripts/check-bundle-size.js`, `pnpm run test:build`, and `.github/actions/dependency-audits` (deferred Node and Python audits with `continue-on-error: true` so upstream advisories never skip earlier checks) last before opening a release PR.
3. **Automated release PR**: cuts `release/vX.Y.Z` from the exact commit verified by `verify` (so commits merged to `main` during the gate wait for the next release), bumps `package.json` and updates `CHANGELOG.md` via `scripts/release_engine.js --generate-changelog`, pushes `release/vX.Y.Z` with an explicit lease, and opens or updates a `chore(release): vX.Y.Z` PR into `main` with the built-in `GITHUB_TOKEN`. Because that token's pushes and PRs start no `pull_request` workflows, the job then starts `CI` (full tier) and `PR Title` on the release branch with `workflow_dispatch` so the PR gets every required check without a personal token ([ADR 0054](docs/adr/0054-release-prs-without-a-personal-token.md)), while Cloudflare reports `Workers Builds: qrcraftly` as an advisory preview check on the pushed commit. Merging that PR by hand triggers `.github/workflows/release.yml`, which creates the annotated tag `vX.Y.Z`, fast-forwards `production` to it (Workers Builds then deploys production), uploads the SLSA-attested archive, verifies production smoke tests, and publishes the GitHub Release. Until the PR merges, production keeps serving the previous release.

The workflow never deploys and holds no Cloudflare credentials.

## Cutting a release

A release is what updates production: it bumps the version, writes the changelog, tags the commit, moves `production` to it, and publishes release notes. Anyone who can open a PR can prepare one; merging it is the release.

1. Preview it:

   ```bash
   git checkout main && git pull --ff-only origin main
   pnpm run release:dry-run
   ```

2. Open the release PR:

   ```bash
   pnpm run release:prepare            # or: pnpm run release:prepare -- --bump=minor
   git push -u origin release/vX.Y.Z
   ```

   `release:prepare` refuses to run unless you are on a clean `main` that matches `origin/main`. It creates `release/vX.Y.Z`, updates `package.json` and `CHANGELOG.md`, and commits `chore(release): vX.Y.Z`. Edit the changelog on the branch if you want to reword entries, then open a PR into `main` titled `chore(release): vX.Y.Z`.

3. Squash-merge it by hand once `CI` passes (don't use auto-merge here). The **Release** workflow then runs in separated jobs (manual `mode=publish` dispatches must target `main`, and both `build` and `publish` enforce that the release commit is an ancestor of `origin/main` before building, tagging, or promoting `production`):
   - **Build (`build`, `contents: read` only)**:
     - rejects manual `workflow_dispatch` runs dispatched from any ref other than `refs/heads/main`, fetches `origin/main` with step-scoped credentials, and verifies `HEAD` is an ancestor of `origin/main`
     - verifies whether a GitHub Release already exists for the `package.json` version using `gh release view`
     - extracts release notes from `CHANGELOG.md` before any tag is created, preventing orphaned tags if note extraction fails
     - compiles the production client (`pnpm run build`), generates `MANIFEST.sha256` (full 64-character SHA-256 digests for every shipped file in `dist/client/`, excluding `*.map` and `.vite`), compresses `dist/client/` and `dist/deploy/` into `qrcraftly-vX.Y.Z.tar.gz`, generates a deterministic CycloneDX 1.6 JSON SBOM (`qrcraftly-vX.Y.Z.cdx.json`) via `scripts/ci/generate_sbom.js`, calculates `SHA256SUMS` covering `qrcraftly-vX.Y.Z.tar.gz`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json`, exports `archive_sha256`, `manifest_sha256`, and `sbom_sha256` as immutable job outputs, and uploads the archive, SBOM, checksums, manifest, and release notes as a short-lived workflow artifact
   - **Tag & Draft Release (`publish`, `contents: write`, `id-token: write`, `attestations: write`)**:
     - downloads the built artifact without running `pnpm install` or build scripts, and verifies `sha256sum -c SHA256SUMS` plus exact SHA-256 parity of the tarball, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json` against `needs.build.outputs.archive_sha256`, `needs.build.outputs.manifest_sha256`, and `needs.build.outputs.sbom_sha256` (failing closed on any mismatch) before tagging, promoting `production`, attesting, or uploading; re-exports all three digests for downstream verification
     - independently repeats the `refs/heads/main` dispatch check and `origin/main` ancestry check before creating the tag or moving `production`
     - creates the annotated tag `vX.Y.Z` idempotently and pushes it using a step-scoped authentication header (without persisting credentials in `.git/config`)
     - generates a cryptographic build provenance attestation signed by the GitHub Actions OIDC issuer using `actions/attest-build-provenance` covering `qrcraftly-vX.Y.Z.tar.gz`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json`, and attests `qrcraftly-vX.Y.Z.cdx.json` against `qrcraftly-vX.Y.Z.tar.gz` using `actions/attest-sbom`
     - creates the GitHub Release as a **draft** with the extracted release notes, uploading the archive, `SHA256SUMS`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json`
   - **Promote to production** (in the same job, right after the tag, step `promote`): fast-forwards the `production` branch to the release commit, never with a force push, and exports `production_matches_release` from `publish`. When `production` is created, fast-forwarded, or already points at the release commit (a retry of the current `production` head), `production_matches_release` is `true` and Workers Builds deploys the `production` head. When `production` is strictly ahead of the release commit (a manual republish of an older historical tag), it pushes nothing and sets `production_matches_release` to `false`. If `production` is not an ancestor of the release commit, the run fails closed rather than rewind it.
   - **Production verification & publishing**:
     - in `smoke-tests`, unconditionally downloads the release artifact, verifies `sha256sum -c SHA256SUMS` and its tarball, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json` digests against `needs.publish.outputs.archive_sha256`, `needs.publish.outputs.manifest_sha256`, and `needs.publish.outputs.sbom_sha256`, validates the SBOM CycloneDX 1.6 fields, component inventory, and library dependency graph coverage, verifies the SLSA build provenance for the tarball, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json` and the CycloneDX SBOM attestation (`--predicate-type https://cyclonedx.org/bom`) with `gh attestation verify`, confirms the extracted `client/` directory matches `MANIFEST.sha256`, and verifies that `deploy/nginx.conf` and `deploy/Caddyfile` carry the exact `Content-Security-Policy` header from `client/_headers`
     - when `production_matches_release` is `true`, waits until both production URLs serve the new `/version.json` (15 minutes for workers.dev, 30 for `qrcraftly.com`). Neither wait is retried automatically, so a stale production fails the release.
     - when `production_matches_release` is `true`, runs the smoke tests against workers.dev with `EXPECTED_MANIFEST_PATH` set so `e2e/production-headers.spec.ts` compares full 64-character SHA-256 digests of live `/sw.js`, `/version.json`, precached shell assets, and core routes against the attested `MANIFEST.sha256`. They must pass.
     - when `production_matches_release` is `false` (historical tag republish), skips Playwright setup, live polling, and live smoke tests on both production URLs and records the reason in `$GITHUB_STEP_SUMMARY`.
     - publishes the draft and marks it **Latest** (only when it is the newest version) once `publish` and `smoke-tests` succeed and either `custom-domain-version` succeeds (`production_matches_release == 'true'`) or is skipped (`production_matches_release == 'false'`).
     - when `production_matches_release` is `true`, runs the same smoke tests against `qrcraftly.com` as an advisory job. A failure there adds a warning to the run but does not hold the release back (see below).

### Verifying release archives, build provenance, and CycloneDX SBOM

Starting with `v0.18.0`, every published GitHub Release includes a compressed release archive (`qrcraftly-vX.Y.Z.tar.gz`, containing both `client/` static assets and generated `deploy/` Nginx and Caddy configs), a deterministic CycloneDX 1.6 JSON SBOM (`qrcraftly-vX.Y.Z.cdx.json`, recording all resolved npm packages with SHA-512 hashes, browser-shipped scope labels, first-party Rust workspace crates with WebAssembly SHA-256 digests, and shipped `MANIFEST.sha256` files), a `SHA256SUMS` checksum file covering `qrcraftly-vX.Y.Z.tar.gz`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json`, a `MANIFEST.sha256` per-file manifest (full 64-character SHA-256 digests for all shipped files in `client/`), a cryptographic SLSA build provenance attestation signed by GitHub's OIDC issuer covering `qrcraftly-vX.Y.Z.tar.gz`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json`, and a cryptographic CycloneDX SBOM attestation signed via GitHub Actions OIDC for `qrcraftly-vX.Y.Z.tar.gz`. Releases `v0.17.0` and earlier ship `client/` inside the archive and `SHA256SUMS` only.

Consumers and security auditors can verify artifact integrity, authentic build provenance, and SBOM attestation with the following commands:

1. **Verify checksum integrity:**
   Download the archive, `MANIFEST.sha256`, `qrcraftly-vX.Y.Z.cdx.json`, and `SHA256SUMS` from the GitHub Release, then check the SHA-256 digests:

   ```bash
   sha256sum -c SHA256SUMS
   ```

2. **Verify build provenance attestation:**
   Inspect and verify the cryptographic build provenance for the release archive, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json` using the GitHub CLI:

   ```bash
   gh attestation verify qrcraftly-vX.Y.Z.tar.gz --repo fderuiter/QRCraftly-web
   gh attestation verify MANIFEST.sha256 --repo fderuiter/QRCraftly-web
   gh attestation verify qrcraftly-vX.Y.Z.cdx.json --repo fderuiter/QRCraftly-web
   ```

3. **Verify CycloneDX SBOM attestation:**
   Verify the cryptographic CycloneDX 1.6 SBOM attestation attached to the release archive using the GitHub CLI:

   ```bash
   gh attestation verify qrcraftly-vX.Y.Z.tar.gz --repo fderuiter/QRCraftly-web --predicate-type https://cyclonedx.org/bom
   ```

### GitHub Releases follow Cloudflare

Cloudflare Workers Builds deploys `production` when the Release workflow moves it, and GitHub Actions never talks to Cloudflare. The Release workflow then watches the deploy: a GitHub Release becomes public, and takes the **Latest** badge, only after `qrcraftly.com` and `qrcraftly.fpderuiter.workers.dev` both report that release's version and commit in `/version.json` and workers.dev passes the smoke tests. So the newest published release is always what production serves. If the Cloudflare build fails or production stays on the old version, the release stays a draft (visible to maintainers only) and the previous release stays **Latest**.

The strict smoke suite gates on workers.dev because that host serves exactly what Workers Builds deployed. `qrcraftly.com` sits behind the zone's dashboard features, which can change pages without changing the build: JavaScript Detections (from Bot Fight Mode) injects a `/cdn-cgi/challenge-platform` script that the suite flags as a CSP violation, an outbound request and a changed page. Those are Cloudflare settings, not release blockers, so the custom-domain suite only warns. A warning there is worth reading: it lists what the zone changed (see [Zone features](docs/SECURITY.md) in `docs/SECURITY.md`).

If the workflow failed for an external reason (for example, a transient Cloudflare build outage or a network error), fix the cause and rerun it on the **same commit**—either by re-running the failed workflow run or by running **Actions → Release → Run workflow** with `tag` set to `vX.Y.Z`. The `resolve` step checks commit parity between `HEAD` and `refs/tags/vX.Y.Z` and fails fast if they differ, so a later commit on `main` that touches `package.json` cannot silently overwrite a draft release archive. When the commit matches, the workflow sees the existing tag and draft release, refreshes the notes, waits for production to serve that exact version and commit, and publishes the draft without manual tag deletion. If recovering from a failed release requires a fix-forward commit on `main`, do not reuse the existing tag: either cut a new patch release (`pnpm run release:prepare`) or have an admin delete the draft GitHub Release and protected tag (`git push origin :refs/tags/vX.Y.Z`) before retrying on the new commit.

## Rolling back

Production problems are fixed in two steps: stop the bleeding, then fix forward.

1. **Roll back the deployment immediately.** In the Cloudflare dashboard, open **Workers & Pages → qrcraftly → Deployments** and roll back to the previous version. From a terminal you can also run `pnpm exec wrangler rollback` (it needs a Cloudflare login). This takes effect in seconds and does not touch Git. The next release deploys over the rollback; merges to `main` do not.
2. **Fix forward.** Open a PR with the fix, or a `revert:` of the bad change, and merge it. Cut a patch release if you want the fix recorded as a version.

Never push to `main` directly or force-push it; the `main` ruleset blocks both.

## Troubleshooting

**The Release workflow says `CHANGELOG.md` has no section for the version.**
Someone changed `package.json` `version` by hand. Revert that change, or run `pnpm run release:changelog` on a branch and merge it.

**A tag has the wrong version.**
Tags are protected. As an admin, delete the GitHub Release and the tag (`git push origin :refs/tags/vX.Y.Z`), fix the version with a new release PR, and let the workflow tag it again. Don't reuse a version that was already published; release the next patch instead.

**The Release workflow or `Verify Staging Deployment` timed out waiting for a deploy.**
Check the `Workers Builds: qrcraftly` check on the commit, and for a release check that the `production` branch points at the release commit. A failed Cloudflare build leaves production on the previous version. If the failure was transient and the same commit deploys on retry, re-run the failed Release workflow (or dispatch it with `tag=vX.Y.Z`). If fixing the failure requires a new commit on `main`, cut a new patch release (or have an admin delete the draft GitHub Release and protected tag first), because the Release workflow rejects a commit that differs from the existing `vX.Y.Z` tag.

If the build succeeded, read the end of the wait step's log. `scripts/ci/wait_for_deploy.sh` prints the last response: its HTTP status, the `cf-cache-status`, `age`, `date`, `server`, `cf-ray`, `content-type`, `cache-control` and `location` headers, and the first 512 bytes of the body (or curl's error when no response came back). An old `version.json` with `cf-cache-status: HIT` points at a cache; a `403` or an HTML body points at a security rule or challenge on the zone (see #1394). `/version.json` is served with `Cache-Control: no-store` (`public/_headers`), so no cache should keep an old copy.

## One-time repository setup

These settings live in GitHub and Cloudflare, not in the repository, so an admin has to apply them.

- **Rulesets** (Settings → Rules → Rulesets → New ruleset → Import a ruleset): import `.github/rulesets/main.json`, `.github/rulesets/production.json` and `.github/rulesets/tags.json`, and delete any older ruleset they replace. See [.github/rulesets/README.md](.github/rulesets/README.md).
- **Merge button** (Settings → General → Pull Requests): allow squash merging, with the default commit message set to **Pull request title**. Enable **Automatically delete head branches**. Enable **Allow auto-merge**, but only after the `main` ruleset is imported: auto-merge waits for required checks, and without them it merges straight away.
- **Cloudflare Workers Builds** (Workers & Pages → qrcraftly → Settings → Build): check that the production branch is `production` (not `main`, see [ADR 0053](docs/adr/0053-weekly-production-deploys.md)), **Builds for non-production branches** is on (this is what serves PR previews and staging), the build command is `pnpm run build`, and the deploy command is `npx wrangler deploy`.
- **Actions may open PRs** (Settings → Actions → General → Workflow permissions): enable **Allow GitHub Actions to create and approve pull requests**, so the weekly Release run can open the release PR with the built-in token. No release secret is needed; an older `RELEASE_PR_TOKEN` secret is unused and can be deleted ([ADR 0054](docs/adr/0054-release-prs-without-a-personal-token.md)).
- **Repository metadata & drift alerts** (`pnpm run repo:sync-metadata`): apply `.github/repo-metadata.json` (`description`, `homepage`, and `topics`) locally in one command using your existing `gh` CLI login without creating or rotating a personal access token or `Administration: Read and write` Actions secret ([ADR 0054](docs/adr/0054-release-prs-without-a-personal-token.md)). `.github/workflows/sync-repo-metadata.yml` triggers on pushes to `main` touching `.github/repo-metadata.json`, `.github/workflows/sync-repo-metadata.yml`, `scripts/ci/repo_metadata.js`, `scripts/ci/metadata_issue.js`, or `docs/assets/social-preview.png`, as well as on a weekly Monday schedule and manual `workflow_dispatch`. On every run, its single secretless `check-drift` job runs a live-parity check (`node scripts/ci/repo_metadata.js --check-live`) using the built-in `GITHUB_TOKEN`, opens or updates one assigned tracking issue via `scripts/ci/metadata_issue.js` when live metadata or the Social preview drifts, and closes it automatically once parity returns. After applying metadata locally (and uploading the Social preview image if needed), dispatch an immediate parity check with `gh workflow run sync-repo-metadata.yml --ref main` (or pass `--dispatch-check` via `pnpm run repo:sync-metadata -- --dispatch-check`) to verify parity and close any open drift alert issue without waiting for the weekly Monday run.
- **Social preview image** (Settings → General → Social preview → Edit → Upload an image): GitHub provides no public API to update the repository Social preview image. Upload `docs/assets/social-preview.png` (1280×640) manually whenever it changes; `pnpm run repo:sync-metadata` prints the exact Settings URL if `usesCustomOpenGraphImage` is false, post-merge (when `docs/assets/social-preview.png` changes) and weekly drift checks alert if it falls back to the default card, `.github/workflows/readme-assets.yml` adds a step summary reminder whenever the file is updated, and `gh workflow run sync-repo-metadata.yml --ref main` verifies the upload and closes any open drift issue immediately.
