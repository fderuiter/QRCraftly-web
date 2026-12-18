import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * The dependency and build supply-chain policy in docs/SECURITY.md (#1351), checked against the
 * files that carry it, so a quiet edit cannot weaken it.
 */

const root = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

const CONVENTIONAL_PR_TITLE_PATTERN =
  '^(feat|fix|perf|refactor|docs|chore|test|ci|build|style|revert)(\\([a-z0-9._/-]+\\))?!?: .+';
const CONVENTIONAL_PR_TITLE_RE =
  /^(feat|fix|perf|refactor|docs|chore|test|ci|build|style|revert)(\([a-z0-9._/-]+\))?!?: .+/;
const IMMUTABLE_DIGEST_REF_RE = /^[^@\s]+@sha256:[0-9a-f]{64}$/;

interface DevcontainerConfig {
  image?: unknown;
  features?: Record<string, unknown>;
}

interface DependabotGroupConfig {
  dependencyType?: string;
  patterns: string[];
  updateTypes: string[];
}

interface DependabotUpdateConfig {
  ecosystem: string;
  directory?: string;
  schedule: Record<string, string>;
  cooldown: Record<string, number>;
  openPullRequestsLimit?: number;
  labels: string[];
  commitMessage: Record<string, string>;
  groups: Record<string, DependabotGroupConfig>;
  ignore: string[];
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"')) {
    const endQuote = trimmed.indexOf('"', 1);
    if (endQuote !== -1) return trimmed.slice(1, endQuote);
  }
  if (trimmed.startsWith("'")) {
    const endQuote = trimmed.indexOf("'", 1);
    if (endQuote !== -1) return trimmed.slice(1, endQuote);
  }
  const commentIndex = trimmed.indexOf(' #');
  return (commentIndex === -1 ? trimmed : trimmed.slice(0, commentIndex)).trim();
}

function parseDependabotUpdates(yaml: string): DependabotUpdateConfig[] {
  const updates: DependabotUpdateConfig[] = [];
  let inUpdates = false;
  let current: DependabotUpdateConfig | null = null;
  let section = '';
  let currentGroup: DependabotGroupConfig | null = null;
  let groupSubSection = '';

  for (const rawLine of yaml.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    if (indent === 0) {
      inUpdates = trimmed === 'updates:';
      current = null;
      section = '';
      currentGroup = null;
      groupSubSection = '';
      continue;
    }

    if (!inUpdates) continue;

    const entryMatch = /^-\s+package-ecosystem:\s*(.+)$/.exec(trimmed);
    if (indent === 2 && entryMatch) {
      current = {
        ecosystem: unquoteYamlScalar(entryMatch[1]),
        schedule: {},
        cooldown: {},
        labels: [],
        commitMessage: {},
        groups: {},
        ignore: [],
      };
      updates.push(current);
      section = '';
      currentGroup = null;
      groupSubSection = '';
      continue;
    }

    if (!current) continue;

    if (indent === 4) {
      currentGroup = null;
      groupSubSection = '';
      const kv = /^([a-z0-9-]+):(?:\s*(.+))?$/.exec(trimmed);
      if (!kv) continue;
      const [, key, rawVal] = kv;
      if (rawVal === undefined) {
        section = key;
      } else {
        section = '';
        const value = unquoteYamlScalar(rawVal);
        if (key === 'directory') current.directory = value;
        if (key === 'open-pull-requests-limit') {
          current.openPullRequestsLimit = Number(value);
        }
      }
      continue;
    }

    if (indent === 6) {
      groupSubSection = '';
      if (section === 'labels') {
        const listItem = /^-\s+(.+)$/.exec(trimmed);
        if (listItem) current.labels.push(unquoteYamlScalar(listItem[1]));
      } else if (section === 'ignore') {
        const ignoreItem = /^-\s+dependency-name:\s*(.+)$/.exec(trimmed);
        if (ignoreItem) current.ignore.push(unquoteYamlScalar(ignoreItem[1]));
      } else if (section === 'groups') {
        const groupHeader = /^([a-z0-9-]+):$/.exec(trimmed);
        if (groupHeader) {
          currentGroup = { patterns: [], updateTypes: [] };
          current.groups[groupHeader[1]] = currentGroup;
        }
      } else {
        const kv = /^([a-z0-9-]+):\s*(.+)$/.exec(trimmed);
        if (!kv) continue;
        const [, key, rawVal] = kv;
        const value = unquoteYamlScalar(rawVal);
        if (section === 'schedule') current.schedule[key] = value;
        if (section === 'cooldown') current.cooldown[key] = Number(value);
        if (section === 'commit-message') current.commitMessage[key] = value;
      }
      continue;
    }

    if (indent === 8 && section === 'groups' && currentGroup) {
      const kv = /^([a-z0-9-]+):(?:\s*(.+))?$/.exec(trimmed);
      if (!kv) continue;
      const [, key, rawVal] = kv;
      if (rawVal === undefined) {
        groupSubSection = key;
      } else {
        groupSubSection = '';
        if (key === 'dependency-type') {
          currentGroup.dependencyType = unquoteYamlScalar(rawVal);
        }
      }
      continue;
    }

    if (indent === 10 && section === 'groups' && currentGroup) {
      const listItem = /^-\s+(.+)$/.exec(trimmed);
      if (!listItem) continue;
      const value = unquoteYamlScalar(listItem[1]);
      if (groupSubSection === 'patterns') currentGroup.patterns.push(value);
      if (groupSubSection === 'update-types') currentGroup.updateTypes.push(value);
    }
  }

  return updates;
}

