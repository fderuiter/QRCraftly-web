import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import prettier from 'prettier';
import { execFile } from './utils/execHelper';

// Import the pure, exported functions from release_engine.js
import {
  parseTagVersion,
  applyBump,
  computeNextBump,
  groupCommits,
  hasReleasableChanges,
  formatCommitSubject,
  formatChangelogSection,
  compareVersions,
  parseGitLog,
  insertChangelogSection,
  extractReleaseNotes,
  findPreviousVersion,
  formatReleaseNotes,
} from '../scripts/release_engine.js';

// ---------------------------------------------------------------------------
// parseTagVersion
// ---------------------------------------------------------------------------
describe('parseTagVersion', () => {
  it('should parse standard 3-part SemVer tags', () => {
    expect(parseTagVersion('v0.8.0')).toEqual({ major: 0, minor: 8, patch: 0 });
    expect(parseTagVersion('v1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parseTagVersion('0.6.1')).toEqual({ major: 0, minor: 6, patch: 1 });
  });

  it('should normalise legacy 4-digit tags by dropping the 4th digit', () => {
    expect(parseTagVersion('v0.7.0.3')).toEqual({ major: 0, minor: 7, patch: 0 });
    expect(parseTagVersion('v0.6.3.1')).toEqual({ major: 0, minor: 6, patch: 3 });
    expect(parseTagVersion('v0.7.0.0')).toEqual({ major: 0, minor: 7, patch: 0 });
  });

  it('should handle tags without v prefix', () => {
    expect(parseTagVersion('1.0.0')).toEqual({ major: 1, minor: 0, patch: 0 });
  });
});

// ---------------------------------------------------------------------------
// applyBump
// ---------------------------------------------------------------------------
describe('applyBump', () => {
  const base = { major: 0, minor: 7, patch: 3 };

  it('should bump patch correctly', () => {
    expect(applyBump(base, 'patch')).toBe('0.7.4');
  });

  it('should bump minor correctly (resetting patch)', () => {
    expect(applyBump(base, 'minor')).toBe('0.8.0');
  });

  it('should bump major correctly (resetting minor and patch)', () => {
    expect(applyBump(base, 'major')).toBe('1.0.0');
  });

  it('should bump major from 0.0.0 correctly', () => {
    expect(applyBump({ major: 0, minor: 0, patch: 0 }, 'major')).toBe('1.0.0');
  });
});

// ---------------------------------------------------------------------------
// computeNextBump
// ---------------------------------------------------------------------------
describe('computeNextBump', () => {
  const commit = (subject, body = '') => ({ subject, body, hash: 'abc1234', author: 'test' });

  it('should return null for empty commit list', () => {
    expect(computeNextBump([])).toBeNull();
  });

  it('should return patch for fix: commits', () => {
    expect(computeNextBump([commit('fix(auth): correct token refresh')])).toBe('patch');
  });

  it('should return patch for perf: commits', () => {
    expect(computeNextBump([commit('perf(worker): reduce allocation')])).toBe('patch');
  });

  it('should return patch for chore: commits', () => {
    expect(computeNextBump([commit('chore(deps): bump vite to 6')])).toBe('patch');
  });

  it('should return patch for docs: commits', () => {
    expect(computeNextBump([commit('docs(readme): update installation steps')])).toBe('patch');
  });

  it('should return minor for feat: commits', () => {
    expect(computeNextBump([commit('feat(qr): add logo embedding support')])).toBe('minor');
  });

  it('should return minor for mixed fix+feat (highest wins)', () => {
    expect(computeNextBump([
      commit('fix(auth): token expiry'),
      commit('feat(qr): logo embedding'),
    ])).toBe('minor');
  });

  it('should return major for feat!: (breaking shorthand)', () => {
    expect(computeNextBump([commit('feat!: remove legacy URL param support')])).toBe('major');
  });

  it('should return major for fix!: (breaking shorthand)', () => {
    expect(computeNextBump([commit('fix!: drop IE11 polyfills')])).toBe('major');
  });

  it('should return major for BREAKING CHANGE: in subject', () => {
    expect(computeNextBump([commit('BREAKING CHANGE: storage key renamed')])).toBe('major');
  });

  it('should return major for BREAKING CHANGE: in body', () => {
    expect(computeNextBump([
      commit('feat(qr): redesign core API', 'BREAKING CHANGE: QROptions.size renamed to QROptions.dimension')
    ])).toBe('major');
  });

  it('should short-circuit at major even if later commits are minor', () => {
    expect(computeNextBump([
      commit('feat!: breaking change'),
      commit('feat: new feature'),
      commit('fix: bugfix'),
    ])).toBe('major');
  });
});

// ---------------------------------------------------------------------------
// groupCommits
// ---------------------------------------------------------------------------
describe('groupCommits', () => {
  const commit = (subject, body = '') => ({ subject, body, hash: 'abc1234', author: 'test' });

  it('should group feat commits into features', () => {
    const c = commit('feat(qr): add logo support');
    const groups = groupCommits([c]);
    expect(groups.features).toContain(c);
    expect(groups.fixes.length).toBe(0);
  });

  it('should group fix commits into fixes', () => {
    const c = commit('fix(auth): token refresh');
    const groups = groupCommits([c]);
    expect(groups.fixes).toContain(c);
    expect(groups.features.length).toBe(0);
  });

  it('should group perf commits into performance', () => {
    const c = commit('perf(worker): zero-copy buffers');
    const groups = groupCommits([c]);
    expect(groups.performance).toContain(c);
  });

  it('should group chore, docs, refactor, test, ci, build commits into other', () => {
    const subjects = [
      'chore(deps): bump vite',
      'docs(adr): add ADR 0015',
      'refactor(qr): extract renderer',
      'test(unit): add coverage',
      'ci(actions): pin action versions',
      'build(vite): update config',
    ];
    for (const subject of subjects) {
      const c = commit(subject);
      const groups = groupCommits([c]);
      expect(groups.other).toContain(c);
    }
  });

  it('should group breaking change commits into breaking', () => {
    const c = commit('feat!: remove legacy API');
    const groups = groupCommits([c]);
    expect(groups.breaking).toContain(c);
    expect(groups.features.length).toBe(0);
  });

  it('should group commits with BREAKING CHANGE in body into breaking', () => {
    const c = commit('feat(qr): redesign API', 'BREAKING CHANGE: renamed options');
    const groups = groupCommits([c]);
    expect(groups.breaking).toContain(c);
  });

  it('should handle unknown commit types in other', () => {
    const c = commit('wip: experimenting');
    const groups = groupCommits([c]);
    expect(groups.other).toContain(c);
  });
});

// ---------------------------------------------------------------------------
// hasReleasableChanges
// ---------------------------------------------------------------------------
describe('hasReleasableChanges', () => {
  const commit = (subject: string, body = '') => ({ subject, body, hash: 'abc1234', author: 'test' });

  it('returns false for empty or maintenance-only commit lists', () => {
    expect(hasReleasableChanges([])).toBe(false);
    expect(
      hasReleasableChanges([
        commit('docs(readme): update'),
        commit('chore(deps): bump eslint'),
        commit('ci: tweak cache'),
        commit('refactor: extract helper'),
        commit('test: add unit test'),
      ])
    ).toBe(false);
  });

  it('returns true for breaking, feat, fix, or perf commits', () => {
    expect(hasReleasableChanges([commit('feat: new feature')])).toBe(true);
    expect(hasReleasableChanges([commit('fix(qr): contrast check')])).toBe(true);
    expect(hasReleasableChanges([commit('perf: faster decode')])).toBe(true);
    expect(hasReleasableChanges([commit('feat!: breaking change')])).toBe(true);
    expect(hasReleasableChanges([commit('chore: cleanup', 'BREAKING CHANGE: drop old flag')])).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// formatCommitSubject
// ---------------------------------------------------------------------------
describe('formatCommitSubject', () => {
  it('strips Conventional Commit prefixes, bolds scopes, and capitalizes descriptions', () => {
    expect(formatCommitSubject('feat: add logo support')).toBe('Add logo support');
    expect(formatCommitSubject('fix(qr): center logo backing')).toBe('**qr**: Center logo backing');
    expect(formatCommitSubject('feat!: remove legacy URL param support')).toBe('Remove legacy URL param support');
    expect(formatCommitSubject('fix(a11y)!: drop deprecated dialog role')).toBe('**a11y**: Drop deprecated dialog role');
    expect(formatCommitSubject('chore(deps): bump vite to 6')).toBe('**deps**: Bump vite to 6');
  });

  it('keeps non-Conventional commit subjects intact without stripping text', () => {
    expect(formatCommitSubject('Merge pull request #123 from user/branch')).toBe(
      'Merge pull request #123 from user/branch'
    );
    expect(formatCommitSubject('Update README with new screenshots')).toBe('Update README with new screenshots');
    expect(formatCommitSubject('WIP: experimenting with shaders')).toBe('WIP: experimenting with shaders');
    expect(formatCommitSubject('BREAKING CHANGE: storage key renamed')).toBe('BREAKING CHANGE: storage key renamed');
  });

  it('is idempotent on already-formatted descriptions', () => {
    expect(formatCommitSubject('**qr**: Center logo backing')).toBe('**qr**: Center logo backing');
    expect(formatCommitSubject('Add logo support')).toBe('Add logo support');
  });
});

// ---------------------------------------------------------------------------
// formatChangelogSection
// ---------------------------------------------------------------------------
describe('formatChangelogSection', () => {
  const mkCommit = (subject: string) => ({ subject, hash: 'a1b2c3d4e5f6', author: 'alice', body: '' });

  it('should produce a section header with version and date', () => {
    const result = formatChangelogSection('0.8.0', '2026-09-03', { breaking: [], features: [], fixes: [], performance: [], other: [] });
    expect(result).toContain('## [0.8.0] - 2026-09-03');
  });

  it('should include Features section with formatted feat commits', () => {
    const groups = { breaking: [], features: [mkCommit('feat(qr): add logo')], fixes: [], performance: [], other: [] };
    const result = formatChangelogSection('0.8.0', '2026-09-03', groups);
    expect(result).toContain('### Features');
    expect(result).toContain('- **qr**: Add logo (`a1b2c3d`)');
    expect(result).not.toContain('feat(qr):');
  });

  it('should include Bug Fixes section with formatted fix commits', () => {
    const groups = { breaking: [], features: [], fixes: [mkCommit('fix(auth): token refresh')], performance: [], other: [] };
    const result = formatChangelogSection('0.8.0', '2026-09-03', groups);
    expect(result).toContain('### Bug Fixes');
    expect(result).toContain('- **auth**: Token refresh (`a1b2c3d`)');
  });

  it('should include Breaking Changes section with formatted breaking commits', () => {
    const groups = { breaking: [mkCommit('feat!: remove old API')], features: [], fixes: [], performance: [], other: [] };
    const result = formatChangelogSection('0.8.0', '2026-09-03', groups);
    expect(result).toContain('### Breaking Changes');
    expect(result).toContain('- Remove old API (`a1b2c3d`)');
  });

  it('should preserve non-Conventional commit subjects intact', () => {
    const groups = { breaking: [], features: [], fixes: [], performance: [], other: [mkCommit('Update release checklist')] };
    const result = formatChangelogSection('0.8.0', '2026-09-03', groups);
    expect(result).toContain('### Maintenance');
    expect(result).toContain('- Update release checklist (`a1b2c3d`)');
  });

  it('should not include empty sections', () => {
    const groups = { breaking: [], features: [mkCommit('feat: new feature')], fixes: [], performance: [], other: [] };
    const result = formatChangelogSection('0.8.0', '2026-09-03', groups);
    expect(result).not.toContain('### Bug Fixes');
    expect(result).not.toContain('### Performance');
    expect(result).not.toContain('### Maintenance');
  });

  it('should use short 7-char hash in output', () => {
    const groups = { breaking: [], features: [mkCommit('feat: short hash test')], fixes: [], performance: [], other: [] };
    const result = formatChangelogSection('0.8.0', '2026-09-03', groups);
    expect(result).toContain('`a1b2c3d`');
    expect(result).not.toContain('a1b2c3d4e5f6');
  });

  it('should emit Prettier-compliant blank lines after all five ### headings and preserve conformance via insertChangelogSection', async () => {
    const groups = {
      breaking: [mkCommit('feat!: drop legacy query params')],
      features: [mkCommit('feat(qr): add logo backing')],
      fixes: [mkCommit('fix(scanner): handle blank frames')],
      performance: [mkCommit('perf(wasm): eliminate RGBA copy')],
      other: [mkCommit('chore(deps): bump vitest')],
    };

    const section = formatChangelogSection('0.20.0', '2026-12-29', groups);
    expect(section).toBe(
      [
        '## [0.20.0] - 2026-12-29',
        '',
        '### Breaking Changes',
        '',
        '- Drop legacy query params (`a1b2c3d`)',
        '',
        '### Features',
        '',
        '- **qr**: Add logo backing (`a1b2c3d`)',
        '',
        '### Bug Fixes',
        '',
        '- **scanner**: Handle blank frames (`a1b2c3d`)',
        '',
        '### Performance',
        '',
        '- **wasm**: Eliminate RGBA copy (`a1b2c3d`)',
        '',
        '### Maintenance',
        '',
        '- **deps**: Bump vitest (`a1b2c3d`)',
      ].join('\n')
    );

    const sparseSection = formatChangelogSection('0.20.1', '2026-12-30', {
      breaking: [],
      features: [mkCommit('feat: single group')],
      fixes: [],
      performance: [],
      other: [],
    });
    expect(sparseSection).toBe(
      ['## [0.20.1] - 2026-12-30', '', '### Features', '', '- Single group (`a1b2c3d`)'].join('\n')
    );

    const changelogPath = path.join(import.meta.dirname, '../CHANGELOG.md');
    const prettierConfigPath = path.join(import.meta.dirname, '../.prettierrc.json');
    const prettierConfig = await prettier.resolveConfig(changelogPath, {
      config: prettierConfigPath,
    });
    expect(prettierConfig).not.toBeNull();
    const prettierOptions = { ...prettierConfig, filepath: changelogPath };

    const existing = [
      '# Changelog',
      '',
      'All notable changes to this project will be documented in this file.',
      '',
      '---',
      '',
      '## [Unreleased]',
      '',
      '## [0.19.0] - 2026-12-22',
      '',
      '### Features',
      '',
      '- **qr**: Existing feature (`1111111`)',
      '',
    ].join('\n');

    const prepended = insertChangelogSection(existing, section);
    expect(await prettier.check(prepended, prettierOptions)).toBe(true);

    const initialized = insertChangelogSection('', section);
    expect(await prettier.check(initialized, prettierOptions)).toBe(true);
  });
});
// ---------------------------------------------------------------------------
// compareVersions
// ---------------------------------------------------------------------------
describe('compareVersions', () => {
  it('orders versions by major, then minor, then patch', () => {
    expect(compareVersions(parseTagVersion('0.9.0'), parseTagVersion('v0.8.0'))).toBeGreaterThan(0);
    expect(compareVersions(parseTagVersion('0.8.1'), parseTagVersion('0.8.0'))).toBeGreaterThan(0);
    expect(compareVersions(parseTagVersion('0.8.0'), parseTagVersion('v0.8.0'))).toBe(0);
    expect(compareVersions(parseTagVersion('0.7.9'), parseTagVersion('1.0.0'))).toBeLessThan(0);
  });
});

// ---------------------------------------------------------------------------
// parseGitLog
// ---------------------------------------------------------------------------
describe('parseGitLog', () => {
  const FS = '\x1f';
  const RS = '\x1e';

  it('keeps multi-line bodies with their commit instead of splitting them into bogus commits', () => {
    const raw =
      `aaa${FS}Fred${FS}feat(qr): redesign API${FS}Details line 1\n\nBREAKING CHANGE: renamed options${RS}\n` +
      `bbb${FS}Fred${FS}fix: small fix${FS}${RS}\n`;
    const commits = parseGitLog(raw);
    expect(commits).toHaveLength(2);
    expect(commits[0]).toEqual({
      hash: 'aaa',
      author: 'Fred',
      subject: 'feat(qr): redesign API',
      body: 'Details line 1\n\nBREAKING CHANGE: renamed options',
    });
    expect(commits[1].subject).toBe('fix: small fix');
    expect(computeNextBump(commits)).toBe('major');
  });

  it('returns no commits for empty output', () => {
    expect(parseGitLog('')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// insertChangelogSection / extractReleaseNotes
// ---------------------------------------------------------------------------
describe('insertChangelogSection', () => {
  const existing = [
    '# Changelog',
    '',
    'Intro.',
    '',
    '---',
    '',
    '## [Unreleased]',
    '',
    '## [0.8.0] - 2026-09-03',
    '',
    '### Features',
    '',
    '- feat: old (`aaaaaaa`)',
    '',
  ].join('\n');

  it('puts the new release below [Unreleased] and above the previous release', () => {
    const section = '## [0.9.0] - 2026-10-01\n\n### Bug Fixes\n- fix: new (`bbbbbbb`)';
    const updated = insertChangelogSection(existing, section);
    const unreleased = updated.indexOf('## [Unreleased]');
    const next = updated.indexOf('## [0.9.0]');
    const previous = updated.indexOf('## [0.8.0]');
    expect(unreleased).toBeLessThan(next);
    expect(next).toBeLessThan(previous);
    expect(updated).toContain('- fix: new (`bbbbbbb`)\n\n---\n\n## [0.8.0]');
  });

  it('creates a Keep a Changelog header when the file is empty', () => {
    const updated = insertChangelogSection('', '## [0.1.0] - 2026-10-01');
    expect(updated.startsWith('# Changelog')).toBe(true);
    expect(updated.indexOf('## [Unreleased]')).toBeLessThan(updated.indexOf('## [0.1.0]'));
  });
});

describe('extractReleaseNotes', () => {
  const changelog = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    '## [0.9.0] - 2026-10-01',
    '',
    '### Bug Fixes',
    '- fix: new',
    '',
    '---',
    '',
    '## [0.8.0] - 2026-09-03',
    '- feat: old',
  ].join('\r\n');

  it('returns only the body of the requested version', () => {
    expect(extractReleaseNotes(changelog, '0.9.0')).toBe('### Bug Fixes\n- fix: new');
    expect(extractReleaseNotes(changelog, '0.8.0')).toBe('- feat: old');
  });

  it('returns null for a version with no section', () => {
    expect(extractReleaseNotes(changelog, '1.0.0')).toBeNull();
  });
});

describe('findPreviousVersion', () => {
  const changelog = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    '## [0.16.0] - 2026-12-11',
    '- feat: latest',
    '',
    '---',
    '',
    '## [0.15.0] - 2026-11-10',
    '- feat: older',
    '',
    '## [0.14.0] - 2026-10-01',
    '- feat: oldest',
  ].join('\r\n');

  it('finds the next X.Y.Z heading after the requested version', () => {
    expect(findPreviousVersion(changelog, '0.16.0')).toBe('0.15.0');
    expect(findPreviousVersion(changelog, 'v0.15.0')).toBe('0.14.0');
  });

  it('returns null when no prior version exists or the version is missing', () => {
    expect(findPreviousVersion(changelog, '0.14.0')).toBeNull();
    expect(findPreviousVersion(changelog, '9.9.9')).toBeNull();
  });
});

describe('formatReleaseNotes and CLI --notes mode', () => {
  it('strips prefixes, generates highlights, collapses maintenance, and renders compare link', () => {
    const body = [
      '### Breaking Changes',
      '',
      '- feat!: drop legacy query params (`aaa1111`)',
      '',
      '### Security',
      '',
      '- fix(security): harden SVG sanitizer (`bbb2222`)',
      '',
      '### Features',
      '',
      '- feat(qr): add logo backing (`ccc3333`)',
      '- Plain non-conventional entry (`ddd4444`)',
      '',
      '### Maintenance',
      '',
      '- ci(release): pin checkout SHA (`eee5555`)',
      '- chore(deps): bump vitest (`fff6666`)',
    ].join('\n');

    const formatted = formatReleaseNotes('0.16.0', body, '0.15.0');
    expect(formatted).toContain('# QRCraftly v0.16.0');
    expect(formatted).toContain('https://qrcraftly.com');
    expect(formatted).toContain('[CHANGELOG.md](https://github.com/fderuiter/QRCraftly-web/blob/v0.16.0/CHANGELOG.md)');
    expect(formatted).toContain(
      'https://github.com/fderuiter/QRCraftly-web/compare/v0.15.0...v0.16.0'
    );
    expect(formatted).toContain('### Highlights');
    expect(formatted).toContain('- Drop legacy query params (`aaa1111`)');
    expect(formatted).toContain('- **security**: Harden SVG sanitizer (`bbb2222`)');
    expect(formatted).toContain('- **qr**: Add logo backing (`ccc3333`)');
    expect(formatted).toContain('- Plain non-conventional entry (`ddd4444`)');
    expect(formatted).not.toContain('feat(qr):');
    expect(formatted).not.toContain('fix(security):');
    expect(formatted).toContain('<details>\n<summary>Show 2 maintenance changes</summary>');
    expect(formatted).toContain('- **release**: Pin checkout SHA (`eee5555`)');
    expect(formatted).toContain('</details>');
    expect(formatted).toContain('qrcraftly-v0.16.0.cdx.json');
    expect(formatted).toContain('sha256sum -c SHA256SUMS');
    expect(formatted).toContain('gh attestation verify qrcraftly-v0.16.0.tar.gz --repo fderuiter/QRCraftly-web');
    expect(formatted).toContain('gh attestation verify MANIFEST.sha256 --repo fderuiter/QRCraftly-web');
    expect(formatted).toContain('gh attestation verify qrcraftly-v0.16.0.cdx.json --repo fderuiter/QRCraftly-web');
    expect(formatted).toContain(
      'gh attestation verify qrcraftly-v0.16.0.tar.gz --repo fderuiter/QRCraftly-web --predicate-type https://cyclonedx.org/bom'
    );
  });

  it('omits the compare link when no previous version is provided', () => {
    const formatted = formatReleaseNotes('0.1.0', '### Features\n\n- feat: initial release (`abc1234`)');
    expect(formatted).not.toContain('/compare/');
    expect(formatted).toContain('- Initial release (`abc1234`)');
  });

  it('preserves hand-written Highlights without duplicating bullets', () => {
    const body = [
      '### Highlights',
      '',
      '- Custom curated summary for this release.',
      '',
      '### Features',
      '',
      '- feat(qr): add logo backing (`ccc3333`)',
    ].join('\n');

    const formatted = formatReleaseNotes('0.17.0', body, '0.16.0');
    expect(formatted.match(/### Highlights/g)).toHaveLength(1);
    expect(formatted).toContain('- Custom curated summary for this release.');
    const highlightsIdx = formatted.indexOf('### Highlights');
    const featuresIdx = formatted.indexOf('### Features');
    const highlightsBlock = formatted.slice(highlightsIdx, featuresIdx);
    expect(highlightsBlock).not.toContain('Add logo backing');
  });

  it('normalises a leading v prefix and falls back when changelog body is empty', () => {
    const formatted = formatReleaseNotes('v0.16.0', '   ');
    expect(formatted).toContain('# QRCraftly v0.16.0');
    expect(formatted).toContain('Release v0.16.0');
    expect(formatted).not.toContain('### Highlights');
    expect(formatted).not.toContain('/compare/');
    expect(formatted).toContain('qrcraftly-v0.16.0.cdx.json');
    expect(formatted).toContain('gh attestation verify qrcraftly-v0.16.0.tar.gz --repo fderuiter/QRCraftly-web');
    expect(formatted).toContain('gh attestation verify MANIFEST.sha256 --repo fderuiter/QRCraftly-web');
    expect(formatted).toContain('gh attestation verify qrcraftly-v0.16.0.cdx.json --repo fderuiter/QRCraftly-web');
    expect(formatted).toContain(
      'gh attestation verify qrcraftly-v0.16.0.tar.gz --repo fderuiter/QRCraftly-web --predicate-type https://cyclonedx.org/bom'
    );
  });

  it('emits enriched release notes from the CLI for 0.16.0', () => {
    const scriptPath = path.join(import.meta.dirname, '../scripts/release_engine.js');
    const stdout = execFile(process.execPath, [scriptPath, '--notes', '0.16.0']);
    expect(stdout).toContain('# QRCraftly v0.16.0');
    expect(stdout).toContain('https://qrcraftly.com');
    expect(stdout).toContain('CHANGELOG.md');
    expect(stdout).toContain('https://github.com/fderuiter/QRCraftly-web/compare/v0.15.0...v0.16.0');
    expect(stdout).toContain('### Highlights');
    expect(stdout).toContain('### Security');
    expect(stdout).toContain('### Features');
    expect(stdout).toContain('### Bug Fixes');
    expect(stdout).toContain('<details>\n<summary>Show 39 maintenance changes</summary>');
    expect(stdout).not.toContain('- feat(');
    expect(stdout).not.toContain('- fix(');
    expect(stdout).toContain('qrcraftly-v0.16.0.cdx.json');
    expect(stdout).toContain('sha256sum -c SHA256SUMS');
    expect(stdout).toContain('gh attestation verify qrcraftly-v0.16.0.tar.gz --repo fderuiter/QRCraftly-web');
    expect(stdout).toContain('gh attestation verify MANIFEST.sha256 --repo fderuiter/QRCraftly-web');
    expect(stdout).toContain('gh attestation verify qrcraftly-v0.16.0.cdx.json --repo fderuiter/QRCraftly-web');
    expect(stdout).toContain(
      'gh attestation verify qrcraftly-v0.16.0.tar.gz --repo fderuiter/QRCraftly-web --predicate-type https://cyclonedx.org/bom'
    );
  });

  it('supports --changelog <path> in CLI --notes mode', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-engine-notes-'));
    try {
      const customChangelog = path.join(tmpDir, 'CHANGELOG.md');
      fs.writeFileSync(
        customChangelog,
        [
          '# Changelog',
          '',
          '## [0.2.0] - 2026-12-15',
          '',
          '### Features',
          '',
          '- feat(ui): add dark theme (`1111111`)',
          '',
          '### Maintenance',
          '',
          '- chore: clean up scripts (`2222222`)',
        ].join('\n'),
        'utf8'
      );
      const scriptPath = path.join(import.meta.dirname, '../scripts/release_engine.js');
      const stdout = execFile(process.execPath, [
        scriptPath,
        '--notes',
        '0.2.0',
        '--changelog',
        customChangelog,
      ]);
      expect(stdout).toContain('# QRCraftly v0.2.0');
      expect(stdout).not.toContain('/compare/');
      expect(stdout).toContain('### Highlights');
      expect(stdout).toContain('- **ui**: Add dark theme (`1111111`)');
      expect(stdout).toContain('<details>\n<summary>Show 1 maintenance change</summary>');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
