# AGENTS.md

Operating instructions and core invariants for AI agents working in this repository.

## Non-Negotiable Invariants

- **Package Manager**: Use `pnpm` exclusively. Never run `npm` or `yarn`. Node.js `^22.22.2 || >=24.15.0` required (`engines` in `package.json`; `.nvmrc` pins the CI version).
- **Privacy & Storage Allowlist**: All QR code generation is strictly client-side. Never send user payloads across the network or encode user input into URL query parameters. The pre-build storage AST auditor (`scripts/storage_privacy_ast_auditor.js`) blocks any unapproved persistent browser storage. Only approved keys (`qrcraftly:theme`, `qrcraftly:brand-templates`, `__test__`) are allowed. `qrcraftly:theme` holds only the colour-theme preference (`light`, `dark` or `system`), owned by the global `ThemeProvider` (`src/context/ThemeContext.tsx`); never store QR content with it. `qrcraftly:brand-templates` holds saved style templates only; `src/utils/brandTemplateManager.ts` strips content fields and uploaded images (`CONTENT_FIELDS`) before saving.
- **UI Component Reuse**: Consult `docs/public/UI_CATALOG.md` before creating any visual element.
  - Range sliders: Always use `RangeInput` from `src/components/ui/RangeInput.tsx`.
  - Buttons: Always use `Button` from `src/components/ui/Button.tsx`.
  - Color pickers: Always use `ColorInput` from `src/components/ui/ColorInput.tsx`.
  - Color & contrast math: Never write custom luminance, hex normalization, or contrast formulas. Always import from `src/packages/core/encoding.ts` or the scannability package (`auditModuleContrast` from `src/packages/scannability`).
