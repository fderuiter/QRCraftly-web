---
status: accepted
---

# Weekly Production Deploys Through a `production` Branch

## Context

Since [ADR 0020](./0020-trunk-based-releases-on-main.md), Cloudflare Workers Builds deployed every push to `main` straight to production, and a release only labelled what production already ran. On 2026-12-10 the maintainer asked for production to update once a week instead. The weekly release PR that `weekly-release.yml` opens every Tuesday was already the natural checkpoint, but merging it changed nothing about what users saw.

Workers Builds deploys exactly one branch, the production branch set in the dashboard. It builds every other branch as a preview with its own URL and still reports the `Workers Builds: qrcraftly` check. It has no tag trigger. GitHub Actions holds no Cloudflare credentials and should not gain any.

## Decision

1. **Cloudflare deploys `production`, not `main`.** In the Workers Builds settings (Settings, Build, Branch control) the production branch is `production`, and preview builds stay on.
2. **`main` stays the trunk.** PRs still squash-merge into `main` with the same rules and required checks. A push to `main` builds the preview `main-qrcraftly.fpderuiter.workers.dev`, the staging site, and `deploy-verify.yml` (Verify Staging Deployment) waits for that preview to serve the merged commit and smoke tests it.
3. **A merged release PR is the deploy.** When a `chore(release): vX.Y.Z` PR merges, `release.yml` tags the commit and then fast-forwards `production` to it. Workers Builds deploys the new `production` head, and the workflow's existing waits and smoke tests on both production URLs gate publishing the GitHub Release.
4. **The cadence is weekly.** `weekly-release.yml` opens or updates the release PR every Tuesday at 10:00 UTC when `main` has releasable changes. The maintainer merges it by hand, as for every release PR. A hotfix is a release PR cut on demand (Weekly Release, Run workflow, or `pnpm run release:prepare`).
5. **`production` only moves forward.** The workflow never force-pushes it, and the `Production branch` ruleset (`.github/rulesets/production.json`) blocks force pushes and deletion. Nobody pushes `production` by hand.
6. **GitHub Actions never deploys.** The opt-in `deploy-cloudflare` job that `weekly-release.yml` gained in #1787 (a direct `wrangler deploy` with a Cloudflare API token) is removed. It would have bypassed the release PR and needed credentials Actions should not hold.

## Consequences

- Merges to `main` reach users only at the next release. Changes are checked on their PR preview, then together on the staging URL, before the release ships them.
- A GitHub Release now names the deploy that produced it, rather than describing what already ran. ADR 0020's consequence "a version tag labels what production already runs; it does not gate the deploy" no longer holds, and it is gated without giving Actions Cloudflare credentials.
- A security fix waits for a release. Cut one right away rather than waiting for Tuesday.
- Rollback is unchanged: roll back in the Cloudflare dashboard, then fix forward with a new release.
- Pushes made with the GitHub Actions token do not start workflows, so the `production` push does not trigger `deploy-verify.yml`. The Release workflow's own production waits and smoke tests cover the deploy.
- This supersedes ADR 0020 point 2. The switch needs one dashboard change by the maintainer, made after this lands and after `production` exists at the commit production currently serves.
