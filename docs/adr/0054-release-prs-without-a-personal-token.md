---
status: accepted
---

# Weekly Release PRs Without a Personal Token

## Context

The weekly Release run ([ADR 0053](./0053-weekly-production-deploys.md)) pushes `release/vX.Y.Z` and opens the `chore(release): vX.Y.Z` PR into `main`. The `main` ruleset (`.github/rulesets/main.json`) requires three checks on that PR: `CI` and `PR Title`, both from GitHub Actions, and `Workers Builds: qrcraftly`, from the Cloudflare GitHub App.

Pushes and PRs made with the built-in `GITHUB_TOKEN` start no `pull_request` workflows, so a release PR opened with it would never get `CI` or `PR Title` and could not merge. Until now the job used a `RELEASE_PR_TOKEN` secret, a personal access token or app token, and failed when it was missing. A personal token expires, belongs to one person and can do far more than open one PR.

Two things the built-in token can still do make it enough:

- It may start `workflow_dispatch` runs. A dispatched run's check runs belong to the GitHub Actions app and land on the head commit of the branch it runs on, so they satisfy a required check of the same name on a PR whose head is that commit. Dispatched `CI` runs on PR branches already report this way in this repository.
- A push made with it still reaches GitHub Apps. Workers Builds builds every pushed branch and reports `Workers Builds: qrcraftly` on the commit, as it already does for the `production` push the publish job makes with the same token.

## Decision

1. **The built-in token opens the release PR.** `prepare-release-pr` in `release.yml` pushes the branch and opens or updates the PR with `github.token`. `RELEASE_PR_TOKEN` is no longer read, and the job no longer fails when it is missing.
2. **The Release run starts the two Actions checks itself.** After a new push or a new PR, it dispatches `main.yml` on the release branch with `full=true` (the full tier release PRs get under [ADR 0050](./0050-ci-tiers-for-a-private-repository.md)) and `pr-title.yml`. The job gains `actions: write` for this.
3. **`PR Title` can run by dispatch.** A dispatched run looks up the one open PR into `main` whose head is the exact commit it runs on and checks that PR's title. With no such PR it fails, so a dispatch on another branch or an older commit cannot pass for a PR.

## Consequences

- No secret to create, rotate or renew. The repository setting **Allow GitHub Actions to create and approve pull requests** (Settings, Actions, General, Workflow permissions) must be on, or `gh pr create` fails.
- The release PR's author is `github-actions[bot]`. The maintainer still merges it by hand.
- Later pushes to the release branch by a person, or **Update branch** on the PR, start `pull_request` runs as usual. A re-run of the weekly mode that leaves the branch and PR unchanged starts nothing, since the commit already has its checks.
- If a dispatched check ever stopped counting for the PR, the fallback is a GitHub App token, which does not expire, in place of `github.token` in this one job.
