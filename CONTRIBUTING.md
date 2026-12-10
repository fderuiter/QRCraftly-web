# Contributing to QRCraftly

Thanks for looking. QRCraftly is a static site with no server, so most changes are TypeScript, React or Rust, plus the docs that go with them. This page covers how a change gets from your branch to `main`.

## Before you start

[AGENTS.md](AGENTS.md) lists the rules the checks enforce. The ones people trip over most:

- Everything stays client-side. Never send what a user types or uploads over the network, and never put it in a URL query string ([ADR 0022](docs/adr/0022-no-dynamic-qr-codes-client-side-only.md)).
- Browser storage is allowlisted. A build fails if new code writes to `localStorage` or similar under a key that isn't on the list ([ADR 0001](docs/adr/0001-client-side-storage-allowlist.md)).
- Reuse the shared UI. Check [UI_CATALOG.md](docs/public/UI_CATALOG.md) before adding a visual element. Sliders, buttons and colour pickers have shared components, and colour and contrast maths come from `src/packages/core/encoding.ts`.
- Our own code comes first. A new runtime dependency needs an ADR; a new dev dependency needs a one-line reason in the PR and a row in [FOUNDRY.md](docs/FOUNDRY.md) ([ADR 0040](docs/adr/0040-in-house-first.md)).

Use the terms in [CONTEXT.md](CONTEXT.md), and read [docs/adr](docs/adr/) before you change a settled decision.

## Making a change

1. **Branch from `main`** with a prefix: `feat/`, `fix/`, `docs/`, `refactor/`, `chore/` or `agent/`. A Claude session keeps the `claude/` branch it's given. `main` is the only long-lived branch ([ADR 0020](docs/adr/0020-trunk-based-releases-on-main.md)).
2. **Write the test first** when you can. Test behaviour, not class names, and cover blank, whitespace and boundary input.
3. **Keep docs in step.** Run `pnpm run docs:sync` after changing a shared UI component, and record a new architectural decision as an ADR ([docs-maintenance.md](docs/agents/docs-maintenance.md)).
4. **Check locally.** `pnpm run lint` and `pnpm exec vitest run` cover most changes. Add `pnpm build` and `pnpm test:e2e` when you touch the build, routing, rendering or input flows. CI minutes are metered, so run these before you push ([ADR 0050](docs/adr/0050-ci-tiers-for-a-private-repository.md)).
5. **Open a pull request against `main`** with a [Conventional Commits](https://www.conventionalcommits.org/) title, such as `fix(scanner): ignore blank frames`. The title becomes the squash commit and decides the next version. Fill in the PR template, and keep the PR in draft until it's ready, because drafts skip the slow CI jobs.
6. **Merge on green.** The required checks are `CI`, `PR Title` and `Workers Builds: qrcraftly`, on a branch that's up to date with `main`. The maintainer merges. Prefer fewer, larger, fully tested PRs, since every merge to `main` ends up in production.

## Changing the README

The README is checked like code. `pnpm run docs:lint` runs `scripts/readme_audit.js`, which fails on em or en dashes and double hyphens used as punctuation, on a short list of filler words, on images without alt text or a file behind them, and on assets in `docs/assets/` over their size budget.

The screenshots come from the real app. To retake them, run `pnpm build` and then `pnpm run readme:capture`, or run the README Assets workflow on your branch so the pictures come from a CI runner. The hero and social preview are hand-written SVGs in `docs/assets/`; the capture script renders `social-preview.png` from its SVG.

## Dependencies and issues

Dependabot proposes npm updates daily and GitHub Actions updates weekly, grouped to keep the noise down. When a package that ships to the browser is added or removed, the build fails until you run `pnpm run licenses:sync` and check its licence.

Use the GitHub issue forms for bugs and ideas. Labels follow [triage-labels.md](docs/agents/triage-labels.md). Security problems go through the private route in [SECURITY.md](docs/SECURITY.md#reporting-a-vulnerability), never a public issue.

## License

By contributing, you agree that your contribution is licensed under [AGPL-3.0-or-later](LICENSE.md), the project's license.
