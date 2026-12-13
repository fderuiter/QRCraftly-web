/**
 * Verifies that documented limits in README.md, product.md, and docs/public/SCALING.md
 * match the canonical TypeScript and build-script constants.
 *
 * Run via `pnpm run docs:lint` (and therefore `static-validation`) as well as
 * `tests/constants.test.ts` so docs-only PRs still fail CI if a documented limit
 * drifts from code.
 *
 * Usage: node --import ./scripts/utils/register-ts.js scripts/verify_doc_constants.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { SYSTEM_LIMITS } from '../src/packages/scannability';
import { IMAGE_UPLOAD_LIMITS } from '../src/packages/core/security';
import { MAX_GZIPPED_SIZE_KB, MAX_PAGE_FIRST_LOAD_KB } from './check-bundle-size.js';

const DEFAULT_REPO_ROOT = path.join(import.meta.dirname, '..');

export interface DocConstantIssue {
  file: string;
  message: string;
  hint: string;
}

/**
 * Verifies file upload limits and formats documented in README.md.
 */
export function verifyReadmeUploadLimits(readmeContent: string): DocConstantIssue[] {
  const issues: DocConstantIssue[] = [];
  const file = 'README.md';

  const expectedLogoSizeStr = `${SYSTEM_LIMITS.MAX_LOGO_SIZE * 100}%`;
  const logoSizeSnippet = `Maximum logo size is ${expectedLogoSizeStr}`;
  if (!readmeContent.includes(logoSizeSnippet)) {
    issues.push({
      file,
      message: `Missing expected logo size limit "${logoSizeSnippet}".`,
      hint: `Update ${file} to match SYSTEM_LIMITS.MAX_LOGO_SIZE (${expectedLogoSizeStr}) in src/packages/scannability.`,
    });
  }

  const expectedFormatsStr = IMAGE_UPLOAD_LIMITS.SUPPORTED_IMAGE_FORMATS.join(', ');
  const formatsSnippet = `Supported custom logo formats are ${expectedFormatsStr}`;
  if (!readmeContent.includes(formatsSnippet)) {
    issues.push({
      file,
      message: `Missing expected logo formats "${formatsSnippet}".`,
      hint: `Update ${file} to match IMAGE_UPLOAD_LIMITS.SUPPORTED_IMAGE_FORMATS in src/packages/core/security.ts.`,
    });
  }

  const maxFileSizeSnippet = `Maximum file size is ${IMAGE_UPLOAD_LIMITS.MAX_FILE_UPLOAD_MB}MB`;
  if (!readmeContent.includes(maxFileSizeSnippet)) {
    issues.push({
      file,
      message: `Missing expected file upload limit "${maxFileSizeSnippet}".`,
      hint: `Update ${file} to match IMAGE_UPLOAD_LIMITS.MAX_FILE_UPLOAD_MB in src/packages/core/security.ts.`,
    });
  }

  return issues;
}

/**
 * Verifies CI bundle size budgets documented in docs/public/SCALING.md.
 */
export function verifyScalingBundleLimits(scalingContent: string): DocConstantIssue[] {
  const issues: DocConstantIssue[] = [];
  const file = 'docs/public/SCALING.md';
  const expectedSnippets = [
    `Worst Case First Load:** ${MAX_PAGE_FIRST_LOAD_KB} KB gzipped`,
    `CI enforces a **${MAX_PAGE_FIRST_LOAD_KB} KB gzipped first-load budget per page**`,
    `A loose **${MAX_GZIPPED_SIZE_KB} KB** ceiling`,
  ];

  for (const snippet of expectedSnippets) {
    if (!scalingContent.includes(snippet)) {
      issues.push({
        file,
        message: `Missing expected bundle budget text "${snippet}".`,
        hint: `Update ${file} to match MAX_PAGE_FIRST_LOAD_KB (${MAX_PAGE_FIRST_LOAD_KB}) and MAX_GZIPPED_SIZE_KB (${MAX_GZIPPED_SIZE_KB}) in scripts/check-bundle-size.js.`,
      });
    }
  }

  return issues;
}

/**
 * Verifies CI bundle size budgets documented in README.md and product.md.
 */
export function verifyReadmeAndProductBundleLimits(readmeContent: string, productContent: string): DocConstantIssue[] {
  const issues: DocConstantIssue[] = [];

  const readmeChecks = [`exceeds ${MAX_PAGE_FIRST_LOAD_KB} KB`, `exceed ${MAX_GZIPPED_SIZE_KB} KB`];
  for (const snippet of readmeChecks) {
    if (!readmeContent.includes(snippet)) {
      issues.push({
        file: 'README.md',
        message: `Missing expected bundle budget text "${snippet}".`,
        hint: `Update README.md to match MAX_PAGE_FIRST_LOAD_KB (${MAX_PAGE_FIRST_LOAD_KB}) and MAX_GZIPPED_SIZE_KB (${MAX_GZIPPED_SIZE_KB}) in scripts/check-bundle-size.js.`,
      });
    }
  }

  if (/\b3 ?MB limit/.test(readmeContent)) {
    issues.push({
      file: 'README.md',
      message: 'Found stale "3MB limit" / "3 MB limit" reference.',
      hint: `Replace the stale 3MB reference in README.md with the current budgets (${MAX_PAGE_FIRST_LOAD_KB} KB / ${MAX_GZIPPED_SIZE_KB} KB).`,
    });
  }

  const productChecks = [`<= ${MAX_PAGE_FIRST_LOAD_KB} KB gzipped`, `<= ${MAX_GZIPPED_SIZE_KB} KB`];
  for (const snippet of productChecks) {
    if (!productContent.includes(snippet)) {
      issues.push({
        file: 'product.md',
        message: `Missing expected bundle budget text "${snippet}".`,
        hint: `Update product.md to match MAX_PAGE_FIRST_LOAD_KB (${MAX_PAGE_FIRST_LOAD_KB}) and MAX_GZIPPED_SIZE_KB (${MAX_GZIPPED_SIZE_KB}) in scripts/check-bundle-size.js.`,
      });
    }
  }

  return issues;
}

/**
 * Runs all documentation constant checks against the given repository root.
 */
export function verifyDocConstants(repoRoot: string = DEFAULT_REPO_ROOT): DocConstantIssue[] {
  const readmeContent = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const productContent = fs.readFileSync(path.join(repoRoot, 'product.md'), 'utf8');
  const scalingContent = fs.readFileSync(path.join(repoRoot, 'docs/public/SCALING.md'), 'utf8');

  return [
    ...verifyReadmeUploadLimits(readmeContent),
    ...verifyScalingBundleLimits(scalingContent),
    ...verifyReadmeAndProductBundleLimits(readmeContent, productContent),
  ];
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename) {
  const issues = verifyDocConstants();
  for (const { file, message, hint } of issues) {
    console.error(`${file}: ${message}\n  Fix: ${hint}`);
  }
  if (issues.length > 0) {
    console.error(`\n[doc-constants] ${issues.length} problem(s).`);
    process.exit(1);
  }
  console.log('[doc-constants] Documented constants in README.md, product.md, and docs/public/SCALING.md pass.');
}
