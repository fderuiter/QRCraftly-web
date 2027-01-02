# Contributing to QRCraftly

Thanks for looking. QRCraftly is a static site with no server, so most changes are TypeScript, React or Rust, plus the docs that go with them. This page covers how a change gets from your branch to `main`.

## Before you start

[AGENTS.md](AGENTS.md) lists the rules the checks enforce. The ones people trip over most:

- Everything stays client-side. Never send what a user types or uploads over the network, and never put it in a URL query string ([ADR 0022](docs/adr/0022-no-dynamic-qr-codes-client-side-only.md)).
- Browser storage is allowlisted. A build fails if new code writes to `localStorage` or similar under a key that isn't on the list ([ADR 0001](docs/adr/0001-client-side-storage-allowlist.md)).
- Reuse the shared UI. Check [UI_CATALOG.md](docs/public/UI_CATALOG.md) before adding a visual element. Sliders, buttons and colour pickers have shared components, and colour and contrast maths come from `src/packages/core/encoding.ts`.
- Our own code comes first. A new runtime dependency needs an ADR; a new dev dependency needs a one-line reason in the PR and a row in [FOUNDRY.md](docs/FOUNDRY.md) ([ADR 0040](docs/adr/0040-in-house-first.md)).

Use the terms in [CONTEXT.md](CONTEXT.md), check [INTEGRATION.md](docs/public/INTEGRATION.md) and [src/packages/README.md](src/packages/README.md) for package entry points and boundary rules, and read [docs/adr](docs/adr/) before you change a settled decision.

## Making a change

