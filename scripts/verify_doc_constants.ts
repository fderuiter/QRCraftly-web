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
import {
  MAX_GZIPPED_SIZE_KB,
  MAX_PAGE_FIRST_LOAD_KB,
  MAX_PAGE_FIRST_LOAD_WITH_WASM_KB,
  WASM_MODULE_BUDGETS_KB,
  checkWasmModuleBudgets,
} from './check-bundle-size.js';
import { UNCOMMITTED_MODULES } from './utils/rustWorkspace.js';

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
    `${MAX_PAGE_FIRST_LOAD_WITH_WASM_KB} KB with the WebAssembly it fetches on open`,
    `CI enforces a **${MAX_PAGE_FIRST_LOAD_KB} KB gzipped first-load budget per page**`,
    `lowered to **${MAX_PAGE_FIRST_LOAD_WITH_WASM_KB} KB**`,
    `A loose **${MAX_GZIPPED_SIZE_KB} KB** ceiling`,
  ];

  for (const snippet of expectedSnippets) {
    if (!scalingContent.includes(snippet)) {
      issues.push({
        file,
        message: `Missing expected bundle budget text "${snippet}".`,
        hint: `Update ${file} to match MAX_PAGE_FIRST_LOAD_KB (${MAX_PAGE_FIRST_LOAD_KB}), MAX_PAGE_FIRST_LOAD_WITH_WASM_KB (${MAX_PAGE_FIRST_LOAD_WITH_WASM_KB}), and MAX_GZIPPED_SIZE_KB (${MAX_GZIPPED_SIZE_KB}) in scripts/check-bundle-size.js.`,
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

  const readmeChecks = [
    `exceeds ${MAX_PAGE_FIRST_LOAD_KB} KB`,
    `or ${MAX_PAGE_FIRST_LOAD_WITH_WASM_KB} KB once the Rust modules`,
    `exceed ${MAX_GZIPPED_SIZE_KB} KB`,
  ];
  for (const snippet of readmeChecks) {
    if (!readmeContent.includes(snippet)) {
      issues.push({
        file: 'README.md',
        message: `Missing expected bundle budget text "${snippet}".`,
        hint: `Update README.md to match MAX_PAGE_FIRST_LOAD_KB (${MAX_PAGE_FIRST_LOAD_KB}), MAX_PAGE_FIRST_LOAD_WITH_WASM_KB (${MAX_PAGE_FIRST_LOAD_WITH_WASM_KB}), and MAX_GZIPPED_SIZE_KB (${MAX_GZIPPED_SIZE_KB}) in scripts/check-bundle-size.js.`,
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
 * Formats a byte count in kibibytes with two decimal places, matching scripts/check-bundle-size.js.
 */
function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

/**
 * Parses Markdown table rows whose first cell starts with a backtick-quoted crate name.
 */
function parseCrateReferenceRows(rustMdContent: string): Map<string, string[]> {
  const rows = new Map<string, string[]>();
  for (const line of rustMdContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) continue;
    const cells = trimmed
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());
    if (cells.length < 7) continue;
    const match = /^`([a-z0-9_-]+)`/.exec(cells[0] ?? '');
    if (match && match[1]) {
      rows.set(match[1], cells);
    }
  }
  return rows;
}

/**
 * Verifies that docs/RUST.md documents every WebAssembly module's budget from
 * WASM_MODULE_BUDGETS_KB and the current measured raw and gzipped sizes of committed
 * modules from checkWasmModuleBudgets().
 */
export function verifyRustWasmDocs(
  rustMdContent: string,
  wasmReport: ReturnType<typeof checkWasmModuleBudgets> = checkWasmModuleBudgets(),
  budgets: Record<string, number> = WASM_MODULE_BUDGETS_KB,
): DocConstantIssue[] {
  const issues: DocConstantIssue[] = [];
  const file = 'docs/RUST.md';
  const rows = parseCrateReferenceRows(rustMdContent);
  const measuredByName = new Map(wasmReport.modules.map((mod) => [mod.name, mod]));

  for (const [name, budgetKb] of Object.entries(budgets)) {
    const cells = rows.get(name);
    if (!cells) {
      issues.push({
        file,
        message: `Missing crate reference table row for WebAssembly module "${name}".`,
        hint: `Add a row for \`${name}\` to the Crate reference table in ${file}.`,
      });
      continue;
    }

    const rawCell = cells[4] ?? '';
    const gzipCell = cells[5] ?? '';
    const budgetCell = cells[6] ?? '';
    const expectedBudget = `${budgetKb} KB`;

    if (budgetCell !== expectedBudget) {
      issues.push({
        file,
        message: `Budget for "${name}" is "${budgetCell}", expected "${expectedBudget}".`,
        hint: `Update the Budget column for \`${name}\` in ${file} to match WASM_MODULE_BUDGETS_KB in scripts/check-bundle-size.js.`,
      });
    }

    if (UNCOMMITTED_MODULES.has(name)) {
      if (!/on-demand/i.test(gzipCell) || !gzipCell.includes('.wasm.sha256')) {
        issues.push({
          file,
          message: `On-demand module "${name}" must be documented as on-demand with its .wasm.sha256 sidecar (got "${gzipCell}").`,
          hint: `Document \`${name}\` as on-demand with a committed .wasm.sha256 sidecar in ${file}.`,
        });
      }
      continue;
    }

    const measured = measuredByName.get(name);
    if (!measured) {
      issues.push({
        file,
        message: `Committed WebAssembly module "${name}" was not found by checkWasmModuleBudgets().`,
        hint: `Ensure src/wasm/${name}.wasm exists or update UNCOMMITTED_MODULES in scripts/utils/rustWorkspace.js.`,
      });
      continue;
    }

    const expectedRaw = formatKb(measured.rawSize);
    if (rawCell !== expectedRaw) {
      issues.push({
        file,
        message: `Raw size for "${name}" is "${rawCell}", expected "${expectedRaw}".`,
        hint: `Update the Raw size column for \`${name}\` in ${file} to match checkWasmModuleBudgets().`,
      });
    }

    const expectedGzip = formatKb(measured.gzipSize);
    if (gzipCell !== expectedGzip) {
      issues.push({
        file,
        message: `Gzipped size for "${name}" is "${gzipCell}", expected "${expectedGzip}".`,
        hint: `Update the Gzipped size column for \`${name}\` in ${file} to match checkWasmModuleBudgets().`,
      });
    }
  }

  return issues;
}

/**
 * Verifies that README.md surfaces the current measured gzipped size range of committed
 * WebAssembly modules from checkWasmModuleBudgets().
 */
export function verifyReadmeWasmRange(
  readmeContent: string,
  wasmReport: ReturnType<typeof checkWasmModuleBudgets> = checkWasmModuleBudgets(),
): DocConstantIssue[] {
  const committed = wasmReport.modules.filter((mod) => !UNCOMMITTED_MODULES.has(mod.name));
  if (committed.length === 0) return [];

  const gzipSizes = committed.map((mod) => mod.gzipSize);
  const minGzip = Math.min(...gzipSizes);
  const maxGzip = Math.max(...gzipSizes);
  const expectedRange = `${formatKb(minGzip)} to ${formatKb(maxGzip)}`;

  if (!readmeContent.includes(expectedRange)) {
    return [
      {
        file: 'README.md',
        message: `Missing expected committed WebAssembly gzipped size range "${expectedRange}".`,
        hint: `Update the Rust and WebAssembly row in README.md to match checkWasmModuleBudgets() (${expectedRange}).`,
      },
    ];
  }

  return [];
}

/**
 * Runs all documentation constant checks against the given repository root.
 */
export function verifyDocConstants(repoRoot: string = DEFAULT_REPO_ROOT): DocConstantIssue[] {
  const readmeContent = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const productContent = fs.readFileSync(path.join(repoRoot, 'product.md'), 'utf8');
  const scalingContent = fs.readFileSync(path.join(repoRoot, 'docs/public/SCALING.md'), 'utf8');
  const rustMdContent = fs.readFileSync(path.join(repoRoot, 'docs/RUST.md'), 'utf8');
  const wasmReport = checkWasmModuleBudgets(path.join(repoRoot, 'src/wasm'));

  return [
    ...verifyReadmeUploadLimits(readmeContent),
    ...verifyScalingBundleLimits(scalingContent),
    ...verifyReadmeAndProductBundleLimits(readmeContent, productContent),
    ...verifyRustWasmDocs(rustMdContent, wasmReport),
    ...verifyReadmeWasmRange(readmeContent, wasmReport),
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
  console.log('[doc-constants] Documented constants in README.md, product.md, docs/public/SCALING.md, and docs/RUST.md pass.');
}
