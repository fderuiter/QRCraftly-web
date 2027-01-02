---
status: accepted
---

# Our Own Git Hooks and Staged-File Runner

## Context

[ADR 0010](./0010-husky-and-lint-staged-git-guardrails.md) put two packages in charge of the pre-commit checks. Husky set `core.hooksPath` from the `prepare` script so that git ran `.husky/pre-commit`, and lint-staged mapped globs in `lint-staged.config.js` to commands on the staged files. Together they were three lockfile packages for a small job. The lint-staged config also built shell strings by hand, quoting each file name itself.

[ADR 0040](./0040-in-house-first.md) asks for our own code first, and #1175 lists both packages for replacement (#1190). The checks themselves were not in question.

## Decision

We run our git hooks with our own code, split into a fast `pre-commit` tier and a heavy whole-repository `pre-push` tier so static and security issues are caught locally without pushing developers to bypass hooks with `--no-verify`.

1. **Install.** `"prepare": "node scripts/hooks/install.js"` runs `git config core.hooksPath .githooks`. It skips quietly when `CI` is set (not `0` or `false`), when the directory has no `.git` (tarballs, Cloudflare Workers Builds, installs inside a package) and when git fails. Because `core.hooksPath` points at `.githooks/`, both `.githooks/pre-commit` and `.githooks/pre-push` activate automatically.
2. **Pre-commit hook.** `.githooks/pre-commit` is a POSIX `sh` script with `set -eu` that CI checks with ShellCheck. It runs `node scripts/hooks/staged.js`. For docs-only commits (Markdown files outside `docs/public/` and `docs/SECURITY.md`), `scripts/hooks/gate.js --pre-commit` skips `typecheck` and tests. Otherwise it runs `pnpm run typecheck` and `vitest related --run --passWithNoTests` for the staged code files (via `scripts/hooks/gate.js --run-related-tests`).
3. **Pre-push hook.** `.githooks/pre-push` is an executable POSIX `sh` script with `set -eu` that CI also checks with ShellCheck. It buffers pre-push stdin once and passes it to `scripts/hooks/gate.js`. For docs-only branch pushes (or branch deletions), `scripts/hooks/gate.js --pre-push` skips the heavy suite. Otherwise it runs `node scripts/git_lineage_auditor.js --branch`, `pnpm exec knip`, `pnpm exec knip --production`, `pnpm run validate:duplication`, `pnpm run typecheck`, `node scripts/hooks/semgrep.js --check --warn-missing`, path-gated `node scripts/hooks/shellcheck.js --all --warn-missing` (when `gate.js --pre-push-shell` detects shell script or hook changes), path-gated `pnpm run check:rust` (when `gate.js --pre-push-rust` detects changes matching `WASM_PATHS` from `scripts/ci/ci_plan.js`), and `pnpm test --run`.
4. **Rules.** `scripts/hooks/staged.config.js` holds the staged-file rule table: the secret scanner, storage auditor, UI catalog validator, static path tracker and lineage auditor on every staged file; ESLint (`--fix --no-warn-ignored --max-warnings 0`) and Prettier `--write` on JavaScript and TypeScript; Prettier on CSS, JSON and YAML; path-gated whole-set static checks (`scripts/dependency_compliance.js`, `scripts/rust_no_deps_check.js`, `scripts/path_invariance_auditor.js`, `scripts/check_boundaries.js`, and `scripts/contrast_check.js`); a Node `cargo` wrapper (`scripts/hooks/rust.js --fmt-check`) running `cargo fmt --all --check` on staged Rust/WASM changes; a Node `semgrep` wrapper (`scripts/hooks/semgrep.js`) running scoped Semgrep SAST (`--staged --warn-missing`) on staged JS/TS files and Semgrep rule tests (`--test --warn-missing`) when `semgrep.yml` or `tests/semgrep/semgrep.tsx` changes; a Node `shellcheck` wrapper (`scripts/hooks/shellcheck.js --warn-missing`) on `scripts/ci/*.sh`, `scripts/wizards/*.sh` and `.githooks/*`; and Prettier plus the Markdown, ADR and README audits on Markdown. All three external-tool wrappers execute with `shell: false` via `scripts/utils/execHelper.js`. In local git hooks, `semgrep.js` and `shellcheck.js` pass `--warn-missing` so a missing binary (`ENOENT`) emits a warning with install instructions and exits 0 when `CI` and `STRICT_HOOKS` are unset or false, while non-`ENOENT` spawn errors and scanner findings always fail non-zero. Explicit `package.json` scripts (`check:shellcheck`, `check:semgrep`, `check:rust`, and `lint:all`), `STRICT_HOOKS=1`, and CI runs always fail closed with exit code 1 when a required binary is missing.
5. **Runner.** `scripts/hooks/staged.js` reads the staged files with `git diff --cached --name-only -z --diff-filter=ACMR` and runs the rules in order through `scripts/utils/execHelper.js`:
   - Commands get argument arrays, never shell strings, so quotes, spaces and Windows paths need no escaping. `node` is the running Node binary; any other command is the `bin` script of a package in `node_modules`, run with Node, so no `.cmd` shims are involved.
   - File lists are split into chunks that keep each command line under 7,000 characters, below the Windows limit of 8,191.
   - A file with staged and unstaged changes is never rewritten. Fixers run in their read-only form on it (`eslint` without `--fix` with `--max-warnings 0`, `prettier --check`), and a failure names the file and suggests `git add -p` or a manual fix.
   - A fully staged file that a fixer changed is staged again with `git add -- <files>`.
   - The run stops at the first failing command, prints which command failed on which files, and exits with code 1.

