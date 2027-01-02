/**
 * The pre-commit rules: which commands run on which staged files (ADR 0044).
 * `scripts/hooks/staged.js` reads this table.
 *
 * Each rule has a `name`, a `match` test on the staged path (POSIX, relative to
 * the repository root) and a list of commands, run in order. A command is:
 *
 * - `label`: shown in the hook output and in the failure summary.
 * - `run`: the command as an argument array. The first entry is `node` (this
 *   Node binary) or the name of a package in node_modules whose `bin` script
 *   runs with Node. No shell is involved, so file names need no quoting.
 * - `check` (optional): marks a fixer. `run` may rewrite files; `check` is the
 *   read-only form used on partly staged files, which are never rewritten.
 * - `files: false` (optional): run once without file arguments, for checks
 *   that audit a whole set of files.
 *
 * Rules run in table order, and the run stops at the first failing command.
 */

import { isShellcheckTarget } from './shellcheck.js';

/** @typedef {{ label: string, run: string[], check?: string[], files?: boolean }} StagedCommand */
/** @typedef {{ name: string, match: (file: string) => boolean, commands: StagedCommand[] }} StagedRule */

/**
 * Builds the Prettier fixer.
 * @returns {StagedCommand}
 */
const prettier = () => ({
  label: 'Prettier',
  run: ['prettier', '--write'],
  check: ['prettier', '--check'],
});

/**
 * Builds the ESLint and Prettier fixer pair for code files.
 * @returns {StagedCommand[]}
 */
const eslintAndPrettier = () => [
  {
    label: 'ESLint',
    run: ['eslint', '--fix', '--no-warn-ignored', '--max-warnings', '0'],
    check: ['eslint', '--no-warn-ignored', '--max-warnings', '0'],
  },
  prettier(),
];

