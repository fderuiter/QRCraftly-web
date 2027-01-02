import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MIN_SELF_HOSTING_RELEASE_VERSION,
  extractDeclaredFoundrySwitches,
  extractPrePushProductionKnipCommand,
  extractReleaseSha256SumsAssets,
  extractSelfHostingExampleTags,
  verifyDocConstants,
  verifyFoundryScorecard,
  verifyGuardrailDocs,
  verifyReadmeAndProductBundleLimits,
  verifyReadmeUploadLimits,
  verifyReadmeWasmRange,
  verifyRustWasmDocs,
  verifyScalingBundleLimits,
  verifySelfHostingReleaseVersion,
  verifySelfHostingSha256SumsParity,
} from '../scripts/verify_doc_constants';
import { foundryDefines } from '../scripts/utils/rustWorkspace.js';
import { SYSTEM_LIMITS } from '../src/packages/scannability';
import { IMAGE_UPLOAD_LIMITS } from '../src/packages/core/security';
import {
  MAX_GZIPPED_SIZE_KB,
  MAX_PAGE_FIRST_LOAD_KB,
  MAX_PAGE_FIRST_LOAD_WITH_WASM_KB,
  WASM_MODULE_BUDGETS_KB,
  checkWasmModuleBudgets,
} from '../scripts/check-bundle-size.js';