## Rationale

The installer, runner, gate helper, ShellCheck wrapper and rule table are owned and tested in-house (`tests/hooks/`), against three third-party packages. Owning it also fixes two weak spots of the old setup. Lint-staged stashed unstaged changes and restored them after the fixers ran, which could leave a conflict behind. We never touch the unstaged part of a file, so there is nothing to restore. File names also no longer pass through hand-written shell quoting. Splitting fast staged checks + related tests (`pre-commit`) from heavy whole-repo checks + full unit suite (`pre-push`) keeps commits fast while preserving full verification before code reaches GitHub (including draft pull requests, where CI skips unit tests).

## Consequences

- `husky` and `lint-staged` are gone from `package.json` and the lockfile, and `.husky/` and `lint-staged.config.js` are deleted.
- Existing clones switch over on their next `pnpm install`. Until then `core.hooksPath` still points at the old, untracked `.husky/_` folder.
- A partly staged file that fails a fixer's check blocks the commit until it is staged whole or fixed by hand. Lint-staged would have fixed the staged part.
- `git commit --no-verify` and `git push --no-verify` still skip the local hooks. CI runs every check again (`pnpm run lint`, `pnpm test`), so the hooks are a local convenience, not the merge gate.
- `.devcontainer/devcontainer.json` preinstalls pinned `semgrep` (from `requirements.txt` in a dedicated Python 3.11 virtualenv on `PATH`) and `shellcheck`, so Codespaces and Dev Container sessions execute both scanners automatically in git hooks. On local Node-only machines without `semgrep` or `shellcheck`, git hooks warn with install instructions and continue while CI still enforces both scanners; contributors who want fail-closed local hooks can set `STRICT_HOOKS=1` or run `pnpm run check:semgrep`, `pnpm run check:shellcheck`, or `pnpm run lint:all`. Rust/WASM changes still require `rustup` (for the toolchain pinned in `crates/rust-toolchain.toml`). Python dependency auditing (`pip-audit` via `scripts/ci/python_audit.js`) remains outside git hooks.
- The term is in `CONTEXT.md` under **Git Guardrails**.
