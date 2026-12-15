---
status: accepted
---

# Advisory Workers Builds Status Check

## Context

[ADR 0055](./0055-public-repository-ci-tiers.md) kept `Workers Builds: qrcraftly` alongside `CI` and `PR Title` in `.github/rulesets/main.json` (and `.github/rulesets/main-merge-queue.json`) with `bypass_actors: []`.

Cloudflare Workers Builds only builds branches pushed to the connected repository. External contributors opening pull requests from forked repositories never receive a `Workers Builds: qrcraftly` status check, so with zero bypass actors their pull requests cannot merge into `main` without manually editing or disabling the ruleset.

Meanwhile, pre-merge build verification is already enforced by GitHub Actions inside the required `CI` aggregate check (`.github/workflows/main.yml` runs `pnpm run build`, `node scripts/check-bundle-size.js`, and `pnpm run test:build`), and post-merge deployment verification on staging is enforced by `.github/workflows/deploy-verify.yml` on every push to `main`. [ADR 0051](./0051-merge-queue-readiness.md) already noted that `Workers Builds: qrcraftly` can be dropped from required checks because the `CI` build job runs the same build.

## Decision

This ADR amends [ADR 0055](./0055-public-repository-ci-tiers.md):

- **Remove `Workers Builds: qrcraftly` from required status checks.** `.github/rulesets/main.json` and `.github/rulesets/main-merge-queue.json` require only `CI` and `PR Title` (both `integration_id: 15368`).
- **Keep zero bypass actors.** Both rulesets keep `bypass_actors: []` so every pull request (from forks or in-repo branches, including admins) must pass `CI` and `PR Title`.
- **Keep Cloudflare Workers Builds enabled as an advisory check.** Workers Builds continues to build pushed in-repo branches for PR previews, `main` for staging previews, and `production` for weekly releases. GitHub Actions continues to hold zero Cloudflare credentials and never deploys.

## Consequences

- External fork pull requests become mergeable as soon as `CI` and `PR Title` pass and review threads are resolved, without loosening `bypass_actors` or granting fork PRs Cloudflare credentials.
- In-repo branches and release PRs continue to get Cloudflare preview URLs via the advisory `Workers Builds: qrcraftly` check.
- Post-merge staging verification in `.github/workflows/deploy-verify.yml` remains the authoritative check that every merged commit deploys on Cloudflare.
- After merging this change, the repository maintainer must re-import `.github/rulesets/main.json` under **Settings → Rules → Rulesets** so the live `main` branch ruleset matches the repository file.
