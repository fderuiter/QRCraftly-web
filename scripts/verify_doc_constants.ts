/**
 * Verifies that documented limits, guardrail settings, compliance disclosures,
 * and release versions in README.md, product.md, docs/public/COMPLIANCE.md,
 * docs/public/SCALING.md, docs/public/SELF_HOSTING.md, docs/RUST.md, AGENTS.md,
 * and CONTRIBUTING.md match the canonical TypeScript, package.json, config,
 * hook, and build-script constants.
 *
 * Run via `pnpm run docs:lint` (and therefore `static-validation`) as well as
 * `tests/constants.test.ts` so docs-only PRs still fail CI if a documented limit,
 * guardrail flag, compliance disclosure, or release tag drifts from code.
 *
 * Usage: node --import ./scripts/utils/register-ts.js scripts/verify_doc_constants.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { SYSTEM_LIMITS } from '../src/packages/scannability';
import { IMAGE_UPLOAD_LIMITS } from '../src/packages/core/security';
import { SocialPlatform } from '../src/packages/qr-payload/core';
import { GOOGLE_SAVE_URL } from '../src/packages/wallet-pass/lib/google';
import {
  MAX_GZIPPED_SIZE_KB,
  MAX_PAGE_FIRST_LOAD_KB,
  MAX_PAGE_FIRST_LOAD_WITH_WASM_KB,
  WASM_MODULE_BUDGETS_KB,
  checkWasmModuleBudgets,
} from './check-bundle-size.js';
import { compareVersions, parseTagVersion } from './release_engine.js';
import { UNCOMMITTED_MODULES } from './utils/rustWorkspace.js';

const DEFAULT_REPO_ROOT = path.join(import.meta.dirname, '..');

/**
 * First GitHub Release that ships `MANIFEST.sha256` and bundled `deploy/` configs
 * inside `qrcraftly-vX.Y.Z.tar.gz`.
 */
export const MIN_SELF_HOSTING_RELEASE_VERSION = 'v0.18.0';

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
 * Extracts concrete example release tags (such as `for example \`v0.18.0\``,
 * `VERSION=v0.18.0`, download URLs, archive filenames, or `gh release download`
 * invocations) from docs/public/SELF_HOSTING.md while ignoring historical
 * compatibility notes referencing older releases.
 */
