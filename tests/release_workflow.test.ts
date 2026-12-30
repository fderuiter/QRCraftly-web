import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const workflowPath = path.resolve(process.cwd(), '.github/workflows/release.yml');

function getJobBlock(content: string, name: string): string {
  const start = content.indexOf(`\n  ${name}:`);
  expect(start, `expected job "${name}" in release.yml`).toBeGreaterThan(-1);
  const next = content.slice(start + 1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next === -1 ? content.slice(start) : content.slice(start, start + 1 + next);
}

function getAllJobBlocks(content: string): Array<{ name: string; body: string }> {
  const jobsStart = content.indexOf('\njobs:\n');
  expect(jobsStart).toBeGreaterThan(-1);
  const jobsSection = content.slice(jobsStart);
  const matches = [...jobsSection.matchAll(/\n {2}([a-z][a-z0-9-]*):\n/g)];
  return matches.map((match, idx) => {
    const start = match.index!;
    const end = idx + 1 < matches.length ? matches[idx + 1].index! : jobsSection.length;
    return { name: match[1], body: jobsSection.slice(start, end) };
  });
}

describe('Release Workflow Structural Invariants Audit', () => {
  it('ensures release.yml exists and can be read', () => {
    expect(fs.existsSync(workflowPath)).toBe(true);
  });

  it('verifies that the resolve step uses gh release view to check release existence and provides GH_TOKEN', () => {
    const content = fs.readFileSync(workflowPath, 'utf8');
    expect(content).toContain('gh release view "$TAG"');

    // Find the resolve step section
    const resolveStepMatch = content.match(/id:\s*resolve[\s\S]*?(?=\n\s*-\s*name:|$)/);
    expect(resolveStepMatch).not.toBeNull();
    const resolveStep = resolveStepMatch![0];

    expect(resolveStep).toContain('GH_TOKEN: ${{ github.token }}');
    expect(resolveStep).toContain('published=false');
  });

  it('verifies that release notes extraction executes BEFORE annotated tag creation', () => {
    const content = fs.readFileSync(workflowPath, 'utf8');

    const extractIndex = content.indexOf('Extract release notes from CHANGELOG.md');
    const tagIndex = content.indexOf('Create annotated tag');

    expect(extractIndex).toBeGreaterThan(-1);
    expect(tagIndex).toBeGreaterThan(-1);
    expect(extractIndex).toBeLessThan(tagIndex);
  });

  it('verifies that tag creation checks tag existence idempotently and pushes with a step-scoped auth header', () => {
    const content = fs.readFileSync(workflowPath, 'utf8');

    const tagStepMatch = content.match(/name:\s*Create annotated tag[\s\S]*?(?=\n\s*-\s*name:|\n\s*smoke-tests:|$)/);
    expect(tagStepMatch).not.toBeNull();
    const tagStep = tagStepMatch![0];

    expect(tagStep).toContain('GH_TOKEN: ${{ github.token }}');
    expect(tagStep).toContain('git rev-parse -q --verify "refs/tags/$RELEASE_TAG"');
    expect(tagStep).toContain('git tag -a');
    expect(tagStep).toContain('echo "::add-mask::$auth"');
    expect(tagStep).toContain('git -c "http.https://github.com/.extraheader=');
    expect(tagStep).toContain('push origin "refs/tags/$RELEASE_TAG"');
    expect(tagStep).not.toMatch(/git config[^\n]*extraheader/);
  });

  it('keeps build read-only and isolates dependency install, build, and packaging from write/OIDC credentials', () => {
    const content = fs.readFileSync(workflowPath, 'utf8');
    const buildJob = getJobBlock(content, 'build');
    const publishJob = getJobBlock(content, 'publish');

    // Top-level workflow permissions stay read-only; build declares no write permissions.
    expect(content).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(buildJob).not.toMatch(/:\s*write\b/);
    expect(buildJob).not.toContain('id-token:');
    expect(buildJob).not.toContain('attestations:');

    // Build job handles setup, compilation, packaging, checksums, and artifact upload.
    const buildSetupMatch = buildJob.match(/name:\s*Setup Environment[\s\S]*?(?=\n {6}- name:|$)/);
    expect(buildSetupMatch).not.toBeNull();
    expect(buildSetupMatch![0]).toContain("if: steps.resolve.outputs.published == 'true'");
    expect(buildSetupMatch![0]).toContain('uses: ./.github/actions/setup');
    expect(buildSetupMatch![0]).toContain("ensure-wasm: 'true'");
    expect(buildSetupMatch![0]).toContain("setup-rust: 'true'");
    expect(buildJob).toContain('pnpm run build');
    expect(buildJob).toContain('qrcraftly-v${VERSION}.tar.gz');
    expect(buildJob).toContain('sha256sum "$ARCHIVE_NAME" MANIFEST.sha256 > SHA256SUMS');
    expect(buildJob).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40}/);
    expect(buildJob).toContain('release_notes.md');
    expect(buildJob).toContain('retention-days: 1');

    // Publish job depends on build, holds write/OIDC permissions, and never installs or builds.
    expect(publishJob).toContain('needs: build');
    expect(publishJob).toContain("if: needs.build.outputs.published == 'true'");
    expect(publishJob).toContain('contents: write');
    expect(publishJob).toContain('id-token: write');
    expect(publishJob).toContain('attestations: write');
    expect(publishJob).not.toContain('./.github/actions/setup');
    expect(publishJob).not.toContain('pnpm install');
    expect(publishJob).not.toContain('pnpm run build');

    // Publish job re-exports build outputs for downstream jobs.
    expect(publishJob).toContain('version: ${{ needs.build.outputs.version }}');
    expect(publishJob).toContain('published: ${{ needs.build.outputs.published }}');
    expect(publishJob).toContain('tag: ${{ needs.build.outputs.tag }}');
    expect(publishJob).toContain('latest: ${{ needs.build.outputs.latest }}');
  });

  it('verifies no job combines dependency install or build execution with write or OIDC permissions', () => {
    const content = fs.readFileSync(workflowPath, 'utf8');
    const jobs = getAllJobBlocks(content);
    expect(jobs.length).toBeGreaterThanOrEqual(6);

    for (const { name, body } of jobs) {
      const hasPrivilegedPerms = /:\s*write\b/.test(body) || /id-token:\s*write/.test(body) || /attestations:\s*write/.test(body);
      const runsInstallOrBuild =
        body.includes('pnpm install') || body.includes('pnpm run build') || body.includes('./.github/actions/setup');
      expect(
        hasPrivilegedPerms && runsInstallOrBuild,
        `job "${name}" must not combine write/OIDC permissions with dependency install or build execution`
      ).toBe(false);
    }
  });

  it('verifies every actions/checkout step in release.yml sets persist-credentials: false', () => {
    const content = fs.readFileSync(workflowPath, 'utf8');
    const checkoutSteps = content.match(/- name: Checkout[\s\S]*?(?=\n {6}- name:|\n {2}[a-z][a-z0-9-]*:\n|$)/g) ?? [];
    const checkoutUsesCount = (content.match(/uses:\s*actions\/checkout@/g) ?? []).length;

    expect(checkoutUsesCount).toBeGreaterThan(0);
    expect(checkoutSteps).toHaveLength(checkoutUsesCount);
    for (const step of checkoutSteps) {
      expect(step).toMatch(/uses:\s*actions\/checkout@[0-9a-f]{40}/);
      expect(step).toContain('persist-credentials: false');
    }
  });

  it('downloads and verifies SHA256SUMS in publish before multi-subject attestation and release upload', () => {
    const content = fs.readFileSync(workflowPath, 'utf8');
    const publishJob = getJobBlock(content, 'publish');

    expect(publishJob).toMatch(/uses: actions\/download-artifact@[0-9a-f]{40}/);
    const downloadIdx = publishJob.indexOf('actions/download-artifact@');
    const verifyIdx = publishJob.indexOf('sha256sum -c SHA256SUMS');
    const attestIdx = publishJob.indexOf('actions/attest-build-provenance@');
    const attestSbomIdx = publishJob.indexOf('actions/attest-sbom@');
    const uploadIdx = publishJob.indexOf(
      'gh release upload "$RELEASE_TAG" "$ARCHIVE_NAME" SHA256SUMS MANIFEST.sha256 "$SBOM_NAME" --clobber'
    );

    expect(downloadIdx).toBeGreaterThan(-1);
    expect(verifyIdx).toBeGreaterThan(downloadIdx);
    expect(attestIdx).toBeGreaterThan(verifyIdx);
    expect(attestSbomIdx).toBeGreaterThan(verifyIdx);
    expect(uploadIdx).toBeGreaterThan(verifyIdx);

    const attestStepMatch = publishJob.match(/name:\s*Generate build provenance attestation[\s\S]*?(?=\n {6}- name:|$)/);
    expect(attestStepMatch).not.toBeNull();
    const attestStep = attestStepMatch![0];
    expect(attestStep).toMatch(/subject-path:\s*\|/);
    expect(attestStep).toContain('qrcraftly-v${{ needs.build.outputs.version }}.tar.gz');
    expect(attestStep).toContain('MANIFEST.sha256');
    expect(attestStep).toContain('qrcraftly-v${{ needs.build.outputs.version }}.cdx.json');

    const sbomAttestMatch = publishJob.match(/name:\s*Generate SBOM attestation[\s\S]*?(?=\n {6}- name:|$)/);
    expect(sbomAttestMatch).not.toBeNull();
    const sbomAttestStep = sbomAttestMatch![0];
    expect(sbomAttestStep).toMatch(/uses:\s*actions\/attest-sbom@[0-9a-f]{40}/);
    expect(sbomAttestStep).toContain('subject-path: qrcraftly-v${{ needs.build.outputs.version }}.tar.gz');
    expect(sbomAttestStep).toContain('sbom-path: qrcraftly-v${{ needs.build.outputs.version }}.cdx.json');
  });

  it('preserves least-privilege permissions, zero-secret github.token usage, and post-PR ruleset workflow dispatches in prepare-release-pr', () => {
    const content = fs.readFileSync(workflowPath, 'utf8');
    const prepareJob = getJobBlock(content, 'prepare-release-pr');

    // Exact least-privilege permissions block (no id-token, attestations, security-events, etc.).
    const permsMatch = prepareJob.match(/\n {4}permissions:\n((?: {6}[a-z-]+:[^\n]*\n)+)/);
    expect(permsMatch).not.toBeNull();
    const permLines = permsMatch![1]
      .trim()
      .split(/\r?\n/)
      .map((line) => line.replace(/#.*$/, '').trim());
    expect(permLines).toEqual(['contents: write', 'pull-requests: write', 'actions: write']);

    // Zero-secret architecture (ADR 0054): github.token only, no PATs or repository secrets.
    expect(prepareJob).toContain('timeout-minutes: 15');
    expect(prepareJob).toContain('persist-credentials: false');
    expect(prepareJob).not.toContain('secrets.');
    expect(prepareJob).not.toContain('RELEASE_PR_TOKEN');
    expect(prepareJob).toContain('GH_TOKEN: ${{ github.token }}');

    // Dispatch all required ruleset workflows (CI, PR Title, CodeQL) strictly after PR creation.
    const prCreateIdx = prepareJob.indexOf('gh pr create');
    const dispatchMainIdx = prepareJob.indexOf('gh workflow run main.yml --ref "$RELEASE_BRANCH" -f full=true');
    const dispatchTitleIdx = prepareJob.indexOf('gh workflow run pr-title.yml --ref "$RELEASE_BRANCH"');
    const dispatchCodeqlIdx = prepareJob.indexOf('gh workflow run codeql.yml --ref "$RELEASE_BRANCH"');

    expect(prCreateIdx).toBeGreaterThan(-1);
    expect(dispatchMainIdx).toBeGreaterThan(prCreateIdx);
    expect(dispatchTitleIdx).toBeGreaterThan(prCreateIdx);
    expect(dispatchCodeqlIdx).toBeGreaterThan(prCreateIdx);
  });
});

describe('Release production checks (#1217, #1394)', () => {
  const content = fs.readFileSync(workflowPath, 'utf8');
  const strict = getJobBlock(content, 'smoke-tests');
  const customDomain = getJobBlock(content, 'custom-domain-version');
  const advisory = getJobBlock(content, 'custom-domain-smoke');
  const gate = getJobBlock(content, 'publish-release');

  it('runs the strict smoke suite on workers.dev, without a blind retry', () => {
    expect(strict).toContain('BASE_URL: https://qrcraftly.fpderuiter.workers.dev');
    expect(strict).toContain('bash scripts/ci/run_smoke_tests.sh');
    expect(strict).not.toContain('continue-on-error');
    expect(strict).not.toContain('if bash');
  });

  it('gives qrcraftly.com a 30-minute wait for the version and the job room for it', () => {
    expect(customDomain).toContain('BASE_URL: https://qrcraftly.com');
    expect(customDomain).toContain("TIMEOUT_SECONDS: '1800'");
    expect(customDomain).toContain('bash scripts/ci/wait_for_deploy.sh');
    const jobMinutes = Number(/timeout-minutes:\s*(\d+)/.exec(customDomain)?.[1]);
    expect(jobMinutes).toBeGreaterThan(30);
  });

  it('publishes only when workers.dev passes and both URLs serve the version', () => {
    expect(gate).toContain('needs: [publish, smoke-tests, custom-domain-version]');
    expect(gate).not.toContain('custom-domain-smoke');
  });

  it('runs the full suite on qrcraftly.com as a warning, not a gate', () => {
    expect(advisory).toContain('PLAYWRIGHT_TEST_BASE_URL: https://qrcraftly.com');
    expect(advisory).toContain('::warning title=qrcraftly.com differs from the build::');
  });

  it('skips Rust/WASM setup in release smoke jobs while keeping Playwright browser caching', () => {
    for (const smokeJob of [strict, advisory]) {
      expect(smokeJob).toContain("cache-playwright: 'true'");
      expect(smokeJob).not.toContain("ensure-wasm: 'true'");
      expect(smokeJob).not.toContain('ensure-wasm:');
    }
  });
});

describe('GitHub Releases follow the Cloudflare deploy', () => {
  const content = fs.readFileSync(workflowPath, 'utf8');
  const buildJob = getJobBlock(content, 'build');
  const publishJob = getJobBlock(content, 'publish');
  const releaseJob = getJobBlock(content, 'publish-release');

  it('creates the release as a draft before production is checked', () => {
    expect(publishJob).toContain('gh release create "$RELEASE_TAG" --verify-tag --draft');
    expect(publishJob).not.toContain('--latest');
    expect(publishJob).not.toContain('--draft=false');
  });

  it('finishes a draft left by an earlier run instead of treating it as published', () => {
    expect(buildJob).toContain('gh release view "$TAG" --json isDraft --jq .isDraft');
  });

  it('publishes only after both production legs and their smoke tests pass', () => {
    expect(releaseJob).toContain('needs: [publish, smoke-tests, custom-domain-version]');
    expect(releaseJob).not.toMatch(/if:.*always\(\)/);
    expect(releaseJob).toContain('gh release edit "$RELEASE_TAG" --draft=false --latest="$MAKE_LATEST"');
  });

  it('gives the Latest badge only to the newest version', () => {
    expect(buildJob).toContain('sort -uV | tail -n 1');
    expect(buildJob).toContain("grep -E '^v[0-9]+\\.[0-9]+\\.[0-9]+$'");
    expect(buildJob).toContain('latest=false');
    expect(publishJob).toContain('latest: ${{ needs.build.outputs.latest }}');
  });
});

describe('Release tag-commit pinning', () => {
  const content = fs.readFileSync(workflowPath, 'utf8');
  const buildJob = getJobBlock(content, 'build');
  const publishJob = getJobBlock(content, 'publish');
  const smokeTests = getJobBlock(content, 'smoke-tests');
  const customDomainVersion = getJobBlock(content, 'custom-domain-version');
  const customDomainSmoke = getJobBlock(content, 'custom-domain-smoke');

  it('resolves HEAD commit in build resolve and re-exports outputs.commit from publish', () => {
    expect(buildJob).toContain('commit: ${{ steps.resolve.outputs.commit }}');
    expect(publishJob).toContain('commit: ${{ needs.build.outputs.commit }}');
    const resolveStepMatch = buildJob.match(/id:\s*resolve[\s\S]*?(?=\n\s*-\s*name:|$)/);
    expect(resolveStepMatch).not.toBeNull();
    const resolveStep = resolveStepMatch![0];

    expect(resolveStep).toContain('COMMIT=$(git rev-parse HEAD)');
    expect(resolveStep).toContain('echo "commit=$COMMIT" >> "$GITHUB_OUTPUT"');
  });

  it('fails fast in resolve when an existing tag points to a different commit than HEAD', () => {
    const resolveStepMatch = buildJob.match(/id:\s*resolve[\s\S]*?(?=\n\s*-\s*name:|$)/);
    expect(resolveStepMatch).not.toBeNull();
    const resolveStep = resolveStepMatch![0];

    const alreadyPublishedIdx = resolveStep.indexOf('published=false');
    const tagCheckIdx = resolveStep.indexOf('refs/tags/$TAG^{commit}');
    expect(alreadyPublishedIdx).toBeGreaterThan(-1);
    expect(tagCheckIdx).toBeGreaterThan(alreadyPublishedIdx);
    expect(resolveStep).toContain('"$TAG_COMMIT" != "$COMMIT"');
    expect(resolveStep).toContain('::error::Tag $TAG already exists at commit $TAG_COMMIT');
  });

  it('checks out refs/tags/needs.publish.outputs.tag in all verification jobs', () => {
    for (const verifyJob of [smokeTests, customDomainVersion, customDomainSmoke]) {
      expect(verifyJob).toContain('ref: refs/tags/${{ needs.publish.outputs.tag }}');
      expect(verifyJob).not.toContain('ref: ${{ inputs.tag || github.sha }}');
    }
  });

  it('passes EXPECTED_COMMIT alongside EXPECTED_VERSION to wait_for_deploy.sh and run_smoke_tests.sh', () => {
    expect(smokeTests.match(/EXPECTED_COMMIT:\s*\$\{\{\s*needs\.publish\.outputs\.commit\s*\}\}/g)).toHaveLength(2);
    expect(smokeTests.match(/EXPECTED_VERSION:\s*\$\{\{\s*needs\.publish\.outputs\.version\s*\}\}/g)).toHaveLength(2);

    expect(customDomainVersion).toContain('EXPECTED_COMMIT: ${{ needs.publish.outputs.commit }}');
    expect(customDomainVersion).toContain('EXPECTED_VERSION: ${{ needs.publish.outputs.version }}');

    expect(customDomainSmoke).toContain('EXPECTED_COMMIT: ${{ needs.publish.outputs.commit }}');
    expect(customDomainSmoke).toContain('EXPECTED_VERSION: ${{ needs.publish.outputs.version }}');
  });
});

describe('Release main branch and ancestry guards', () => {
  const content = fs.readFileSync(workflowPath, 'utf8');
  const buildJob = getJobBlock(content, 'build');
  const publishJob = getJobBlock(content, 'publish');

  it('enforces refs/heads/main for workflow_dispatch and origin/main ancestry in build resolve', () => {
    const resolveStepMatch = buildJob.match(/id:\s*resolve[\s\S]*?(?=\n\s*-\s*name:|$)/);
    expect(resolveStepMatch).not.toBeNull();
    const resolveStep = resolveStepMatch![0];

    expect(resolveStep).toContain('EVENT_NAME: ${{ github.event_name }}');
    expect(resolveStep).toContain('WORKFLOW_REF: ${{ github.ref }}');
    expect(resolveStep).toContain('"$EVENT_NAME" = "workflow_dispatch"');
    expect(resolveStep).toContain('"$WORKFLOW_REF" != "refs/heads/main"');
    expect(resolveStep).toContain('::error::');

    expect(resolveStep).toContain('echo "::add-mask::$auth"');
    expect(resolveStep).toContain('http.https://github.com/.extraheader=');
    expect(resolveStep).not.toMatch(/git config[^\n]*extraheader/);
    expect(resolveStep).toContain('fetch --quiet origin "+refs/heads/main:refs/remotes/origin/main"');
    expect(resolveStep).toContain('git merge-base --is-ancestor "$COMMIT" refs/remotes/origin/main');

    const refGuardIdx = resolveStep.indexOf('"$WORKFLOW_REF" != "refs/heads/main"');
    const fetchMainIdx = resolveStep.indexOf('+refs/heads/main:refs/remotes/origin/main');
    const ancestryIdx = resolveStep.indexOf('git merge-base --is-ancestor "$COMMIT" refs/remotes/origin/main');
    const publishedTrueIdx = resolveStep.indexOf('published=true');

    expect(refGuardIdx).toBeGreaterThan(-1);
    expect(fetchMainIdx).toBeGreaterThan(refGuardIdx);
    expect(ancestryIdx).toBeGreaterThan(fetchMainIdx);
    expect(publishedTrueIdx).toBeGreaterThan(ancestryIdx);
  });

  it('enforces refs/heads/main and origin/main ancestry in publish before tagging or promoting production', () => {
    const guardStepMatch = publishJob.match(/name:\s*Verify release commit is on main[\s\S]*?(?=\n\s*-\s*name:|$)/);
    expect(guardStepMatch).not.toBeNull();
    const guardStep = guardStepMatch![0];

    expect(guardStep).toContain('GH_TOKEN: ${{ github.token }}');
    expect(guardStep).toContain('EVENT_NAME: ${{ github.event_name }}');
    expect(guardStep).toContain('WORKFLOW_REF: ${{ github.ref }}');
    expect(guardStep).toContain('"$EVENT_NAME" = "workflow_dispatch"');
    expect(guardStep).toContain('"$WORKFLOW_REF" != "refs/heads/main"');
    expect(guardStep).toContain('::error::');
    expect(guardStep).toContain('echo "::add-mask::$auth"');
    expect(guardStep).toContain('http.https://github.com/.extraheader=');
    expect(guardStep).not.toMatch(/git config[^\n]*extraheader/);
    expect(guardStep).toContain('fetch --quiet origin "+refs/heads/main:refs/remotes/origin/main"');
    expect(guardStep).toContain('git merge-base --is-ancestor "$COMMIT" refs/remotes/origin/main');

    const guardIdx = publishJob.indexOf('name: Verify release commit is on main');
    const tagIdx = publishJob.indexOf('git tag -a');
    const promoteIdx = publishJob.indexOf('git_auth push origin "$RELEASE_COMMIT:refs/heads/production"');

    expect(guardIdx).toBeGreaterThan(-1);
    expect(tagIdx).toBeGreaterThan(guardIdx);
    expect(promoteIdx).toBeGreaterThan(tagIdx);

    const promoteStepMatch = publishJob.match(/name:\s*Promote the release to production[\s\S]*?(?=\n\s*-\s*name:|$)/);
    expect(promoteStepMatch).not.toBeNull();
    const promoteStep = promoteStepMatch![0];
    const promoteAncestryIdx = promoteStep.indexOf('git merge-base --is-ancestor "$RELEASE_COMMIT" refs/remotes/origin/main');
    const promotePushIdx = promoteStep.indexOf('git_auth push origin "$RELEASE_COMMIT:refs/heads/production"');
    expect(promoteAncestryIdx).toBeGreaterThan(-1);
    expect(promotePushIdx).toBeGreaterThan(promoteAncestryIdx);
  });
});

describe('Cross-job digest pinning and live-vs-attested asset parity', () => {
  const content = fs.readFileSync(workflowPath, 'utf8');
  const buildJob = getJobBlock(content, 'build');
  const publishJob = getJobBlock(content, 'publish');
  const smokeTests = getJobBlock(content, 'smoke-tests');
  const deployVerifyPath = path.resolve(process.cwd(), '.github/workflows/deploy-verify.yml');

  it('generates MANIFEST.sha256 and CycloneDX SBOM and exports archive_sha256, manifest_sha256, and sbom_sha256 from build and publish', () => {
    expect(buildJob).toContain('SOURCE_DATE_EPOCH=$(git show -s --format=%ct HEAD)');
    expect(buildJob).toContain('node scripts/ci/generate_asset_manifest.js --dist dist/client --output MANIFEST.sha256');
    expect(buildJob).toContain(
      "tar --sort=name --mtime=\"@${SOURCE_DATE_EPOCH}\" --owner=0 --group=0 --numeric-owner --exclude='*.map' --exclude='.vite' -cf - -C dist client deploy | gzip -n > \"$ARCHIVE_NAME\""
    );
    expect(buildJob).not.toContain('tar -czf "$ARCHIVE_NAME"');
    expect(buildJob).toContain(
      'node scripts/ci/generate_sbom.js --manifest MANIFEST.sha256 --archive "$ARCHIVE_NAME" --output "$SBOM_NAME"'
    );
    expect(buildJob).toContain('sha256sum "$ARCHIVE_NAME" MANIFEST.sha256 > SHA256SUMS');
    expect(buildJob).toContain('sha256sum "$SBOM_NAME" >> SHA256SUMS');
    expect(buildJob).toContain('archive_sha256: ${{ steps.package.outputs.archive_sha256 }}');
    expect(buildJob).toContain('manifest_sha256: ${{ steps.package.outputs.manifest_sha256 }}');
    expect(buildJob).toContain('sbom_sha256: ${{ steps.package.outputs.sbom_sha256 }}');
    expect(buildJob).toContain('MANIFEST.sha256');
    expect(buildJob).toContain('qrcraftly-v${{ steps.resolve.outputs.version }}.cdx.json');

    expect(publishJob).toContain('archive_sha256: ${{ needs.build.outputs.archive_sha256 }}');
    expect(publishJob).toContain('manifest_sha256: ${{ needs.build.outputs.manifest_sha256 }}');
    expect(publishJob).toContain('sbom_sha256: ${{ needs.build.outputs.sbom_sha256 }}');
  });

  it('verifies downloaded archive, manifest, and SBOM against build job outputs in publish before tagging, promoting, or attesting', () => {
    expect(publishJob).toContain('EXPECTED_ARCHIVE_SHA256: ${{ needs.build.outputs.archive_sha256 }}');
    expect(publishJob).toContain('EXPECTED_MANIFEST_SHA256: ${{ needs.build.outputs.manifest_sha256 }}');
    expect(publishJob).toContain('EXPECTED_SBOM_SHA256: ${{ needs.build.outputs.sbom_sha256 }}');
    expect(publishJob).toContain('"$ACTUAL_ARCHIVE_SHA256" != "$EXPECTED_ARCHIVE_SHA256"');
    expect(publishJob).toContain('"$ACTUAL_MANIFEST_SHA256" != "$EXPECTED_MANIFEST_SHA256"');
    expect(publishJob).toContain('"$ACTUAL_SBOM_SHA256" != "$EXPECTED_SBOM_SHA256"');

    const digestCheckIdx = publishJob.indexOf('"$ACTUAL_SBOM_SHA256" != "$EXPECTED_SBOM_SHA256"');
    const tagIdx = publishJob.indexOf('Create annotated tag');
    const promoteIdx = publishJob.indexOf('Promote the release to production');
    const attestIdx = publishJob.indexOf('actions/attest-build-provenance@');
    const attestSbomIdx = publishJob.indexOf('actions/attest-sbom@');

    expect(digestCheckIdx).toBeGreaterThan(-1);
    expect(tagIdx).toBeGreaterThan(digestCheckIdx);
    expect(promoteIdx).toBeGreaterThan(digestCheckIdx);
    expect(attestIdx).toBeGreaterThan(digestCheckIdx);
    expect(attestSbomIdx).toBeGreaterThan(digestCheckIdx);
  });

  it('verifies release artifact digests, SLSA provenance, CycloneDX SBOM attestation, deploy config CSP parity, and live-vs-attested manifest parity in smoke-tests', () => {
    expect(smokeTests).toContain('attestations: read');
    expect(smokeTests).toMatch(/uses: actions\/download-artifact@[0-9a-f]{40}/);
    expect(smokeTests).toContain('EXPECTED_ARCHIVE_SHA256: ${{ needs.publish.outputs.archive_sha256 }}');
    expect(smokeTests).toContain('EXPECTED_MANIFEST_SHA256: ${{ needs.publish.outputs.manifest_sha256 }}');
    expect(smokeTests).toContain('EXPECTED_SBOM_SHA256: ${{ needs.publish.outputs.sbom_sha256 }}');
    expect(smokeTests).toContain('(cd .release-artifact && sha256sum -c SHA256SUMS)');
    expect(smokeTests).toContain('!Array.isArray(bom.dependencies) || bom.dependencies.length === 0');
    expect(smokeTests).toContain('c.type === "library" && !depRefs.has(c["bom-ref"])');
    expect(smokeTests).toContain('gh attestation verify "$ARCHIVE_PATH" --repo "$GH_REPO"');
    expect(smokeTests).toContain('gh attestation verify "$MANIFEST_PATH" --repo "$GH_REPO"');
    expect(smokeTests).toContain('gh attestation verify "$SBOM_PATH" --repo "$GH_REPO"');
    expect(smokeTests).toContain(
      'gh attestation verify "$ARCHIVE_PATH" --repo "$GH_REPO" --predicate-type https://cyclonedx.org/bom'
    );
    expect(smokeTests).toContain('EXPECTED_MANIFEST_PATH: .release-artifact/MANIFEST.sha256');
    expect(smokeTests).toContain('test -f "$EXTRACTED_DIR/client/_headers"');
    expect(smokeTests).toContain('test -f "$EXTRACTED_DIR/deploy/nginx.conf"');
    expect(smokeTests).toContain('test -f "$EXTRACTED_DIR/deploy/Caddyfile"');
    expect(smokeTests).toContain('Content-Security-Policy');
    expect(smokeTests).toContain('add_header Content-Security-Policy \\"${EXPECTED_CSP}\\" always;');
    expect(smokeTests).toContain('Content-Security-Policy \\"${EXPECTED_CSP}\\"');

    const checksumIdx = smokeTests.indexOf('(cd .release-artifact && sha256sum -c SHA256SUMS)');
    const verifyArchiveIdx = smokeTests.indexOf('gh attestation verify "$ARCHIVE_PATH" --repo "$GH_REPO"');
    const verifyManifestIdx = smokeTests.indexOf('gh attestation verify "$MANIFEST_PATH" --repo "$GH_REPO"');
    const verifySbomProvIdx = smokeTests.indexOf('gh attestation verify "$SBOM_PATH" --repo "$GH_REPO"');
    const verifySbomIdx = smokeTests.indexOf(
      'gh attestation verify "$ARCHIVE_PATH" --repo "$GH_REPO" --predicate-type https://cyclonedx.org/bom'
    );
    const deployCheckIdx = smokeTests.indexOf('test -f "$EXTRACTED_DIR/deploy/Caddyfile"');
    const smokeIdx = smokeTests.indexOf('bash scripts/ci/run_smoke_tests.sh');
    expect(checksumIdx).toBeGreaterThan(-1);
    expect(verifyArchiveIdx).toBeGreaterThan(checksumIdx);
    expect(verifyManifestIdx).toBeGreaterThan(verifyArchiveIdx);
    expect(verifySbomProvIdx).toBeGreaterThan(verifyManifestIdx);
    expect(verifySbomIdx).toBeGreaterThan(verifySbomProvIdx);
    expect(deployCheckIdx).toBeGreaterThan(verifySbomIdx);
    expect(smokeIdx).toBeGreaterThan(deployCheckIdx);
  });

  it('builds MANIFEST.sha256 and cross-checks live staging responses in deploy-verify.yml', () => {
    const deployVerify = fs.readFileSync(deployVerifyPath, 'utf8');
    expect(deployVerify).toContain('pnpm run build');
    expect(deployVerify).toContain('node scripts/ci/generate_asset_manifest.js --dist dist/client --output MANIFEST.sha256');
    expect(deployVerify).toContain('EXPECTED_MANIFEST_PATH: MANIFEST.sha256');
  });
});

describe('Production branch state gating for historical republishes and current-head retries', () => {
  const content = fs.readFileSync(workflowPath, 'utf8');
  const publishJob = getJobBlock(content, 'publish');
  const smokeTests = getJobBlock(content, 'smoke-tests');
  const customDomainVersion = getJobBlock(content, 'custom-domain-version');
  const customDomainSmoke = getJobBlock(content, 'custom-domain-smoke');
  const publishRelease = getJobBlock(content, 'publish-release');

  it('exports production_matches_release from publish via step id promote', () => {
    expect(publishJob).toContain('production_matches_release: ${{ steps.promote.outputs.production_matches_release }}');

    const promoteStepMatch = publishJob.match(/name:\s*Promote the release to production[\s\S]*?(?=\n {6}- name:|$)/);
    expect(promoteStepMatch).not.toBeNull();
    const promoteStep = promoteStepMatch![0];

    expect(promoteStep).toMatch(/\bid:\s*promote\b/);
    expect(promoteStep).toContain('PRODUCTION_COMMIT=$(git rev-parse "refs/remotes/origin/production^{commit}")');

    // Exact-commit retry sets production_matches_release=true before the strict-ancestor check.
    const exactMatchIdx = promoteStep.indexOf('"$PRODUCTION_COMMIT" = "$RELEASE_COMMIT"');
    const strictAncestorIdx = promoteStep.indexOf(
      'git merge-base --is-ancestor "$RELEASE_COMMIT" refs/remotes/origin/production'
    );
    const nonAncestorIdx = promoteStep.indexOf(
      'git merge-base --is-ancestor refs/remotes/origin/production "$RELEASE_COMMIT"'
    );
    const pushIdx = promoteStep.indexOf('git_auth push origin "$RELEASE_COMMIT:refs/heads/production"');

    expect(exactMatchIdx).toBeGreaterThan(-1);
    expect(strictAncestorIdx).toBeGreaterThan(exactMatchIdx);
    expect(nonAncestorIdx).toBeGreaterThan(strictAncestorIdx);
    expect(pushIdx).toBeGreaterThan(nonAncestorIdx);

    const exactBranch = promoteStep.slice(exactMatchIdx, strictAncestorIdx);
    expect(exactBranch).toContain('echo "production_matches_release=true" >> "$GITHUB_OUTPUT"');

    const strictAncestorBranch = promoteStep.slice(strictAncestorIdx, nonAncestorIdx);
    expect(strictAncestorBranch).toContain('echo "production_matches_release=false" >> "$GITHUB_OUTPUT"');

    const pushBranch = promoteStep.slice(pushIdx);
    expect(pushBranch).toContain('echo "production_matches_release=true" >> "$GITHUB_OUTPUT"');
  });

  it('keeps artifact and provenance verification unconditional in smoke-tests while gating live polling and smoke tests', () => {
    const verifyStepMatch = smokeTests.match(
      /name:\s*Verify attested release artifact and provenance[\s\S]*?(?=\n {6}- name:|$)/
    );
    expect(verifyStepMatch).not.toBeNull();
    expect(verifyStepMatch![0]).not.toMatch(/^\s+if:/m);

    const summaryStepMatch = smokeTests.match(
      /name:\s*Note skipped live production verification[\s\S]*?(?=\n {6}- name:|$)/
    );
    expect(summaryStepMatch).not.toBeNull();
    expect(summaryStepMatch![0]).toContain("if: needs.publish.outputs.production_matches_release != 'true'");
    expect(summaryStepMatch![0]).toContain('>> "$GITHUB_STEP_SUMMARY"');

    for (const gatedStepName of [
      'Setup Environment',
      'Wait for workers.dev to serve this release',
      'Run Smoke Tests',
    ]) {
      const escaped = gatedStepName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const stepMatch = smokeTests.match(new RegExp(`name:\\s*${escaped}[\\s\\S]*?(?=\\n {6}- name:|$)`));
      expect(stepMatch, `expected step "${gatedStepName}" in smoke-tests`).not.toBeNull();
      expect(stepMatch![0]).toContain("if: needs.publish.outputs.production_matches_release == 'true'");
    }
  });

  it('gates custom-domain-version and custom-domain-smoke on published and production_matches_release', () => {
    const expectedIf =
      "if: needs.publish.outputs.published == 'true' && needs.publish.outputs.production_matches_release == 'true'";
    expect(customDomainVersion).toContain(expectedIf);
    expect(customDomainSmoke).toContain(expectedIf);
  });

  it('uses a fail-closed !cancelled() condition without always() and updates the step summary in publish-release', () => {
    expect(publishRelease).not.toMatch(/\balways\(\)/);
    expect(publishRelease).toContain('!cancelled()');
    expect(publishRelease).toContain("needs.publish.result == 'success'");
    expect(publishRelease).toContain("needs.publish.outputs.published == 'true'");
    expect(publishRelease).toContain("needs.smoke-tests.result == 'success'");
    expect(publishRelease).toContain(
      "needs.publish.outputs.production_matches_release == 'true' && needs.custom-domain-version.result == 'success'"
    );
    expect(publishRelease).toContain(
      "needs.publish.outputs.production_matches_release == 'false' && needs.custom-domain-version.result == 'skipped'"
    );

    expect(publishRelease).toContain(
      'PRODUCTION_MATCHES_RELEASE: ${{ needs.publish.outputs.production_matches_release }}'
    );
    expect(publishRelease).toContain('if [ "$PRODUCTION_MATCHES_RELEASE" = "true" ]; then');
    expect(publishRelease).toContain('Published historical release $RELEASE_TAG');
  });
});