function ciFiles(): string[] {
  const workflows = fs.readdirSync(path.join(root, '.github/workflows')).map((file) => `.github/workflows/${file}`);
  const actions = fs.readdirSync(path.join(root, '.github/actions')).map((dir) => `.github/actions/${dir}/action.yml`);
  return [...workflows, ...actions].filter((file) => /\.ya?ml$/.test(file) && fs.existsSync(path.join(root, file)));
}

describe('supply chain policy (#1351)', () => {
  it('installs dependencies in CI only from the committed lockfile', () => {
    const installs: string[] = [];
    for (const file of ciFiles()) {
      for (const line of read(file).split(/\r?\n/)) {
        if (/\bpnpm (install|i|add)\b/.test(line) && !line.trim().startsWith('#')) installs.push(`${file}: ${line.trim()}`);
        expect(line, `${file} uses another package manager`).not.toMatch(/(^|\s)(npm (install|ci|i)|npx|yarn)\s/);
      }
    }
    expect(installs.length).toBeGreaterThan(0);
    for (const install of installs) expect(install).toMatch(/pnpm install --frozen-lockfile/);
  });

  it('pins the exact pnpm version and resolves every package from the registry with a SHA-512 hash', () => {
    const pkg = JSON.parse(read('package.json')) as { packageManager: string };
    expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+(\+sha\d+\.[0-9a-f]+)?$/);

    const lock = read('pnpm-lock.yaml');
    const resolutions = lock.split(/\r?\n/).filter((line) => /^\s+resolution:/.test(line));
    expect(resolutions.length).toBeGreaterThan(100);
    // No git, tarball or directory dependencies: each one is a registry package with integrity.
    expect(resolutions.filter((line) => !/resolution: \{integrity: sha512-[A-Za-z0-9+/=]+\}/.test(line))).toEqual([]);
  });

  it('lets only reviewed packages run install scripts and waits a day before using a new release', () => {
    const workspace = read('pnpm-workspace.yaml');
    expect(workspace).toMatch(/^strictDepBuilds: true$/m);
    expect(workspace).toMatch(/^minimumReleaseAge: 1440$/m);
    const allowBuilds = /^allowBuilds:\r?\n((?:\s+.+\r?\n)+)/m.exec(workspace)?.[1] ?? '';
    const allowed = allowBuilds
      .split(/\r?\n/)
      .map((line) => /^\s+([^:#\s]+):\s*true/.exec(line)?.[1])
      .filter(Boolean);
    // Adding a package here lets its install script run on every developer machine and in CI.
    // Review the script, then update this list and the Supply Chain section of docs/SECURITY.md.
    expect(allowed).toEqual(['esbuild', 'workerd']);
  });

  it('keeps automated advisories and update checks on for every ecosystem', () => {
    const dependabot = read('.github/dependabot.yml');
    const prTitleWorkflow = read('.github/workflows/pr-title.yml');
    expect(prTitleWorkflow).toContain(`pattern='${CONVENTIONAL_PR_TITLE_PATTERN}'`);

    const updates = parseDependabotUpdates(dependabot);
    const byEcosystem = new Map(updates.map((entry) => [entry.ecosystem, entry]));

    const expectedEcosystems: Record<
      string,
      { prefix: string; label: string; supportsSemverCooldown: boolean }
    > = {
      'github-actions': { prefix: 'ci', label: 'github_actions', supportsSemverCooldown: false },
      pip: { prefix: 'chore', label: 'python', supportsSemverCooldown: true },
      npm: { prefix: 'chore', label: 'javascript', supportsSemverCooldown: true },
      devcontainers: { prefix: 'chore', label: 'area:ci', supportsSemverCooldown: false },
    };

    expect(Array.from(byEcosystem.keys()).sort()).toEqual(Object.keys(expectedEcosystems).sort());

    for (const [ecosystem, expected] of Object.entries(expectedEcosystems)) {
      const entry = byEcosystem.get(ecosystem);
      expect(entry, `missing Dependabot block for ${ecosystem}`).toBeDefined();
      if (!entry) continue;

      expect(entry.directory, `${ecosystem} directory`).toBe('/');
      expect(entry.schedule.interval, `${ecosystem} schedule interval`).toBe('weekly');
      expect(entry.cooldown['default-days'], `${ecosystem} cooldown default-days`).toBeGreaterThanOrEqual(1);
      if (expected.supportsSemverCooldown) {
        expect(
          entry.cooldown['semver-major-days'],
          `${ecosystem} cooldown semver-major-days`
        ).toBeGreaterThanOrEqual(7);
      } else {
        // Dependabot rejects semver-*-days cooldown keys for github-actions and devcontainers.
        expect(
          entry.cooldown['semver-major-days'],
          `${ecosystem} must not set unsupported cooldown semver-major-days`
        ).toBeUndefined();
        expect(
          entry.cooldown['semver-minor-days'],
          `${ecosystem} must not set unsupported cooldown semver-minor-days`
        ).toBeUndefined();
        expect(
          entry.cooldown['semver-patch-days'],
          `${ecosystem} must not set unsupported cooldown semver-patch-days`
        ).toBeUndefined();
      }
      expect(
        Number.isInteger(entry.openPullRequestsLimit) && (entry.openPullRequestsLimit ?? 0) > 0,
        `${ecosystem} open-pull-requests-limit`
      ).toBe(true);
      expect(entry.labels, `${ecosystem} labels`).toContain('dependencies');
      expect(entry.labels, `${ecosystem} ecosystem label`).toContain(expected.label);

      expect(entry.commitMessage.prefix, `${ecosystem} commit-message prefix`).toBe(expected.prefix);
      expect(entry.commitMessage.include, `${ecosystem} commit-message include`).toBe('scope');
      expect(
        `${entry.commitMessage.prefix}(deps): bump example from 1.0.0 to 1.1.0`,
        `${ecosystem} generated PR title matches pr-title.yml`
      ).toMatch(CONVENTIONAL_PR_TITLE_RE);

      const groupEntries = Object.entries(entry.groups);
      expect(groupEntries.length, `${ecosystem} groups`).toBeGreaterThan(0);
      for (const [groupName, group] of groupEntries) {
        expect(
          [...group.updateTypes].sort(),
          `${ecosystem}.${groupName} groups only non-major updates`
        ).toEqual(['minor', 'patch']);
      }
    }

    expect(byEcosystem.get('pip')?.ignore, 'pip preserves mcp ignore for Semgrep').toContain('mcp');
    expect(Object.keys(byEcosystem.get('npm')?.groups ?? {}).sort()).toEqual([
      'dev-dependencies',
      'production-dependencies',
    ]);

    expect(read('.github/workflows/main.yml')).toContain('uses: ./.github/actions/dependency-audits');
    expect(read('.github/actions/dependency-audits/action.yml')).toMatch(
      /node scripts\/ci\/pnpm_audit\.js --audit-level=high/
    );
    expect(read('.github/actions/dependency-audits/action.yml')).toMatch(/node scripts\/ci\/python_audit\.js/);
    expect(read('.github/workflows/audit-moderate.yml')).toMatch(
      /node scripts\/ci\/pnpm_audit\.js --audit-level=moderate/
    );
    expect(read('.github/workflows/audit-moderate.yml')).toMatch(/node scripts\/ci\/python_audit\.js/);
    expect(read('scripts/ci/pnpm_audit.js')).toContain("execBinary('pnpm'");
    expect(read('scripts/ci/pnpm_audit.js')).toContain("'pnpm-workspace.yaml'");
    expect(read('scripts/ci/python_audit.js')).toContain("execBinary('pip-audit'");
    expect(read('scripts/ci/python_audit.js')).toContain("'requirements.txt'");
  });

  it('enforces SHA-pinned dependency review with moderate severity and AGPL-compatible license policy on pull requests', () => {
    const mainWorkflow = read('.github/workflows/main.yml');
    const lines = mainWorkflow.split(/\r?\n/);
    const startIdx = lines.findIndex((line) => line === '  dependency-review:');
    expect(startIdx, 'main.yml must declare a dependency-review job').toBeGreaterThan(-1);
    const nextJobOffset = lines.slice(startIdx + 1).findIndex((line) => /^ {2}[a-z0-9-]+:$/.test(line));
    const endIdx = nextJobOffset === -1 ? lines.length : startIdx + 1 + nextJobOffset;
    const depReviewJob = lines.slice(startIdx + 1, endIdx).join('\n');

    expect(depReviewJob).toContain("if: needs.plan.outputs.dependency_review == 'true'");
    expect(depReviewJob).toMatch(/permissions:\r?\n\s+contents: read/);
    expect(depReviewJob).not.toMatch(/:\s*write\b/);
    expect(depReviewJob).toMatch(/timeout-minutes:\s*[1-9]\d*/);
    expect(depReviewJob).toContain('persist-credentials: false');
    expect(depReviewJob).toMatch(/uses: actions\/dependency-review-action@[0-9a-f]{40}\s+#\s+v\d+\.\d+\.\d+/);
    expect(depReviewJob).toContain('fail-on-severity: moderate');
    expect(depReviewJob).toContain('comment-summary-in-pr: never');
    expect(depReviewJob).toMatch(/deny-licenses:\s*.+GPL-2\.0-only/);
    expect(depReviewJob).toMatch(/deny-licenses:\s*.+SSPL-1\.0/);
    expect(depReviewJob).toMatch(/deny-licenses:\s*.+BUSL-1\.1/);

    const securityDoc = read('docs/SECURITY.md');
    expect(securityDoc).toContain('dependency-review');
    expect(securityDoc).toContain('actions/dependency-review-action');
  });

  it('pins the devcontainer base image and every remote OCI feature to an immutable SHA-256 digest', () => {
    const devcontainer = JSON.parse(read('.devcontainer/devcontainer.json')) as DevcontainerConfig;

    expect(typeof devcontainer.image, '.devcontainer/devcontainer.json "image" must be a string').toBe('string');
    expect(
      devcontainer.image,
      `.devcontainer/devcontainer.json "image" (${String(devcontainer.image)}) must end with a 64-character lowercase @sha256: digest`
    ).toMatch(IMMUTABLE_DIGEST_REF_RE);

    expect(
      devcontainer.features && typeof devcontainer.features === 'object' && !Array.isArray(devcontainer.features),
      '.devcontainer/devcontainer.json "features" must be an object'
    ).toBe(true);

    const remoteFeatures = Object.keys(devcontainer.features ?? {}).filter(
      (key) => !key.startsWith('./') && !key.startsWith('../') && !key.startsWith('/')
    );
    expect(remoteFeatures.length, '.devcontainer/devcontainer.json must declare remote OCI features').toBeGreaterThan(
      0
    );

    for (const feature of remoteFeatures) {
      expect(
        feature,
        `.devcontainer/devcontainer.json feature "${feature}" must end with a 64-character lowercase @sha256: digest`
      ).toMatch(IMMUTABLE_DIGEST_REF_RE);
    }
  });

  it('audits the emitted assets as the last step of every build', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    const steps = pkg.scripts.postbuild.split('&&').map((step) => step.trim());
    const audit = steps.indexOf('node scripts/emitted_asset_audit.js');
    expect(audit).toBeGreaterThan(steps.indexOf('node scripts/csp_hash_injector.js'));
    expect(audit).toBeGreaterThan(steps.indexOf('node scripts/generate_sw.js'));
  });
});