- **Tailwind CSS v4 (CSS-First)**: Theme variables, tokens, and dark mode variants live exclusively in `src/layouts/index.css` via `@theme` and `@variant`. There is no `tailwind.config.js`. Use the semantic tokens (`bg-surface`, `text-fg-muted`, `border-line`, `bg-action`, `text-danger`, `ring-focus` ...) documented in `docs/public/STYLE_GUIDE.md` instead of raw palette classes; the `qrcraftly/design-tokens` ESLint rule rejects raw palette colours and arbitrary colour or size values anywhere in the class strings of `src/`.
- **Platform Invariance & Path Canonicalization**: All repository tooling, AST auditors, scripts, tests, and build steps must be completely environment-agnostic (Windows, macOS, Linux). Never hardcode OS drive paths, platform-specific binaries (`npx.cmd`), or raw `split('\n')`. Always canonicalize relative paths using POSIX forward slashes (`/`), standardize line endings to `LF` with defensive regex splitting (`/\r?\n/`), and use `scripts/utils/execHelper.js` or `tests/utils/execHelper.ts` for process execution. Verified by `scripts/path_invariance_auditor.js`.
- **Deployment Integrity & Edge Hosting**: Cloudflare Workers with Static Assets provides the edge runtime. Cloudflare Workers Builds deploys the `production` branch to production (`https://qrcraftly.fpderuiter.workers.dev/` and `https://qrcraftly.com`) and every other branch, `main` included, to a preview URL (`https://<branch>-qrcraftly.fpderuiter.workers.dev/`; `main-qrcraftly` is staging). Production updates once a week: only the Release workflow moves `production`, by fast-forwarding it to each merged release PR ([ADR 0053](./docs/adr/0053-weekly-production-deploys.md)). Never push `production` by hand. GitHub Actions functions as the Authoritative Quality Gatekeeper. Never introduce local server mock fallbacks (`localhost:3000`) or monkey-patch the Wrangler CLI in CI scripts.
- **GitHub Actions Workflow Hardening**: Never use inline `${{ ... }}` template expressions inside `run:` or `script:` execution blocks in `.github/workflows/*.yml`. All step outputs, inputs, secrets, and dynamic expressions MUST be passed through step-scoped `env:` blocks and accessed as environment variables (e.g. `$MY_VAR`) to prevent script injection attacks. Every workflow file in `.github/workflows/*.yml` MUST declare read-only top-level `permissions:` (no `write` scopes; scope write permissions to individual jobs only), and every `actions/checkout` step across workflows and composite actions MUST set `persist-credentials: false`. Verified by `tests/workflow_hardening.test.ts`.
- **Branching & Contribution Hierarchy**: The repository is trunk-based: `main` is the trunk and the only branch work merges into; merges reach production with the next weekly release ([ADR 0053](./docs/adr/0053-weekly-production-deploys.md)). All feature work, fixes, refactors, and agent tasks MUST branch off `main` and return via pull requests using standardized prefixes (`feat/`, `fix/`, `docs/`, `refactor/`, `chore/`, `agent/`, or `claude/` for the branch a Claude session is given). PRs are squash-merged, must be up to date with `main`, and need the `CI` and `PR Title` checks green (no bypass; `Workers Builds: qrcraftly` is advisory on in-repo branches, see [ADR 0056](./docs/adr/0056-advisory-workers-builds-check.md)); prefer fewer, larger, fully tested PRs. The maintainer merges: an agent never merges a PR or enables auto-merge on one unless the maintainer says so in words for that PR. Once a PR is complete and green, the agent marks it ready for review and says it is ready. A `chore(release)` PR is always merged by hand, never with auto-merge. PR titles must be Conventional Commits. Direct pushes and force pushes to `main` are prohibited (see `RELEASING.md` and ADR 0020).
- **Release Lifecycle & SemVer**: All releases must use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `BREAKING CHANGE:`, etc.) and SemVer 2.0.0 (`MAJOR.MINOR.PATCH`). Use `pnpm run release:dry-run` to preview the next version, and `pnpm run release:prepare` to open the `release/vX.Y.Z` branch (version bump + `CHANGELOG.md`) for a release PR into `main`; merging it makes the Release workflow create the annotated tag and GitHub Release. Deploys are done by Cloudflare Workers Builds, never by GitHub Actions. Never manually edit `package.json` version or create Git tags by hand.
- **Deep Module Architecture & Duplication Limit**: Core domain features and background workers belong inside deep modules (`src/packages/<module>/`). App code imports packages directly through their root entry points; do not add re-export shims under `src/utils/` (they hide dead code from Knip). Packages never import the app root (`src/types.ts`, `src/constants.ts`, `src/utils/`): code two or more packages share lives in `src/packages/core` (a leaf that imports nothing else in `src`), and the rest lives in its own package ([ADR 0052](./docs/adr/0052-shared-core-package.md)). Keep the repository duplicate code threshold below `0.5` (`.jscpd.json`).
- **In-House First**: Our own code comes first ([ADR 0040](./docs/adr/0040-in-house-first.md)). A new runtime dependency needs its own ADR (why our code cannot do it, size, licence, maintainers, network behaviour, patents, exit plan) before it joins `ALLOWED_DEPENDENCIES` in `scripts/dependency_compliance.js`. A new dev dependency or third-party GitHub Action needs a one-line reason in the PR and a row in the `docs/FOUNDRY.md` scorecard. Packages used only as test oracles are frozen into fixtures by a script in `scripts/fixtures/`, then removed.

## Agent skills

### Issue tracker

GitHub Issues using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`CONTEXT.md` and `docs/adr/` at repo root). Always consult `CONTEXT.md` for canonical domain terminology (avoiding listed `_Avoid_` synonyms) and `docs/adr/` for established architectural decisions. See `docs/agents/domain.md`.

Packages are deep modules: see [src/packages/README.md](./src/packages/README.md) before adding or importing one.

### Shared skills

`.agents/skills/` holds general-purpose agent skills, one folder each with a `SKILL.md` that says when to use it. The ones that fit this repository most often: `tdd` (test-first features and fixes), `diagnosing-bugs` (hard bugs and performance regressions), `resolving-merge-conflicts`, `code-review`, `triage` (issue triage roles, with `docs/agents/triage-labels.md`), `release` (with `RELEASING.md`, which wins where they differ) and `migrate-to-shoehorn` (removing `as` from tests). Claude Code skills for this repository are in `.claude/skills/`: `steward` (drive a PR to merged) and `run-qrcraftly` (build, run and screenshot the app).

### Documentation checks