export function extractSelfHostingExampleTags(selfHostingContent: string): string[] {
  const patterns = [
    /\b(?:for example|e\.g\.?,?)\s+`?(v\d+\.\d+\.\d+)`?/gi,
    /\bVERSION=["']?(v\d+\.\d+\.\d+)["']?/g,
    /\/releases\/download\/(v\d+\.\d+\.\d+)\b/g,
    /\bqrcraftly-(v\d+\.\d+\.\d+)\.tar\.gz\b/g,
    /\bgh\s+release\s+download\s+["']?(v\d+\.\d+\.\d+)["']?/g,
  ];
  const tags: string[] = [];
  for (const pattern of patterns) {
    for (const match of selfHostingContent.matchAll(pattern)) {
      if (match[1]) {
        tags.push(match[1]);
      }
    }
  }
  return tags;
}

/**
 * Verifies that docs/public/SELF_HOSTING.md documents the minimum release version
 * that ships `MANIFEST.sha256` and bundled `deploy/` configs, and that every
 * concrete example tag is at least `minAssetVersion` and does not exceed the
 * current `package.json` version (or `minAssetVersion` while preparing that
 * minimum release).
 */
export function verifySelfHostingReleaseVersion(
  selfHostingContent: string,
  packageJsonVersion: string,
  minAssetVersion: string = MIN_SELF_HOSTING_RELEASE_VERSION,
): DocConstantIssue[] {
  const issues: DocConstantIssue[] = [];
  const file = 'docs/public/SELF_HOSTING.md';

  if (!selfHostingContent.includes(minAssetVersion)) {
    issues.push({
      file,
      message: `Missing minimum asset release version "${minAssetVersion}".`,
      hint: `Document that MANIFEST.sha256 and deploy/ configs ship starting with ${minAssetVersion} in ${file}.`,
    });
  }

  const exampleTags = extractSelfHostingExampleTags(selfHostingContent);
  if (exampleTags.length === 0) {
    issues.push({
      file,
      message: 'No concrete example release tag found in self-hosting documentation.',
      hint: `Include an example release tag (for example \`${minAssetVersion}\`) in ${file}.`,
    });
    return issues;
  }

  const minVersion = parseTagVersion(minAssetVersion);
  const pkgVersion = parseTagVersion(packageJsonVersion);
  const normalizedPkgTag = `v${packageJsonVersion.replace(/^v/, '')}`;
  const isPkgAtLeastMin = compareVersions(pkgVersion, minVersion) >= 0;
  const maxVersion = isPkgAtLeastMin ? pkgVersion : minVersion;
  const maxVersionLabel = isPkgAtLeastMin ? normalizedPkgTag : minAssetVersion;

  for (const tag of exampleTags) {
    const tagVersion = parseTagVersion(tag);
    if (compareVersions(tagVersion, minVersion) < 0) {
      issues.push({
        file,
        message: `Example release tag "${tag}" is older than the minimum supported asset release version "${minAssetVersion}".`,
        hint: `Update the example tag in ${file} to at least ${minAssetVersion} (earlier releases do not include MANIFEST.sha256 or deploy/ configs).`,
      });
    } else if (compareVersions(tagVersion, maxVersion) > 0) {
      issues.push({
        file,
        message: `Example release tag "${tag}" exceeds the current package.json version "${normalizedPkgTag}".`,
        hint: `Update the example tag in ${file} so it does not exceed ${maxVersionLabel}.`,
      });
    }
  }

  return issues;
}

/**
 * Strips matching surrounding single or double quotes from a shell argument.
 */
function stripShellQuotes(arg: string): string {
  if (
    (arg.startsWith('"') && arg.endsWith('"')) ||
    (arg.startsWith("'") && arg.endsWith("'"))
  ) {
    return arg.slice(1, -1);
  }
  return arg;
}

/**
 * Normalizes a release asset template (such as `qrcraftly-v${VERSION}.tar.gz`)
 * into canonical `vX.Y.Z` placeholder form.
 */
function normalizeReleaseAssetTemplate(rawAsset: string): string {
  return rawAsset
    .replaceAll('v${VERSION}', 'vX.Y.Z')
    .replaceAll('v$VERSION', 'vX.Y.Z');
}

/**
 * Parses the release assets hashed into `SHA256SUMS` in `.github/workflows/release.yml`
 * and returns them in canonical `vX.Y.Z` placeholder form (e.g. `qrcraftly-vX.Y.Z.tar.gz`,
 * `MANIFEST.sha256`, `qrcraftly-vX.Y.Z.cdx.json`). Fails closed by throwing on missing
 * `SHA256SUMS` commands or unresolved shell variables.
 */
export function extractReleaseSha256SumsAssets(releaseWorkflowContent: string): string[] {
  const shellVars = new Map<string, string>();
  const assets: string[] = [];
  const seen = new Set<string>();
  let matchedChecksumCommand = false;

  for (const line of releaseWorkflowContent.split(/\r?\n/)) {
    const varMatch = /^\s*([A-Z][A-Z0-9_]*)=([^\s#]+)\s*$/.exec(line);
    if (varMatch && varMatch[1] && varMatch[2]) {
      shellVars.set(varMatch[1], stripShellQuotes(varMatch[2]));
      continue;
    }

    const shaMatch = /^\s*sha256sum\s+(.+?)\s*>>?\s*["']?SHA256SUMS["']?\s*$/.exec(line);
    if (!shaMatch || !shaMatch[1]) continue;

    matchedChecksumCommand = true;
    const args = shaMatch[1].trim().split(/\s+/);
    for (const rawArg of args) {
      const arg = stripShellQuotes(rawArg);
      if (!arg || arg.startsWith('-')) continue;

      let resolved = arg;
      const simpleVarMatch = /^\$(?:\{([A-Z][A-Z0-9_]*)\}|([A-Z][A-Z0-9_]*))$/.exec(arg);
      if (simpleVarMatch) {
        const varName = simpleVarMatch[1] ?? simpleVarMatch[2] ?? '';
        const value = shellVars.get(varName);
        if (!value) {
          throw new Error(
            `.github/workflows/release.yml references unresolved shell variable "${arg}" when writing SHA256SUMS.`,
          );
        }
        resolved = value;
      }

      const canonical = normalizeReleaseAssetTemplate(resolved);
      if (canonical.includes('$')) {
        throw new Error(
          `.github/workflows/release.yml contains unresolved placeholder in SHA256SUMS entry "${resolved}".`,
        );
      }

      if (!seen.has(canonical)) {
        seen.add(canonical);
        assets.push(canonical);
      }
    }
  }

  if (!matchedChecksumCommand || assets.length === 0) {
    throw new Error(
      '.github/workflows/release.yml is missing a "sha256sum ... > SHA256SUMS" command with hashed release assets.',
    );
  }

  return assets;
}

/**
 * Extracts fenced code blocks from Markdown content without third-party parsers.
 */
function extractFencedCodeBlocks(markdownContent: string): string[] {
  const blocks: string[] = [];
  let inBlock = false;
  let currentLines: string[] = [];

  for (const line of markdownContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (inBlock) {
        blocks.push(currentLines.join('\n'));
        currentLines = [];
        inBlock = false;
      } else {
        inBlock = true;
      }
      continue;
    }
    if (inBlock) {
      currentLines.push(line);
    }
  }

  return blocks;
}

/**
 * Extracts the download step (step 1) from the `## Air-gapped intranet hosting` section.
 */
function extractAirGappedDownloadStep(selfHostingContent: string): string | null {
  const lines = selfHostingContent.split(/\r?\n/);
  let inAirGappedSection = false;
  let inStepOne = false;
  const stepLines: string[] = [];

  for (const line of lines) {
    if (/^##\s+Air-gapped intranet hosting\b/i.test(line)) {
      inAirGappedSection = true;
      continue;
    }
    if (inAirGappedSection && /^##\s+/.test(line)) {
      break;
    }
    if (!inAirGappedSection) continue;

    if (!inStepOne) {
      if (/^\s*1\.\s+/.test(line)) {
        inStepOne = true;
        stepLines.push(line);
      }
    } else if (/^\s*2\.\s+/.test(line)) {
      break;
    } else {
      stepLines.push(line);
    }
  }

  return stepLines.length > 0 ? stepLines.join('\n') : null;
}

/**
 * Verifies that every release asset hashed into `SHA256SUMS` in `.github/workflows/release.yml`
 * is downloaded in `docs/public/SELF_HOSTING.md` across the `curl`, `gh release download`,
 * and air-gapped download instructions.
 */
export function verifySelfHostingSha256SumsParity(
  selfHostingContent: string,
  releaseWorkflowContent: string,
): DocConstantIssue[] {
  const issues: DocConstantIssue[] = [];
  const file = 'docs/public/SELF_HOSTING.md';
  const hashedAssets = extractReleaseSha256SumsAssets(releaseWorkflowContent);

  const codeBlocks = extractFencedCodeBlocks(selfHostingContent);
  const curlBlock = codeBlocks.find((block) =>
    block.split(/\r?\n/).some((line) => /^\s*curl\s+/.test(line) && line.includes('SHA256SUMS')),
  );
  const ghDownloadBlock = codeBlocks.find((block) => block.includes('gh release download'));
  const airGappedDownloadStep = extractAirGappedDownloadStep(selfHostingContent);

  if (!curlBlock) {
    issues.push({
      file,
      message: 'Missing curl release download code block in self-hosting documentation.',
      hint: `Ensure ${file} includes a fenced bash block that downloads SHA256SUMS and every hashed release asset with curl.`,
    });
  }

  if (!ghDownloadBlock) {
    issues.push({
      file,
      message: 'Missing "gh release download" code block in self-hosting documentation.',
      hint: `Ensure ${file} includes a fenced bash block that downloads SHA256SUMS and every hashed release asset with gh release download.`,
    });
  }

  if (!airGappedDownloadStep) {
    issues.push({
      file,
      message: 'Missing air-gapped download step in self-hosting documentation.',
      hint: `Ensure ${file} includes step 1 under "## Air-gapped intranet hosting" listing every asset hashed into SHA256SUMS.`,
    });
  }

  for (const asset of hashedAssets) {
    const shellAsset = asset.replaceAll('vX.Y.Z', '${VERSION}');

    if (curlBlock) {
      const hasCurlDownload = curlBlock
        .split(/\r?\n/)
        .some(
          (line) =>
            /^\s*curl\s+/.test(line) &&
            (line.includes(`/${shellAsset}`) || line.includes(`/${asset}`)),
        );
      if (!hasCurlDownload) {
        issues.push({
          file,
          message: `Release asset "${asset}" is hashed into SHA256SUMS in .github/workflows/release.yml but missing from the curl download block.`,
          hint: `Add \`curl -fsSLO "\${BASE}/${shellAsset}"\` to the curl download block in ${file}.`,
        });
      }
    }

    if (ghDownloadBlock) {
      const ghCandidates = [
        `--pattern "${shellAsset}"`,
        `--pattern '${shellAsset}'`,
        `--pattern ${shellAsset}`,
        `--pattern "${asset}"`,
        `--pattern '${asset}'`,
        `--pattern ${asset}`,
      ];
      const hasGhDownload = ghCandidates.some((candidate) => ghDownloadBlock.includes(candidate));
      if (!hasGhDownload) {
        issues.push({
          file,
          message: `Release asset "${asset}" is hashed into SHA256SUMS in .github/workflows/release.yml but missing from the "gh release download" block.`,
          hint: `Add \`--pattern "${shellAsset}"\` to the "gh release download" block in ${file}.`,
        });
      }
    }

    if (airGappedDownloadStep) {
      const hasAirGappedDownload =
        airGappedDownloadStep.includes(asset) || airGappedDownloadStep.includes(shellAsset);
      if (!hasAirGappedDownload) {
        issues.push({
          file,
          message: `Release asset "${asset}" is hashed into SHA256SUMS in .github/workflows/release.yml but missing from the air-gapped download instructions.`,
          hint: `Add \`${asset}\` to step 1 under "## Air-gapped intranet hosting" in ${file}.`,
        });
      }
    }
  }

  return issues;
}

/**
 * Reads the package version string from package.json.
 */
function readPackageJsonVersion(repoRoot: string): string {
  const raw = fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || !('version' in parsed) || typeof parsed.version !== 'string') {
    throw new Error('package.json is missing a string "version" field.');
  }
  return parsed.version;
}

/**
 * Reads the numeric duplication threshold from .jscpd.json.
 */
function readJscpdThreshold(repoRoot: string): number {
  const raw = fs.readFileSync(path.join(repoRoot, '.jscpd.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('threshold' in parsed) ||
    typeof parsed.threshold !== 'number'
  ) {
    throw new Error('.jscpd.json is missing a numeric "threshold" field.');
  }
  return parsed.threshold;
}

/**
 * Extracts the active production Knip command from .githooks/pre-push.
 */
export function extractPrePushProductionKnipCommand(prePushContent: string): string {
  for (const line of prePushContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('pnpm exec knip --production')) {
      return trimmed;
    }
  }
  throw new Error('.githooks/pre-push is missing a "pnpm exec knip --production" command.');
}

/**
 * Verifies that AGENTS.md cites the active .jscpd.json duplication threshold and
 * that CONTRIBUTING.md documents the active production Knip command from
 * .githooks/pre-push without the stale `--include files` flag.
 */
export function verifyGuardrailDocs(
  agentsMdContent: string,
  contributingMdContent: string,
  jscpdThreshold: number,
  prePushContent: string,
): DocConstantIssue[] {
  const issues: DocConstantIssue[] = [];

  const thresholdSnippet = `below \`${jscpdThreshold}\` (\`.jscpd.json\`)`;
  if (!agentsMdContent.includes(thresholdSnippet)) {
    issues.push({
      file: 'AGENTS.md',
      message: `Missing expected duplication threshold "${thresholdSnippet}".`,
      hint: `Update AGENTS.md to cite the active .jscpd.json threshold (${jscpdThreshold}).`,
    });
  }

  const expectedKnipCommand = extractPrePushProductionKnipCommand(prePushContent);
  if (!expectedKnipCommand.includes('--include files') && /\bknip\s+--production\s+--include\s+files\b/.test(contributingMdContent)) {
    issues.push({
      file: 'CONTRIBUTING.md',
      message: 'Found stale "knip --production --include files" flag.',
      hint: `Replace the stale Knip command in CONTRIBUTING.md with \`${expectedKnipCommand}\` to match .githooks/pre-push and scripts/lint.js.`,
    });
  } else if (!contributingMdContent.includes(`\`${expectedKnipCommand}\``)) {
    issues.push({
      file: 'CONTRIBUTING.md',
      message: `Missing expected pre-push Knip command "\`${expectedKnipCommand}\`".`,
      hint: `Update CONTRIBUTING.md to document \`${expectedKnipCommand}\` matching .githooks/pre-push and scripts/lint.js.`,
    });
  }

  return issues;
}

const CONTACT_SPREADSHEET_EXTENSIONS = ['.xlsx', '.csv', '.txt'] as const;

function isWordChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

function containsTokenCaseInsensitive(text: string, token: string): boolean {
  const lowerText = text.toLowerCase();
  const lowerToken = token.toLowerCase();
  let index = lowerText.indexOf(lowerToken);
  while (index !== -1) {
    const before = index > 0 ? lowerText[index - 1] ?? '' : '';
    const after = index + lowerToken.length < lowerText.length ? lowerText[index + lowerToken.length] ?? '' : '';
    if (!isWordChar(before) && !isWordChar(after)) {
      return true;
    }
    index = lowerText.indexOf(lowerToken, index + 1);
  }
  return false;
}

/**
 * Verifies that docs/public/COMPLIANCE.md documents the Google Wallet transfer URL,
 * every SocialPlatform entry, and .xlsx, .csv, and .txt contact spreadsheet support.
 */
export function verifyComplianceDoc(complianceContent: string): DocConstantIssue[] {
  const issues: DocConstantIssue[] = [];
  const file = 'docs/public/COMPLIANCE.md';

  if (!complianceContent.includes(GOOGLE_SAVE_URL)) {
    issues.push({
      file,
      message: `Missing Google Wallet transfer URL "${GOOGLE_SAVE_URL}".`,
      hint: `Document the opt-in Google Wallet transfer URL (${GOOGLE_SAVE_URL}) in ${file} to match GOOGLE_SAVE_URL in src/packages/wallet-pass/lib/google.ts.`,
    });
  }

  for (const platform of Object.values(SocialPlatform)) {
    if (!containsTokenCaseInsensitive(complianceContent, platform)) {
      issues.push({
        file,
        message: `Missing SocialPlatform entry "${platform}".`,
        hint: `Document "${platform}" in ${file} so all entries in SocialPlatform (src/packages/qr-payload/lib/types.ts) are covered.`,
      });
    }
  }

  for (const extension of CONTACT_SPREADSHEET_EXTENSIONS) {
    if (!containsTokenCaseInsensitive(complianceContent, extension)) {
      issues.push({
        file,
        message: `Missing contact spreadsheet format "${extension}".`,
        hint: `Document "${extension}" spreadsheet support in ${file} to match src/packages/bulk-csv/contactFiles.ts.`,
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
  const complianceContent = fs.readFileSync(path.join(repoRoot, 'docs/public/COMPLIANCE.md'), 'utf8');
  const scalingContent = fs.readFileSync(path.join(repoRoot, 'docs/public/SCALING.md'), 'utf8');
  const selfHostingContent = fs.readFileSync(path.join(repoRoot, 'docs/public/SELF_HOSTING.md'), 'utf8');
  const releaseWorkflowContent = fs.readFileSync(path.join(repoRoot, '.github/workflows/release.yml'), 'utf8');
  const rustMdContent = fs.readFileSync(path.join(repoRoot, 'docs/RUST.md'), 'utf8');
  const agentsMdContent = fs.readFileSync(path.join(repoRoot, 'AGENTS.md'), 'utf8');
  const contributingMdContent = fs.readFileSync(path.join(repoRoot, 'CONTRIBUTING.md'), 'utf8');
  const prePushContent = fs.readFileSync(path.join(repoRoot, '.githooks/pre-push'), 'utf8');
  const packageJsonVersion = readPackageJsonVersion(repoRoot);
  const jscpdThreshold = readJscpdThreshold(repoRoot);
  const wasmReport = checkWasmModuleBudgets(path.join(repoRoot, 'src/wasm'));

  return [
    ...verifyReadmeUploadLimits(readmeContent),
    ...verifyComplianceDoc(complianceContent),
    ...verifyScalingBundleLimits(scalingContent),
    ...verifyReadmeAndProductBundleLimits(readmeContent, productContent),
    ...verifySelfHostingReleaseVersion(selfHostingContent, packageJsonVersion),
    ...verifySelfHostingSha256SumsParity(selfHostingContent, releaseWorkflowContent),
    ...verifyRustWasmDocs(rustMdContent, wasmReport),
    ...verifyReadmeWasmRange(readmeContent, wasmReport),
    ...verifyGuardrailDocs(agentsMdContent, contributingMdContent, jscpdThreshold, prePushContent),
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
  console.log(
    '[doc-constants] Documented constants in README.md, product.md, docs/public/COMPLIANCE.md, docs/public/SCALING.md, docs/public/SELF_HOSTING.md, docs/RUST.md, AGENTS.md, and CONTRIBUTING.md pass.',
  );
}