/** @type {StagedRule[]} */
export default [
  {
    name: 'every staged file',
    match: () => true,
    commands: [
      { label: 'secret scanner', run: ['node', 'scripts/secret-scanner.js'] },
      {
        label: 'storage privacy auditor',
        run: ['node', 'scripts/storage_privacy_ast_auditor.js'],
      },
      {
        // Runs once on the git index: component changes and UI_CATALOG.md can land in different chunks of a large commit.
        label: 'UI catalog validator',
        run: ['node', 'scripts/validate_ui_catalog.js', '--staged'],
        files: false,
      },
      {
        label: 'static path tracker',
        run: ['node', 'scripts/static-path-tracker.js'],
      },
      {
        // Runs once on the git index: a code file and the doc it maps to can land in different chunks of a large commit.
        // --warn-broad keeps broad multi-doc type files advisory locally while security/ruleset files stay blocking; CI enforces all pairs.
        label: 'git lineage auditor',
        run: ['node', 'scripts/git_lineage_auditor.js', '--staged', '--warn-broad'],
        files: false,
      },
    ],
  },
  {
    name: 'JavaScript and TypeScript',
    match: (file) => /\.(?:js|jsx|ts|tsx|mjs|cjs)$/.test(file),
    commands: eslintAndPrettier(),
  },
  {
    name: 'ESLint config and rules',
    match: (file) => file === 'eslint.config.js' || file.startsWith('eslint/'),
    commands: [
      {
        label: 'ESLint (whole repo)',
        run: ['eslint', '.', '--max-warnings', '0'],
        files: false,
      },
    ],
  },
  {
    name: 'CSS, JSON and YAML',
    match: (file) => /\.(?:css|json|yml|yaml)$/.test(file),
    commands: [prettier()],
  },
  {
    name: 'Dependency compliance',
    match: (file) =>
      file === 'package.json' ||
      file === 'scripts/dependency_compliance.js' ||
      (/^src\/.*\.(?:js|jsx|ts|tsx|mjs|cjs)$/.test(file) && !/\.(?:test|spec)\.[jt]sx?$/.test(file)),
    commands: [
      {
        label: 'dependency compliance',
        run: ['node', 'scripts/dependency_compliance.js'],
        files: false,
      },
    ],
  },
  {
    name: 'Rust and WebAssembly',
    match: (file) =>
      file.startsWith('crates/') ||
      file.startsWith('src/wasm/') ||
      file === 'scripts/rust_no_deps_check.js' ||
      file === 'scripts/utils/rustWorkspace.js',
    commands: [
      {
        label: 'Rust no-deps check',
        run: ['node', 'scripts/rust_no_deps_check.js'],
        files: false,
      },
      {
        label: 'Cargo fmt check',
        run: ['node', 'scripts/hooks/rust.js', '--fmt-check'],
        files: false,
      },
    ],
  },
  {
    name: 'Semgrep SAST',
    match: (file) => /\.(?:js|jsx|ts|tsx|mjs|cjs)$/.test(file) && !file.startsWith('tests/semgrep/'),
    commands: [
      {
        label: 'Semgrep',
        run: ['node', 'scripts/hooks/semgrep.js', '--staged', '--warn-missing'],
      },
    ],
  },
  {
    name: 'Semgrep rules',
    match: (file) => file === 'semgrep.yml' || file === 'tests/semgrep/semgrep.tsx',
    commands: [
      {
        label: 'Semgrep rule tests',
        run: ['node', 'scripts/hooks/semgrep.js', '--test', '--warn-missing'],
        files: false,
      },
    ],
  },
  {
    name: 'Path invariance',
    match: (file) => /\.(?:js|ts|tsx|cjs|mjs|json|md)$/.test(file),
    commands: [
      {
        label: 'path invariance auditor',
        run: ['node', 'scripts/path_invariance_auditor.js'],
        files: false,
      },
    ],
  },
  {
    name: 'Package boundaries',
    match: (file) =>
      file === 'tsconfig.json' ||
      file === 'scripts/check_boundaries.js' ||
      file === 'scripts/boundaries.config.js' ||
      /^src\/.*\.(?:[cm]?[jt]sx?)$/.test(file),
    commands: [
      {
        label: 'package boundaries',
        run: ['node', 'scripts/check_boundaries.js'],
        files: false,
      },
    ],
  },
  {
    name: 'WCAG contrast',
    match: (file) => file === 'src/colors.json' || file === 'scripts/contrast_check.js',
    commands: [
      {
        label: 'contrast check',
        run: ['node', 'scripts/contrast_check.js'],
        files: false,
      },
    ],
  },
  {
    name: 'Shell scripts and git hooks',
    match: isShellcheckTarget,
    commands: [
      {
        label: 'ShellCheck',
        run: ['node', 'scripts/hooks/shellcheck.js', '--warn-missing'],
      },
    ],
  },
  {
    name: 'Guides data, crates and Markdown audit',
    match: (file) => file === 'src/data/guides.ts' || file.startsWith('crates/') || file === 'scripts/audit_markdown.js',
    commands: [
      {
        label: 'Markdown audit',
        run: ['node', 'scripts/audit_markdown.js'],
        files: false,
      },
    ],
  },
  {
    name: 'README assets',
    match: (file) => file.startsWith('docs/assets/') || file === 'scripts/readme_audit.js',
    commands: [
      {
        label: 'README audit',
        run: ['node', 'scripts/readme_audit.js'],
        files: false,
      },
    ],
  },
  {
    name: 'Documented constants',
    match: (file) =>
      file.startsWith('src/packages/scannability/') ||
      file === 'src/packages/core/security.ts' ||
      file === 'scripts/check-bundle-size.js' ||
      file === 'scripts/verify_doc_constants.ts',
    commands: [
      {
        label: 'doc constants',
        run: ['node', '--import', './scripts/utils/register-ts.js', 'scripts/verify_doc_constants.ts'],
        files: false,
      },
    ],
  },
  {
    // The docs:lint suite minus the UI catalog check, which the first rule
    // already runs on the staged files. The audits cover the whole doc set,
    // so they run once without file arguments.
    name: 'Markdown',
    match: (file) => /\.md$/.test(file),
    commands: [
      prettier(),
      {
        label: 'Markdown audit',
        run: ['node', 'scripts/audit_markdown.js'],
        files: false,
      },
      {
        label: 'ADR validator',
        run: ['node', 'scripts/validate_adrs.js'],
        files: false,
      },
      {
        label: 'README audit',
        run: ['node', 'scripts/readme_audit.js'],
        files: false,
      },
      {
        label: 'doc constants',
        run: ['node', '--import', './scripts/utils/register-ts.js', 'scripts/verify_doc_constants.ts'],
        files: false,
      },
    ],
  },
];
