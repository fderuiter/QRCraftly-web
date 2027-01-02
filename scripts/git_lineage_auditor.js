import path from 'path';
import {
  decodeGitPath,
  parseGitStatus,
  parseGitDiff,
  parseGitDiffNul,
  parseArgs as parseSharedArgs,
  classifyCiEnvironment,
  FIX_NO_GIT,
  resolveChangedFiles,
} from './utils/gitChanges.js';

export { decodeGitPath, parseGitStatus, parseGitDiff, parseGitDiffNul };

const repoRoot = path.join(import.meta.dirname, '..');

export const MAPPING = {
  'src/packages/scannability/lib/sharedContract.ts': 'docs/public/SCALING.md',
  'src/components/InputPanel.tsx': 'src/components/inputs/README.md',
  // src/types.ts only defines visual BrandTemplate interfaces, not security or compliance contracts.
  'src/types.ts': 'src/components/inputs/README.md',
  'src/packages/core/types.ts': ['docs/SECURITY.md', 'docs/public/COMPLIANCE.md', 'src/components/inputs/README.md'],
  'src/packages/qr-payload/lib/types.ts': ['docs/SECURITY.md', 'docs/public/COMPLIANCE.md', 'src/components/inputs/README.md'],
  'src/packages/wallet-pass/lib/google.ts': 'docs/public/COMPLIANCE.md',
  'src/packages/wallet-pass/lib/pkpass.ts': 'docs/public/COMPLIANCE.md',
  'src/packages/bulk-csv/contactFiles.ts': 'docs/public/COMPLIANCE.md',
  'crates/Cargo.toml': 'docs/public/COMPLIANCE.md',
  'semgrep.yml': ['docs/SECURITY.md', 'docs/public/COMPLIANCE.md'],
  // colors.json holds the palette values behind the design tokens and QR presets; only the style guide documents them.
  'src/colors.json': 'docs/public/STYLE_GUIDE.md',
  'src/packages/scannability/worker.ts': 'docs/public/SCALING.md',
  'src/packages/core/security.ts': 'docs/SECURITY.md',
  '.github/rulesets/main.json': '.github/rulesets/README.md',
  '.github/rulesets/main-merge-queue.json': '.github/rulesets/README.md',
  '.github/rulesets/production.json': '.github/rulesets/README.md'
};

/**
 * Broad multi-doc type/contract files that emit non-blocking advisories when
 * `--warn-broad` is passed during local pre-commit runs. Security-critical files
 * (`src/packages/core/security.ts`, `semgrep.yml`) and ruleset files
 * (`.github/rulesets/*.json`) are never advisory.
 */
export const BROAD_ADVISORY_FILES = new Set([
  'src/packages/core/types.ts',
  'src/packages/qr-payload/lib/types.ts',
]);

/**
 * Checks whether a normalized path is a tracked key in `MAPPING`.
 * @param {string} normalizedPath
 * @returns {boolean}
 */
function isMappedPath(normalizedPath) {
  return Object.prototype.hasOwnProperty.call(MAPPING, normalizedPath);
}

/**
 * Parses positional CLI arguments into normalized file paths, preserving `MAPPING` keys with spaces.
 * @param {string[]} args
 * @param {{ repoRoot?: string }} [options]
 * @returns {string[]}
 */
export function parseArgs(args, options = {}) {
  return parseSharedArgs(args, { repoRoot, isKnownPath: isMappedPath, ...options });
}

/**
 * Checks for missing documentation updates given a set of modified files.
 * @param {Set<string>} modifiedFiles 
 * @returns {Array<{codeFile: string, docFile: string}>} Array of missing documentation updates
 */
export function checkLineage(modifiedFiles) {
  const missingUpdates = [];
  
  for (const [codeFile, targets] of Object.entries(MAPPING)) {
    if (modifiedFiles.has(codeFile)) {
      const docFiles = Array.isArray(targets) ? targets : [targets];
      for (const docFile of docFiles) {
        if (!modifiedFiles.has(docFile)) {
          missingUpdates.push({ codeFile, docFile });
        }
      }
    }
  }
  return missingUpdates;
}

export function runAuditor(options = {}) {
  const exit = options.exit || process.exit;

  try {
    const resolution = resolveChangedFiles({
      logPrefix: '[Lineage Auditor]',
      scriptPath: 'scripts/git_lineage_auditor.js',
      preferExplicitArgsInCi: false,
      execSync: options.execSync,
      existsSync: options.existsSync,
      repoRoot: options.repoRoot || repoRoot,
      env: options.env,
      argv: options.argv,
      isKnownPath: isMappedPath,
    });

    if (resolution.status === 'error') {
      exit(1);
      return;
    }

    if (resolution.status === 'skip') {
      return;
    }

    const missing = checkLineage(resolution.files);
    const args = (options.argv || process.argv).slice(2);
    const { isCI } = classifyCiEnvironment(options.env);
    const warnBroad = args.includes('--warn-broad') && !isCI;

    const advisory = warnBroad
      ? missing.filter(({ codeFile }) => BROAD_ADVISORY_FILES.has(codeFile))
      : [];
    const blocking = warnBroad
      ? missing.filter(({ codeFile }) => !BROAD_ADVISORY_FILES.has(codeFile))
      : missing;

    if (advisory.length > 0) {
      console.warn('\n⚠️ [Lineage Auditor] Advisory Documentation Reminder (--warn-broad):');
      for (const { codeFile, docFile } of advisory) {
        console.warn(`  - '${codeFile}' changed without '${docFile}'.`);
      }
      console.warn('Note: `pnpm run lint` and CI still enforce these doc pairs before merge.');
      console.warn('');
    }

    if (blocking.length > 0) {
      console.error(`\n❌ [Lineage Auditor] Missing Documentation Update!`);
      for (const { codeFile, docFile } of blocking) {
        console.error(`The core contract file '${codeFile}' was modified, but its mapped documentation guide '${docFile}' was not.`);
        console.error(`To resolve this block, please update: ${docFile}`);
      }
      console.error('Fix: change each listed doc in the same pull request. The pairs are in MAPPING in scripts/git_lineage_auditor.js.');
      console.error('');
      exit(1);
      return;
    }

    if (advisory.length === 0) {
      console.log('[Lineage Auditor] Lineage check passed successfully.');
    }
  } catch (error) {
    console.error('❌ [Lineage Auditor] Unexpected error during lineage check:', error.message || error);
    console.error(FIX_NO_GIT);
    exit(1);
    return;
  }
}

// Only run automatically if executed directly
if (process.argv[1] && (process.argv[1] === import.meta.filename || process.argv[1].endsWith('git_lineage_auditor.js'))) {
  runAuditor();
}