- Run `pnpm run docs:sync` after changing a UI component in `src/components/ui/`, `src/components/inputs/` or `src/components/style-controls/`. It regenerates `docs/public/UI_CATALOG.md` entries. Commit what it changes. The `/security` page's docs are compiled from `docs/public/` and `docs/SECURITY.md` at build time (`virtual:docs-manifest`), so nothing is committed for them.
- Run `pnpm run docs:lint` after editing any Markdown. It checks links, anchors, unfinished-work placeholder markers and TS snippets in `docs/`, `docs/public/`, `docs/adr/`, `docs/agents/`, `docs/optical-transfer/`, `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `CONTEXT.md` and `AGENTS.md`; ADR file names and gap-free numbering; and the UI catalog. Every error prints a `Fix:` hint. `pnpm run lint`, CI and the pre-commit hook (for staged `*.md` files) run the same checks.

See `docs/agents/docs-maintenance.md`.

### Fast loop

The full gate (`pnpm run lint`, about 2 minutes, `pnpm run lint:all` for full local CI parity including ShellCheck, Semgrep, and Rust/WASM, and `pnpm test --run`, 4 to 6) is for the end. While you work, run the check that covers what you changed (times measured on a cloud session, 2026-10-24):

| Change                      | Command                               | Time                   |
| --------------------------- | ------------------------------------- | ---------------------- |
| Any code or test            | `pnpm exec vitest run <test-file>...` | a few seconds per file |
| TypeScript types            | `pnpm run typecheck`                  | ~20 s                  |
| Imports between packages    | `pnpm run lint:boundaries`            | ~4 s                   |
| UI classes or colours       | `pnpm exec eslint <paths>`            | ~3 s per package       |
| Code style in a folder      | `pnpm exec eslint <paths>`            | ~3 s per package       |
| Markdown                    | `pnpm run docs:lint`                  | ~3 s                   |
| Shell scripts or git hooks  | `pnpm run check:shellcheck`           | ~1 s                   |
| Semgrep rules or JS/TS SAST | `pnpm run check:semgrep`              | ~10 s                  |
| Rust crates or WebAssembly  | `pnpm run check:rust`                 | ~30 s                  |
| All static + external tools | `pnpm run lint:all`                   | ~2–3 min               |

The `.githooks/pre-commit` hook runs the staged-file checks (`scripts/hooks/staged.config.js`, including ShellCheck, `cargo fmt --all --check` on Rust/WASM changes, scoped Semgrep SAST on staged JS/TS files, and Semgrep rule tests when `semgrep.yml` or `tests/semgrep/semgrep.tsx` changes), plus `typecheck` and `vitest related --run` when code files are staged (skipping both on docs-only commits). The `.githooks/pre-push` hook runs `node scripts/git_lineage_auditor.js --branch`, `knip`, `knip --production`, `validate:duplication`, `typecheck`, Semgrep (`node scripts/hooks/semgrep.js --check --warn-missing`), path-gated ShellCheck (`node scripts/hooks/shellcheck.js --all --warn-missing`), path-gated `check:rust` (when `WASM_PATHS` change), and the full `pnpm test --run` suite on non-doc pushes. Missing `semgrep` or `shellcheck` binaries warn in local hooks unless `CI` or `STRICT_HOOKS=1` is set; explicit `check:semgrep`, `check:shellcheck`, `lint:all`, and CI runs always fail closed. Local `pnpm run lint` checks both committed branch files and uncommitted changes. Run `pnpm run lint:all` (or `pnpm run lint` plus any applicable `check:*` scripts) and `pnpm test --run` before a PR leaves draft (Definition of Done below).

## Architecture & Deep Topic Pointers

- **No Dynamic QR Codes**: QRCraftly makes static codes only and has no server code, API, database or bot check. Never add server-side redirects, D1, Turnstile or `/api/` calls. Read `docs/adr/0022-no-dynamic-qr-codes-client-side-only.md`.
- **Worker Concurrency & Scannability**: Off-thread Web Workers (`src/packages/scannability/worker.ts`, `src/packages/optical-scanner/worker.ts`), zero-copy `ArrayBuffer` double-buffering, degradation state caching, immediate 1500ms watchdog fault-tolerance, non-blocking superseded dropped ACK backpressure handling, and client-side SVG generation via `SvgContext`. Read `docs/public/SCALING.md`.
- **Security & Sanitization**: SVG element allowlists (`sanitizeSvg`), phone/SMS sanitization, the link scheme check (`isDangerousUrl`), and inline-script CSP hashing. The sanitizers live in `src/packages/core/security.ts`. Read `docs/SECURITY.md`.
- **HIPAA Compliance Guidelines**: Client-side volatile memory guarantees and what the host can see. Read `docs/public/COMPLIANCE.md`.
- **No-Ads Pledge**: QRCraftly is never ad supported and has no analytics, telemetry or third-party requests. Never add ads, analytics, diagnostics reporting or third-party scripts. Read `docs/PLEDGE.md`; the site copy lives in `src/data/pledge.ts`.

## Quality & Development Standards

- **TypeScript**: Strict typing across all files. Never use `any`, tests included. Outside tests, never use loose type assertions (`as`): ESLint rejects them across all non-test files in `src/` (`as const` is fine). Test files are exempt from that lint rule on purpose (`TEST_FILES` in `eslint.config.js`), but avoid `as` there too: build typed fixtures or partial objects instead. `.agents/skills/migrate-to-shoehorn/SKILL.md` shows the pattern; `@total-typescript/shoehorn` itself is not a dependency, so adding it follows the In-House First rule. When the same logic is needed twice, extract a helper instead of copying it.
- **Earlier Decisions**: Before changing existing behaviour, run `git log -S` on the lines you touch and check `docs/adr/`. Do not undo something an earlier PR set on purpose (for example, toast offsets that keep the mobile Download bar clear) without saying why in the PR.
- **Accessibility (a11y)**: Validate WCAG 2.1 SC 1.4.11 contrast compliance for UI states and generated QR codes. Test components with the axe helper in `tests/utils/axe.ts` (`expect(await axe(container)).toHaveNoViolations()`) and screen-reader accessible labels. Validation errors and live regions must not fire while the user is still typing a value that could become valid.
- **Tests**: Test behaviour, not CSS class names. Count calls when the contract says "only on change", and cover blank, whitespace and boundary input.
- **Tailwind Formatting**: Run `pnpm run format:classes` to put classes in Tailwind's official order. It runs our `qrcraftly/tailwind-classes` ESLint rule's fixer, so it agrees with `eslint --fix` (ADR 0046).
- **Git Guardrails**: Our own `.githooks/pre-commit` and `.githooks/pre-push` hooks (installed by `pnpm install` through `scripts/hooks/install.js` via `core.hooksPath .githooks`) split fast per-commit and heavy pre-push checks: `pre-commit` runs the staged-file checks in `scripts/hooks/staged.config.js` (including ShellCheck via `scripts/hooks/shellcheck.js --warn-missing`, `cargo fmt --all --check` via `scripts/hooks/rust.js`, scoped Semgrep SAST and rule tests via `scripts/hooks/semgrep.js --warn-missing`, plus `typecheck` and `vitest related --run` on code commits, skipping both for docs-only commits), and `pre-push` runs `node scripts/git_lineage_auditor.js --branch`, `knip`, `knip --production`, `validate:duplication`, `typecheck`, `node scripts/hooks/semgrep.js --check --warn-missing`, path-gated `node scripts/hooks/shellcheck.js --all --warn-missing` (via `gate.js --pre-push-shell`), path-gated `pnpm run check:rust` (via `gate.js --pre-push-rust` on `WASM_PATHS`), and `pnpm test --run` for non-doc pushes. Dev Containers preinstall `semgrep` and `shellcheck`; on local Node-only machines without them, local git hooks warn with install instructions unless `CI` or `STRICT_HOOKS=1` is set, while explicit `pnpm run check:semgrep`, `pnpm run check:shellcheck`, `pnpm run lint:all`, `rust.js`, and CI remain fail-closed. Read `docs/adr/0044-own-git-hooks-and-staged-file-runner.md`.
- **Test Concurrency & File Isolation**: Tests interacting with build artifacts or script outputs (e.g. sitemaps) must isolate output paths via environment variables (such as `SITEMAP_OUTPUT_PATH` and `SITEMAP_DIST_DIR`) to avoid race conditions and file collisions during parallel Vitest executions; they never write into or delete the real `dist/`. Tests that run git in a temp repository first remove inherited `GIT_*` variables, which a git hook would otherwise point at the real repository.

## Verification & Definition of Done

Before declaring any implementation task complete, verify your changes using the checks that match what you touched:

1. **Standard Code Changes**: Run and ensure passing:
   - `pnpm run lint` (Node-only static suite matching CI `static-validation`: dependency license compliance, the Rust no-dependency check, the git lineage (code-to-doc pairing) audit, AST storage checks, the path invariance audit, UI catalog validation, markdown audits, static SVG path tracking, TypeScript type-checking, the package-boundary check (`scripts/check_boundaries.js`), ESLint, Knip, contrast checks, the design token audit, Prettier, and duplication checks)
   - `pnpm run lint:all` for full local CI parity (runs `pnpm run lint` plus `pnpm run check:shellcheck`, `pnpm run check:semgrep`, and `pnpm run check:rust`; requires `shellcheck`, `semgrep` from `requirements.txt`, and `rustup` for `crates/rust-toolchain.toml`)
   - `pnpm test` (Vitest test suite; use `pnpm test --run` for a single non-watch pass)
   - `pnpm run secret-scanner` (scans changed or tracked files for leaked secrets; CI passes `ALL_CHANGED_FILES`)
2. **Shell Scripts, Security Rules, or Dependency Changes**: In addition to standard checks, run:
   - `pnpm run check:shellcheck` (wraps `shellcheck` across `scripts/ci/*.sh`, `scripts/wizards/*.sh`, and `.githooks/*` when editing shell scripts or git hooks)
   - `pnpm run check:semgrep` (wraps `SEMGREP_APP_TOKEN="" semgrep ci --config=semgrep.yml --metrics=off --disable-version-check` and `pnpm run test:semgrep` when editing `semgrep.yml`, `tests/semgrep/`, or security-sensitive sinks)
   - `pnpm audit --audit-level=high` (when editing `package.json` or `pnpm-lock.yaml`)
   - `node scripts/ci/python_audit.js` (when editing `requirements.txt`, `requirements.in`, or `scripts/ci/python_audit_ignores.json`)
3. **Build, Routing, or Core Generator Changes**: In addition to standard checks, run:
   - `pnpm build` (verifies SSG pre-rendering, the bundle AST audit, and postbuild security scripts)
   - `pnpm run check-bundle-size` (enforces the gzipped bundle size and WebAssembly module budgets)
   - `pnpm run test:build` (verifies built `dist/` output, headers, and emitted assets)
   - `pnpm test:e2e` and `pnpm run test:e2e:dev` (Playwright end-to-end and development hydration verification, when modifying navigation, rendering, or input flows)
4. **Optical Transfer, Scanner, or Slow-Test Changes**: Run:
   - `pnpm run test:slow` (runs `*.slow.test.ts` and `*.bench.ts` suites; triggered in CI by `SLOW_TEST_PATHS` in `scripts/ci/ci_plan.js`: `src/packages/optical-modem/`, `src/packages/optical-transfer/`, `src/packages/qr-matrix/`, `src/packages/wasm-runtime/`, `src/wasm/modem.wasm.sha256`, `src/wasm/qr-decode.wasm`, `crates/core/`, `crates/modem/`, `crates/qr-decode/`, `tests/fixtures/modem-golden.json.gz`, `tests/foundry/differential.ts`, `tests/foundry/modemBattery.ts`, `tests/foundry/modemCorpus.ts`, `tests/utils/colourBench.ts`, `vitest.slow.config.ts`, or any `*.slow.test.ts` or `*.bench.ts` file)
5. **Rust or WebAssembly Changes** (triggered in CI by `WASM_PATHS` in `scripts/ci/ci_plan.js`: `crates/`, `src/wasm/`, `scripts/build_wasm.js`, `scripts/utils/execHelper.js`, `scripts/utils/rustWorkspace.js`, `scripts/rust_no_deps_check.js`, `package.json`, `.github/actions/setup/action.yml`, `.github/actions/rust-checks/action.yml`, `.github/workflows/main.yml`):
   - `pnpm run check:rust` (runs `cargo fmt --all --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo clippy --locked --target wasm32-unknown-unknown -- -D warnings`, `cargo test --locked` in `crates/`, and `pnpm run wasm:check` to rebuild and verify committed `src/wasm/*.wasm` modules byte-for-byte)
6. **CI runs in tiers** ([ADR 0055](./docs/adr/0055-public-repository-ci-tiers.md)): CI tiers stay in place on the public repository to keep PR feedback fast. Run the checks above locally before pushing, keep a PR in draft until it is ready (drafts skip unit tests, E2E and Lighthouse), and add the `full-e2e` label when a change may behave differently in Firefox or WebKit, since ready PRs run Chromium E2E only.