Focused, well-tested pull requests from external contributors are welcome. Look for open issues tagged [`good first issue`](https://github.com/fderuiter/QRCraftly-web/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) or [`help wanted`](https://github.com/fderuiter/QRCraftly-web/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) on [GitHub Issues](https://github.com/fderuiter/QRCraftly-web/issues). If those starter queues are temporarily empty, browse open [`enhancement`](https://github.com/fderuiter/QRCraftly-web/issues?q=is%3Aissue+is%3Aopen+label%3Aenhancement) or [`bug`](https://github.com/fderuiter/QRCraftly-web/issues?q=is%3Aissue+is%3Aopen+label%3Abug) issues, check the [first-contribution thread (`#1894`)](https://github.com/fderuiter/QRCraftly-web/discussions/1894), or start a new thread in [GitHub Discussions](https://github.com/fderuiter/QRCraftly-web/discussions) to propose an idea first.

1. **Branch from `main`** with a prefix: `feat/`, `fix/`, `docs/`, `refactor/`, `chore/` or `agent/`. A Claude session keeps the `claude/` branch it's given. `main` is the only long-lived branch ([ADR 0020](docs/adr/0020-trunk-based-releases-on-main.md)).
2. **Write the test first** when you can. Test behaviour, not class names, and cover blank, whitespace and boundary input.
3. **Keep docs in step.** Run `pnpm run docs:sync` when adding, removing, renaming, or adding tests for a tracked shared UI component (in-place edits to already-registered components do not require a catalog change), and record a new architectural decision as an ADR ([docs-maintenance.md](docs/agents/docs-maintenance.md)).
4. **Check locally.** `pnpm run lint`, `pnpm exec vitest run`, and `pnpm run secret-scanner` cover most changes. For full local scanner parity, run `pnpm run check:shellcheck`, `pnpm run check:semgrep`, or `pnpm run lint:all` (these explicit commands fail closed if `shellcheck`, `semgrep`, or Rust is missing). Add `pnpm build`, `pnpm run check-bundle-size`, `pnpm run test:build`, `pnpm test:e2e`, and `pnpm run test:e2e:dev` when you touch the build, routing, rendering, or input flows. CI enforces ShellCheck, Semgrep (`pnpm run test:semgrep`), Node and Python dependency audits (`pnpm audit --audit-level=high` and `node scripts/ci/python_audit.js`), optical transfer slow tests (`pnpm run test:slow`), and Rust/WebAssembly checks (`cargo fmt`, `cargo clippy`, `cargo test`, and `pnpm run wasm:check`) when those paths change; see [AGENTS.md](AGENTS.md) for the full command breakdown by change type. CI runs in tiers to keep PR feedback fast ([ADR 0055](docs/adr/0055-public-repository-ci-tiers.md)), so running these locally catches issues before you open a ready PR.
5. **Open a pull request against `main`** with a [Conventional Commits](https://www.conventionalcommits.org/) title, such as `fix(scanner): ignore blank frames`. `.github/workflows/pr-title.yml` enforces 11 types (`feat`, `fix`, `perf`, `refactor`, `docs`, `chore`, `test`, `ci`, `build`, `style`, `revert`) with an optional lowercase scope matching `[a-z0-9._/-]+`, an optional `!` for breaking changes, and `: <summary>`. The title becomes the squash commit and decides the next version. Fill in the PR template, and keep the PR in draft until it's ready, because drafts skip the slower CI jobs.
6. **Merge on green.** The required checks are `CI` and `PR Title`, on a branch that's up to date with `main`. On in-repo branches, `Workers Builds: qrcraftly` also runs as an advisory preview check ([ADR 0056](docs/adr/0056-advisory-workers-builds-check.md)). The maintainer merges. Merges deploy to staging right away and reach production with the next weekly release ([ADR 0053](docs/adr/0053-weekly-production-deploys.md)), so each PR should be focused, complete and fully tested.

## Local workflow and troubleshooting

For a ready-to-run setup, open the repository in [GitHub Codespaces](https://codespaces.new/fderuiter/QRCraftly-web) or run **Dev Containers: Reopen in Container** in VS Code. [`.devcontainer/devcontainer.json`](.devcontainer/devcontainer.json) pre-installs Node `22.22.2`, pnpm `11.1.3`, Rust `1.97.0` with the `wasm32-unknown-unknown` target, Python `3.11` with pinned `semgrep` from `requirements.txt`, and `shellcheck`, runs `pnpm install`, and loads the four recommended extensions from [`.vscode/extensions.json`](.vscode/extensions.json). [`.vscode/settings.json`](.vscode/settings.json) configures Prettier format-on-save, ESLint flat-config autofixes, Tailwind CSS, and `rust-analyzer` for `crates/Cargo.toml`.

`pnpm install` installs the repository's own git hooks by setting `core.hooksPath` to `.githooks` ([ADR 0044](docs/adr/0044-own-git-hooks-and-staged-file-runner.md)). The hooks split fast per-commit checks from slower whole-repository checks:

- **Pre-commit (`.githooks/pre-commit`)**: runs the staged-file checks in `scripts/hooks/staged.config.js` (secret scanner, storage privacy auditor, UI catalog validator, static path tracker, `scripts/git_lineage_auditor.js --staged --warn-broad`, ESLint, Prettier, scoped Semgrep SAST, Semgrep rule tests, ShellCheck, path-gated static checks and Markdown/ADR/README audits). On code commits it also runs `pnpm run typecheck` and related unit tests (`vitest related --run`); on docs-only commits (Markdown outside `docs/public/` and `docs/SECURITY.md`) it skips both. If `semgrep` or `shellcheck` is not installed locally, the hook prints a warning with install instructions and continues while CI enforces the check (set `STRICT_HOOKS=1` to fail closed locally).
- **Pre-push (`.githooks/pre-push`)**: runs `node scripts/git_lineage_auditor.js --branch`, `pnpm exec knip`, `pnpm exec knip --production`, `pnpm run validate:duplication`, `pnpm run typecheck`, Semgrep (`node scripts/hooks/semgrep.js --check --warn-missing`), path-gated ShellCheck (`node scripts/hooks/shellcheck.js --all --warn-missing`), path-gated Rust checks (`pnpm run check:rust`), and the full `pnpm test --run` suite (typically 4 to 6 minutes) before non-doc pushes reach GitHub. Docs-only pushes skip these heavy checks. As in pre-commit, missing local `semgrep` or `shellcheck` warns unless `STRICT_HOOKS=1` or `CI` is set.
- **Fast local test loop**: while iterating, run targeted test files directly instead of the full suite:

  ```bash
  pnpm exec vitest run path/to/file.test.ts
  ```

- **Lineage audit failures (`scripts/git_lineage_auditor.js --staged --warn-broad`)**: certain core files (listed in `MAPPING` in `scripts/git_lineage_auditor.js`, such as `src/packages/core/security.ts`, `semgrep.yml`, `.github/rulesets/*.json`, or `src/components/InputPanel.tsx`) require their paired documentation file to be updated and staged in the same commit. Broad multi-doc type files (`src/packages/core/types.ts`, `src/packages/qr-payload/lib/types.ts`) print a non-blocking advisory locally during pre-commit, while local `pnpm run lint` (which checks committed branch files and uncommitted changes), `.githooks/pre-push` (`node scripts/git_lineage_auditor.js --branch`), and CI enforce all mapped doc pairs before merge. Stage the paired doc update to clear a blocking failure.
- **Work-in-progress commits**: pass `git commit --no-verify` (or `git push --no-verify` for a draft checkpoint) to bypass local hooks while iterating. CI still runs the full lint and test gates before a PR can merge.

## Changing the README

The README is checked like code. `pnpm run docs:lint` runs `scripts/readme_audit.js`, which fails on em or en dashes and double hyphens used as punctuation, on a short list of filler words, on images without alt text or a file behind them, and on assets in `docs/assets/` over their size budget.

The screenshots come from the real app. To retake them, run `pnpm build` and then `pnpm run readme:capture`, or run the README Assets workflow on your branch so the pictures come from a CI runner. The hero and social preview are hand-written SVGs in `docs/assets/`; the capture script renders `social-preview.png` from its SVG.

## Dependencies and issues

Dependabot proposes npm updates daily and GitHub Actions updates weekly, grouped to keep the noise down. When a package that ships to the browser is added or removed, the build fails until you run `pnpm run licenses:sync` and check its licence.

Use the GitHub issue forms for bugs and ideas. Labels follow [triage-labels.md](docs/agents/triage-labels.md). Security problems go through the private route in [SECURITY.md](docs/SECURITY.md#reporting-a-vulnerability), never a public issue.

## Code of Conduct

Participation in this project is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree that your contribution is licensed under [AGPL-3.0-or-later](LICENSE.md), the project's license.