describe('Automated Unit Test Verification for Centralized Constants', () => {
  it('should document the correct file upload limits and formats in README.md', () => {
    const readmeContent = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    expect(verifyReadmeUploadLimits(readmeContent)).toEqual([]);
  });

  it('should document the CI bundle size limit from scripts/check-bundle-size.js in SCALING.md', () => {
    const scalingContent = readFileSync(join(import.meta.dirname, '../docs/public/SCALING.md'), 'utf8');
    expect(verifyScalingBundleLimits(scalingContent)).toEqual([]);
  });

  it('should document the CI bundle size limit from scripts/check-bundle-size.js in README.md and product.md', () => {
    const readmeContent = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    const productContent = readFileSync(join(import.meta.dirname, '../product.md'), 'utf8');
    expect(verifyReadmeAndProductBundleLimits(readmeContent, productContent)).toEqual([]);
  });

  it('passes end-to-end repository doc constant verification', () => {
    expect(verifyDocConstants()).toEqual([]);
  });

  it('reports issues when documented limits in README.md, product.md, or SCALING.md drift from code', () => {
    const readmeContent = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    const productContent = readFileSync(join(import.meta.dirname, '../product.md'), 'utf8');
    const scalingContent = readFileSync(join(import.meta.dirname, '../docs/public/SCALING.md'), 'utf8');

    const badLogoReadme = readmeContent.replace(
      `Maximum logo size is ${SYSTEM_LIMITS.MAX_LOGO_SIZE * 100}%`,
      'Maximum logo size is 99%',
    );
    expect(verifyReadmeUploadLimits(badLogoReadme)).toEqual([
      expect.objectContaining({ file: 'README.md' }),
    ]);

    const badSizeReadme = readmeContent.replace(
      `Maximum file size is ${IMAGE_UPLOAD_LIMITS.MAX_FILE_UPLOAD_MB}MB`,
      'Maximum file size is 999MB',
    );
    expect(verifyReadmeUploadLimits(badSizeReadme)).toEqual([
      expect.objectContaining({ file: 'README.md' }),
    ]);

    const staleBundleReadme = `${readmeContent}\nNote: old 3MB limit\n`;
    expect(verifyReadmeAndProductBundleLimits(staleBundleReadme, productContent)).toEqual([
      expect.objectContaining({ file: 'README.md' }),
    ]);

    const badWasmReadme = readmeContent.replace(
      `or ${MAX_PAGE_FIRST_LOAD_WITH_WASM_KB} KB once the Rust modules`,
      'or 308 KB once the Rust modules',
    );
    expect(verifyReadmeAndProductBundleLimits(badWasmReadme, productContent)).toEqual([
      expect.objectContaining({ file: 'README.md' }),
    ]);

    const badProduct = productContent.replace(
      `<= ${MAX_PAGE_FIRST_LOAD_KB} KB gzipped`,
      '<= 999 KB gzipped',
    );
    expect(verifyReadmeAndProductBundleLimits(readmeContent, badProduct)).toEqual([
      expect.objectContaining({ file: 'product.md' }),
    ]);

    const badScaling = scalingContent.replace(
      `A loose **${MAX_GZIPPED_SIZE_KB} KB** ceiling`,
      'A loose **9999 KB** ceiling',
    );
    expect(verifyScalingBundleLimits(badScaling)).toEqual([
      expect.objectContaining({ file: 'docs/public/SCALING.md' }),
    ]);

    const badWasmScalingLine = scalingContent.replace(
      `lowered to **${MAX_PAGE_FIRST_LOAD_WITH_WASM_KB} KB**`,
      'lowered to **308 KB**',
    );
    expect(verifyScalingBundleLimits(badWasmScalingLine)).toEqual([
      expect.objectContaining({ file: 'docs/public/SCALING.md' }),
    ]);

    const badWasmScalingSummary = scalingContent.replace(
      `${MAX_PAGE_FIRST_LOAD_WITH_WASM_KB} KB with the WebAssembly it fetches on open`,
      '308 KB with the WebAssembly it fetches on open',
    );
    expect(verifyScalingBundleLimits(badWasmScalingSummary)).toEqual([
      expect.objectContaining({ file: 'docs/public/SCALING.md' }),
    ]);
  });

  it('verifies documented .wasm sizes and budgets in docs/RUST.md and range in README.md', () => {
    const rustMdContent = readFileSync(join(import.meta.dirname, '../docs/RUST.md'), 'utf8');
    const readmeContent = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    const wasmReport = checkWasmModuleBudgets();

    expect(verifyRustWasmDocs(rustMdContent, wasmReport, WASM_MODULE_BUDGETS_KB)).toEqual([]);
    expect(verifyReadmeWasmRange(readmeContent, wasmReport)).toEqual([]);
  });

  it('reports drift when docs/RUST.md .wasm sizes or budgets or README.md range diverge from scripts/check-bundle-size.js', () => {
    const rustMdContent = readFileSync(join(import.meta.dirname, '../docs/RUST.md'), 'utf8');
    const readmeContent = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    const wasmReport = checkWasmModuleBudgets();

    const qrEncode = wasmReport.modules.find((mod) => mod.name === 'qr-encode');
    expect(qrEncode).toBeDefined();
    const expectedGzip = `${((qrEncode?.gzipSize ?? 0) / 1024).toFixed(2)} KB`;

    const driftedGzipRustMd = rustMdContent.replace(expectedGzip, '99.99 KB');
    expect(verifyRustWasmDocs(driftedGzipRustMd, wasmReport, WASM_MODULE_BUDGETS_KB)).toEqual([
      expect.objectContaining({
        file: 'docs/RUST.md',
        message: expect.stringContaining('Gzipped size for "qr-encode"'),
      }),
    ]);

    const driftedModemBudgetRustMd = rustMdContent.replace(
      new RegExp(`\\|\\s*${WASM_MODULE_BUDGETS_KB.modem} KB\\s*\\|`),
      '| 999 KB |',
    );
    expect(verifyRustWasmDocs(driftedModemBudgetRustMd, wasmReport, WASM_MODULE_BUDGETS_KB)).toEqual([
      expect.objectContaining({
        file: 'docs/RUST.md',
        message: expect.stringContaining('Budget for "modem"'),
      }),
    ]);

    const driftedReadmeRange = readmeContent.replace(
      /\d+\.\d{2} KB to \d+\.\d{2} KB/,
      '0.01 KB to 99.99 KB',
    );
    expect(verifyReadmeWasmRange(driftedReadmeRange, wasmReport)).toEqual([
      expect.objectContaining({ file: 'README.md' }),
    ]);
  });

  it('verifies self-hosting example release tags against minimum asset version and package.json version', () => {
    const selfHostingContent = readFileSync(join(import.meta.dirname, '../docs/public/SELF_HOSTING.md'), 'utf8');
    const pkgParsed: unknown = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'));
    const pkgVersion =
      typeof pkgParsed === 'object' && pkgParsed !== null && 'version' in pkgParsed && typeof pkgParsed.version === 'string'
        ? pkgParsed.version
        : '';
    expect(pkgVersion).not.toBe('');

    expect(extractSelfHostingExampleTags(selfHostingContent)).toEqual([MIN_SELF_HOSTING_RELEASE_VERSION]);
    expect(verifySelfHostingReleaseVersion(selfHostingContent, pkgVersion)).toEqual([]);
    expect(verifySelfHostingReleaseVersion(selfHostingContent, '0.18.0')).toEqual([]);
    expect(verifySelfHostingReleaseVersion(selfHostingContent, '0.19.0')).toEqual([]);
  });

  it('rejects self-hosting example tags older than v0.18.0 or newer than package.json version', () => {
    const selfHostingContent = readFileSync(join(import.meta.dirname, '../docs/public/SELF_HOSTING.md'), 'utf8');

    const staleExample = selfHostingContent.replace('(for example `v0.18.0`)', '(for example `v0.17.0`)');
    expect(verifySelfHostingReleaseVersion(staleExample, '0.18.0')).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('older than the minimum supported asset release version'),
      }),
    ]);

    const futureExample = selfHostingContent.replace('(for example `v0.18.0`)', '(for example `v0.19.0`)');
    expect(verifySelfHostingReleaseVersion(futureExample, '0.18.0')).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('exceeds the current package.json version'),
      }),
    ]);
    expect(verifySelfHostingReleaseVersion(futureExample, '0.17.0')).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('exceeds the current package.json version'),
      }),
    ]);
    expect(verifySelfHostingReleaseVersion(futureExample, '0.19.0')).toEqual([]);

    const staleShellVar = `${selfHostingContent}\n\`\`\`bash\nVERSION=v0.17.0\n\`\`\`\n`;
    expect(verifySelfHostingReleaseVersion(staleShellVar, '0.18.0')).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('"v0.17.0"'),
      }),
    ]);

    const staleGhDownload = `${selfHostingContent}\n\`\`\`bash\ngh release download v0.17.0 --repo fderuiter/QRCraftly-web\n\`\`\`\n`;
    expect(verifySelfHostingReleaseVersion(staleGhDownload, '0.18.0')).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('"v0.17.0"'),
      }),
    ]);

    const staleArchiveUrl = `${selfHostingContent}\nhttps://github.com/fderuiter/QRCraftly-web/releases/download/v0.16.0/qrcraftly-v0.16.0.tar.gz\n`;
    const archiveIssues = verifySelfHostingReleaseVersion(staleArchiveUrl, '0.18.0');
    expect(archiveIssues.length).toBeGreaterThanOrEqual(2);
    expect(archiveIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: 'docs/public/SELF_HOSTING.md',
          message: expect.stringContaining('"v0.16.0"'),
        }),
      ]),
    );

    const missingExample = selfHostingContent.replace('(for example `v0.18.0`)', '');
    expect(verifySelfHostingReleaseVersion(missingExample, '0.18.0')).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('No concrete example release tag found'),
      }),
    ]);

    const missingMinVersion = 'Replace `vX.Y.Z` with a release tag (for example `v0.19.0`).';
    expect(verifySelfHostingReleaseVersion(missingMinVersion, '0.19.0')).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('Missing minimum asset release version'),
      }),
    ]);
  });

  it('verifies duplication threshold in AGENTS.md and Knip command in CONTRIBUTING.md', () => {
    const agentsMdContent = readFileSync(join(import.meta.dirname, '../AGENTS.md'), 'utf8');
    const contributingMdContent = readFileSync(join(import.meta.dirname, '../CONTRIBUTING.md'), 'utf8');
    const prePushContent = readFileSync(join(import.meta.dirname, '../.githooks/pre-push'), 'utf8');
    const jscpdParsed: unknown = JSON.parse(readFileSync(join(import.meta.dirname, '../.jscpd.json'), 'utf8'));
    const jscpdThreshold =
      typeof jscpdParsed === 'object' &&
      jscpdParsed !== null &&
      'threshold' in jscpdParsed &&
      typeof jscpdParsed.threshold === 'number'
        ? jscpdParsed.threshold
        : -1;

    expect(jscpdThreshold).toBeGreaterThan(0);
    expect(extractPrePushProductionKnipCommand(prePushContent)).toBe('pnpm exec knip --production');
    expect(verifyGuardrailDocs(agentsMdContent, contributingMdContent, jscpdThreshold, prePushContent)).toEqual([]);
  });

  it('reports issues when AGENTS.md duplication threshold or CONTRIBUTING.md Knip command drifts', () => {
    const agentsMdContent = readFileSync(join(import.meta.dirname, '../AGENTS.md'), 'utf8');
    const contributingMdContent = readFileSync(join(import.meta.dirname, '../CONTRIBUTING.md'), 'utf8');
    const prePushContent = readFileSync(join(import.meta.dirname, '../.githooks/pre-push'), 'utf8');
    const jscpdParsed: unknown = JSON.parse(readFileSync(join(import.meta.dirname, '../.jscpd.json'), 'utf8'));
    const jscpdThreshold =
      typeof jscpdParsed === 'object' &&
      jscpdParsed !== null &&
      'threshold' in jscpdParsed &&
      typeof jscpdParsed.threshold === 'number'
        ? jscpdParsed.threshold
        : -1;

    const driftedAgentsMd = agentsMdContent.replace(
      `below \`${jscpdThreshold}\` (\`.jscpd.json\`)`,
      'below `3.0` (`.jscpd.json`)',
    );
    expect(verifyGuardrailDocs(driftedAgentsMd, contributingMdContent, jscpdThreshold, prePushContent)).toEqual([
      expect.objectContaining({
        file: 'AGENTS.md',
        message: expect.stringContaining(`below \`${jscpdThreshold}\` (\`.jscpd.json\`)`),
        hint: expect.stringContaining('.jscpd.json'),
      }),
    ]);

    const staleKnipContributing = contributingMdContent.replace(
      '`pnpm exec knip --production`',
      '`pnpm exec knip --production --include files`',
    );
    expect(verifyGuardrailDocs(agentsMdContent, staleKnipContributing, jscpdThreshold, prePushContent)).toEqual([
      expect.objectContaining({
        file: 'CONTRIBUTING.md',
        message: expect.stringContaining('--include files'),
        hint: expect.stringContaining('pnpm exec knip --production'),
      }),
    ]);

    const missingKnipContributing = contributingMdContent.replace('`pnpm exec knip --production`', '`pnpm exec knip`');
    expect(verifyGuardrailDocs(agentsMdContent, missingKnipContributing, jscpdThreshold, prePushContent)).toEqual([
      expect.objectContaining({
        file: 'CONTRIBUTING.md',
        message: expect.stringContaining('Missing expected pre-push Knip command'),
        hint: expect.stringContaining('pnpm exec knip --production'),
      }),
    ]);
  });

  it('verifies self-hosting download instructions stay in parity with SHA256SUMS inputs in release.yml', () => {
    const selfHostingContent = readFileSync(join(import.meta.dirname, '../docs/public/SELF_HOSTING.md'), 'utf8');
    const releaseWorkflowContent = readFileSync(
      join(import.meta.dirname, '../.github/workflows/release.yml'),
      'utf8',
    );

    expect(extractReleaseSha256SumsAssets(releaseWorkflowContent)).toEqual([
      'qrcraftly-vX.Y.Z.tar.gz',
      'MANIFEST.sha256',
      'qrcraftly-vX.Y.Z.cdx.json',
    ]);
    expect(verifySelfHostingSha256SumsParity(selfHostingContent, releaseWorkflowContent)).toEqual([]);
  });

  it('reports parity issues when SBOM downloads are omitted or new SHA256SUMS entries are added', () => {
    const selfHostingContent = readFileSync(join(import.meta.dirname, '../docs/public/SELF_HOSTING.md'), 'utf8');
    const releaseWorkflowContent = readFileSync(
      join(import.meta.dirname, '../.github/workflows/release.yml'),
      'utf8',
    );

    const missingCurlSbom = selfHostingContent.replace(
      'curl -fsSLO "${BASE}/qrcraftly-${VERSION}.cdx.json"\n',
      '',
    );
    expect(verifySelfHostingSha256SumsParity(missingCurlSbom, releaseWorkflowContent)).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('qrcraftly-vX.Y.Z.cdx.json'),
        hint: expect.stringContaining('curl -fsSLO "${BASE}/qrcraftly-${VERSION}.cdx.json"'),
      }),
    ]);

    const missingGhSbom = selfHostingContent.replace(
      '  --pattern "MANIFEST.sha256" \\\n  --pattern "qrcraftly-${VERSION}.cdx.json"\n',
      '  --pattern "MANIFEST.sha256"\n',
    );
    expect(verifySelfHostingSha256SumsParity(missingGhSbom, releaseWorkflowContent)).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('gh release download'),
        hint: expect.stringContaining('--pattern "qrcraftly-${VERSION}.cdx.json"'),
      }),
    ]);

    const missingAirGappedSbom = selfHostingContent.replace(
      '1. On a connected workstation, download `qrcraftly-vX.Y.Z.tar.gz`, `SHA256SUMS`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json`',
      '1. On a connected workstation, download `qrcraftly-vX.Y.Z.tar.gz`, `SHA256SUMS`, and `MANIFEST.sha256`',
    );
    expect(verifySelfHostingSha256SumsParity(missingAirGappedSbom, releaseWorkflowContent)).toEqual([
      expect.objectContaining({
        file: 'docs/public/SELF_HOSTING.md',
        message: expect.stringContaining('air-gapped download instructions'),
        hint: expect.stringContaining('qrcraftly-vX.Y.Z.cdx.json'),
      }),
    ]);

    const workflowWithNewAsset = releaseWorkflowContent.replace(
      '          sha256sum "$SBOM_NAME" >> SHA256SUMS',
      '          SIG_NAME="qrcraftly-v${VERSION}.sig"\n          sha256sum "$SBOM_NAME" >> SHA256SUMS\n          sha256sum "$SIG_NAME" >> SHA256SUMS',
    );
    const newAssetIssues = verifySelfHostingSha256SumsParity(selfHostingContent, workflowWithNewAsset);
    expect(newAssetIssues).toHaveLength(3);
    expect(newAssetIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: 'docs/public/SELF_HOSTING.md',
          message: expect.stringContaining('qrcraftly-vX.Y.Z.sig'),
          hint: expect.stringContaining('curl'),
        }),
        expect.objectContaining({
          file: 'docs/public/SELF_HOSTING.md',
          message: expect.stringContaining('qrcraftly-vX.Y.Z.sig'),
          hint: expect.stringContaining('gh release download'),
        }),
        expect.objectContaining({
          file: 'docs/public/SELF_HOSTING.md',
          message: expect.stringContaining('qrcraftly-vX.Y.Z.sig'),
          hint: expect.stringContaining('Air-gapped intranet hosting'),
        }),
      ]),
    );
  });

  it('fails closed when release.yml SHA256SUMS commands cannot be parsed or SELF_HOSTING.md sections are missing', () => {
    const releaseWorkflowContent = readFileSync(
      join(import.meta.dirname, '../.github/workflows/release.yml'),
      'utf8',
    );

    expect(() => extractReleaseSha256SumsAssets('name: empty workflow\n')).toThrow(
      'missing a "sha256sum ... > SHA256SUMS" command',
    );
    expect(() =>
      extractReleaseSha256SumsAssets('          sha256sum "$UNDECLARED_ASSET" > SHA256SUMS\n'),
    ).toThrow('unresolved shell variable "$UNDECLARED_ASSET"');

    const emptyDocIssues = verifySelfHostingSha256SumsParity('# Empty doc\n', releaseWorkflowContent);
    expect(emptyDocIssues).toHaveLength(3);
    expect(emptyDocIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('Missing curl release download') }),
        expect.objectContaining({ message: expect.stringContaining('Missing "gh release download"') }),
        expect.objectContaining({ message: expect.stringContaining('Missing air-gapped download step') }),
      ]),
    );
  });

  it('verifies docs/FOUNDRY.md scorecard stages against foundryDefines() defaults', () => {
    const foundryMdContent = readFileSync(join(import.meta.dirname, '../docs/FOUNDRY.md'), 'utf8');
    const viteEnvContent = readFileSync(join(import.meta.dirname, '../src/vite-env.d.ts'), 'utf8');
    const declaredSwitches = extractDeclaredFoundrySwitches(viteEnvContent);

    expect(declaredSwitches.has('__FOUNDRY_FOUNTAIN_BCUR__')).toBe(true);
    expect(verifyFoundryScorecard(foundryMdContent, foundryDefines({}), declaredSwitches)).toEqual([]);

    // Drift: fountain-bcur marked Shipped while its switch defaults to "js".
    const jsDefaultDefines = { ...foundryDefines({}), __FOUNDRY_FOUNTAIN_BCUR__: '"js"' };
    expect(verifyFoundryScorecard(foundryMdContent, jsDefaultDefines, declaredSwitches)).toEqual([
      expect.objectContaining({
        file: 'docs/FOUNDRY.md',
        message: expect.stringContaining('fountain-bcur'),
      }),
    ]);

    // Drift: any module marked Cutover while its switch defaults to "js".
    const cutoverDriftMd = foundryMdContent.replace(
      '| `prism-fec` ([#1176](https://github.com/fderuiter/QRCraftly-web/issues/1176))   | the LT fountain code (in-house TypeScript)                                                                                                                  | Built ([ADR 0037](./adr/0037-prism-outer-code-lt-over-ldpc-precode.md)); the transfer sends with it as an opt-in preview ([ADR 0038](./adr/0038-prism-manifest-v2-outer-code-opt-in.md))                                    | 10 KB       |',
      '| `prism-fec` ([#1176](https://github.com/fderuiter/QRCraftly-web/issues/1176))   | the LT fountain code (in-house TypeScript)                                                                                                                  | Cutover: defaults to WebAssembly | 10 KB |',
    );
    expect(verifyFoundryScorecard(cutoverDriftMd, foundryDefines({}), declaredSwitches)).toEqual([
      expect.objectContaining({
        file: 'docs/FOUNDRY.md',
        message: expect.stringContaining('prism-fec'),
      }),
    ]);

    // Fail closed if the Rust modules table cannot be parsed.
    expect(verifyFoundryScorecard('# Empty Foundry doc\n', foundryDefines({}), declaredSwitches)).toEqual([
      expect.objectContaining({
        file: 'docs/FOUNDRY.md',
        message: expect.stringContaining('Missing "### Rust modules" scorecard table rows'),
      }),
    ]);
  });
});
