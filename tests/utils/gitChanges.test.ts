import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  decodeGitPath,
  parseGitStatus,
  parseGitDiff,
  parseGitDiffNul,
  parseArgs,
  FIX_NO_GIT,
  fixFetch,
  classifyCiEnvironment,
  resolveChangedFiles,
} from '../../scripts/utils/gitChanges.js';

describe('scripts/utils/gitChanges.js', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('decodeGitPath()', () => {
    it('strips enclosing double quotes and decodes octal UTF-8 sequences', () => {
      expect(decodeGitPath('"src/components/ui/caf\\303\\251.tsx"')).toBe('src/components/ui/café.tsx');
    });

    it('decodes control, quote, slash, and space escape sequences', () => {
      expect(decodeGitPath('"a\\nb\\tc\\rd\\be\\ff\\vg\\a\\"\\\\\\ \\/\\\'"')).toBe('a\nb\tc\rd\be\ff\vg\x07"\\ /\'');
    });

    it('preserves unrecognized escapes, out-of-range octal sequences, and trailing backslashes', () => {
      expect(decodeGitPath('path\\xfile')).toBe('path\\xfile');
      expect(decodeGitPath('invalid_\\777_seq.ts')).toBe('invalid_\\777_seq.ts');
      expect(decodeGitPath('trailing\\')).toBe('trailing\\');
    });

    it('falls back to non-fatal UTF-8 decoding for invalid byte sequences', () => {
      const decoded = decodeGitPath('"src/\\377.ts"');
      expect(decoded).toContain('src/');
      expect(decoded).toContain('.ts');
    });
  });

  describe('parseGitStatus()', () => {
    it('parses modified, untracked, renamed, quoted, and Windows-separated paths', () => {
      const stdout = [
        ' M src\\components\\ui\\Button.tsx',
        '?? "src/components/ui/my file \\303\\251.tsx"',
        ' R  "old.tsx" -> "src/components/ui/New Button.tsx"',
        '',
        'X',
      ].join('\r\n');

      const files = parseGitStatus(stdout);
      expect(files).toEqual(
        new Set([
          'src/components/ui/Button.tsx',
          'src/components/ui/my file é.tsx',
          'src/components/ui/New Button.tsx',
        ])
      );
    });
  });

  describe('parseGitDiff()', () => {
    it('decodes quoted octal paths and normalizes separators', () => {
      const stdout = 'src/types.ts\r\n"src/components/ui/caf\\303\\251.tsx"\n"src\\\\constants.ts"\n\n';
      const files = parseGitDiff(stdout);
      expect(files).toEqual(new Set(['src/types.ts', 'src/components/ui/café.tsx', 'src/constants.ts']));
      expect(parseGitDiff('').size).toBe(0);
    });
  });

  describe('parseGitDiffNul()', () => {
    it('splits NUL-delimited output and normalizes backslashes', () => {
      const files = parseGitDiffNul('src\\a.ts\0src/b é.ts\0');
      expect(files).toEqual(new Set(['src/a.ts', 'src/b é.ts']));
      expect(parseGitDiffNul('').size).toBe(0);
    });
  });

  describe('parseArgs()', () => {
    it('filters flags and splits space/comma-separated unknown arguments', () => {
      const parsed = parseArgs(['--staged', 'src/a.ts,src/b.ts', 'src/c.ts  src/d.ts', '   '], {
        existsSync: () => false,
      });
      expect(parsed).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts']);
    });

    it('preserves paths with spaces when isKnownPath returns true or file exists on disk', () => {
      const known = parseArgs(['src/components/known with spaces.tsx'], {
        existsSync: () => false,
        isKnownPath: (p) => p === 'src/components/known with spaces.tsx',
      });
      expect(known).toEqual(['src/components/known with spaces.tsx']);

      const onDisk = parseArgs(['src\\components\\disk with spaces.tsx'], {
        repoRoot: '/repo',
        existsSync: (p) => String(p).endsWith('disk with spaces.tsx'),
      });
      expect(onDisk).toEqual(['src/components/disk with spaces.tsx']);
    });
  });

  describe('fixFetch() and FIX_NO_GIT', () => {
    it('builds actionable fetch instructions for remote/branch refs', () => {
      expect(fixFetch('origin/release/v1')).toContain('git fetch origin release/v1');
      expect(fixFetch('origin/main')).toContain('git diff --name-only origin/main...HEAD');
      expect(FIX_NO_GIT).toContain('SKIP_GIT_VALIDATION=1');
    });
  });

  describe('classifyCiEnvironment()', () => {
    it('classifies GitHub Actions, Cloudflare, other CI, SKIP_GIT_VALIDATION, and local environments', () => {
      expect(classifyCiEnvironment({ CI: 'true', GITHUB_ACTIONS: 'true' })).toEqual({
        isCloudflare: false,
        isGHA: true,
        isOtherCI: false,
        isCI: true,
        shouldSkip: false,
      });

      expect(classifyCiEnvironment({ CI: 'true', CF_PAGES: '1' })).toEqual({
        isCloudflare: true,
        isGHA: false,
        isOtherCI: true,
        isCI: true,
        shouldSkip: true,
      });

      expect(classifyCiEnvironment({ CI: 'true', CLOUDFLARE_ACCOUNT_ID: 'acc' }).shouldSkip).toBe(true);
      expect(classifyCiEnvironment({ SKIP_GIT_VALIDATION: '1' }).shouldSkip).toBe(true);
      expect(classifyCiEnvironment({})).toEqual({
        isCloudflare: false,
        isGHA: false,
        isOtherCI: false,
        isCI: false,
        shouldSkip: false,
      });
    });
  });

  describe('resolveChangedFiles()', () => {
    const baseOptions = {
      logPrefix: '[Test Resolver]',
      scriptPath: 'scripts/test_script.js',
      repoRoot: '/repo',
      existsSync: () => true,
    };

    it('skips when SKIP_GIT_VALIDATION or Cloudflare CI is active', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const result = resolveChangedFiles({
        ...baseOptions,
        env: { CI: 'true', CF_PAGES: '1' },
        argv: ['node', 'scripts/test_script.js'],
      });
      expect(result).toEqual({ status: 'skip', reason: 'env' });
    });

    it('respects preferExplicitArgsInCi when explicit file args are passed in CI', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const preferArgs = resolveChangedFiles({
        ...baseOptions,
        preferExplicitArgsInCi: true,
        env: { CI: 'true', GITHUB_ACTIONS: 'true' },
        argv: ['node', 'scripts/test_script.js', 'src/a.ts'],
        execSync: () => {
          throw new Error('git should not be called');
        },
      });
      expect(preferArgs).toEqual({ status: 'ok', files: new Set(['src/a.ts']) });

      const preferCiDiff = resolveChangedFiles({
        ...baseOptions,
        preferExplicitArgsInCi: false,
        env: { CI: 'true', GITHUB_ACTIONS: 'true' },
        argv: ['node', 'scripts/test_script.js', 'src/a.ts'],
        execSync: () => 'src/from-ci.ts\n',
      });
      expect(preferCiDiff).toEqual({ status: 'ok', files: new Set(['src/from-ci.ts']) });
    });

    it('falls back through fetch retry, triple-dot, double-dot, and direct diff in CI', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const calls: string[] = [];

      const result = resolveChangedFiles({
        ...baseOptions,
        env: { CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' },
        argv: ['node', 'scripts/test_script.js'],
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          calls.push(cmd);
          if (cmd === 'git fetch origin main:refs/remotes/origin/main') return '';
          if (cmd === 'git diff --name-only origin/main HEAD') {
            return '"src/components/ui/caf\\303\\251.tsx"\n';
          }
          throw new Error(`failed: ${cmd}`);
        },
      });

      expect(calls).toEqual([
        'git diff --name-only origin/main...HEAD',
        'git fetch origin main:refs/remotes/origin/main',
        'git diff --name-only origin/main...HEAD',
        'git diff --name-only origin/main..HEAD',
        'git diff --name-only origin/main HEAD',
      ]);
      expect(result).toEqual({ status: 'ok', files: new Set(['src/components/ui/café.tsx']) });
    });

    it('fails closed with scriptPath in Fix message when staged or status queries fail', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const errors: string[] = [];
      vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.join(' ')));

      const stagedErr = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js', '--staged'],
        execSync: () => {
          throw new Error('index locked');
        },
      });
      expect(stagedErr).toEqual({ status: 'error' });
      expect(errors.some((l) => l.includes('node scripts/test_script.js <file>...'))).toBe(true);

      errors.length = 0;
      const statusErr = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js'],
        execSync: () => {
          throw new Error('git status failed');
        },
      });
      expect(statusErr).toEqual({ status: 'error' });
      expect(errors.some((l) => l.includes('git status') && l.includes('node scripts/test_script.js <file>...'))).toBe(
        true
      );
    });

    it('returns skip when local staged or working tree has no changes', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const noStaged = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js', '--staged'],
        execSync: () => '',
      });
      expect(noStaged).toEqual({ status: 'skip', reason: 'no-staged-changes' });

      const noLocal = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js'],
        execSync: () => '   \n',
      });
      expect(noLocal).toEqual({ status: 'skip', reason: 'no-local-changes' });
    });

    it('unions git status with <baseRef>...HEAD in local default mode', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const calls: string[] = [];

      const result = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js'],
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          calls.push(cmd);
          if (cmd === 'git status --porcelain') return ' M docs/SECURITY.md\n';
          if (cmd === 'git rev-parse --verify --quiet origin/main') {
            throw new Error('missing origin/main');
          }
          if (cmd === 'git rev-parse --verify --quiet main') return 'abc123\n';
          if (cmd === 'git diff --name-only main...HEAD') {
            return 'src/packages/core/types.ts\n';
          }
          throw new Error(`Unexpected command: ${cmd}`);
        },
      });

      expect(calls).toEqual([
        'git status --porcelain',
        'git rev-parse --verify --quiet origin/main',
        'git rev-parse --verify --quiet main',
        'git diff --name-only main...HEAD',
      ]);
      expect(result).toEqual({
        status: 'ok',
        files: new Set(['docs/SECURITY.md', 'src/packages/core/types.ts']),
      });
    });

    it('falls back cleanly to git status when no local base ref exists in default mode', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});

      const withUncommitted = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js'],
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          if (cmd === 'git status --porcelain') return ' M src/a.ts\n';
          if (cmd.startsWith('git rev-parse --verify --quiet ')) {
            throw new Error('no ref');
          }
          throw new Error(`Unexpected command: ${cmd}`);
        },
      });
      expect(withUncommitted).toEqual({ status: 'ok', files: new Set(['src/a.ts']) });

      const cleanRepoNoBase = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js'],
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          if (cmd === 'git status --porcelain') return '';
          if (cmd.startsWith('git rev-parse --verify --quiet ')) {
            throw new Error('no ref');
          }
          throw new Error(`Unexpected command: ${cmd}`);
        },
      });
      expect(cleanRepoNoBase).toEqual({ status: 'skip', reason: 'no-local-changes' });
    });

    it('diffs only <baseRef>...HEAD in --branch mode and ignores unstaged edits', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const calls: string[] = [];

      const result = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js', '--branch'],
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          calls.push(cmd);
          if (cmd === 'git rev-parse --verify --quiet origin/main') return 'abc123\n';
          if (cmd === 'git diff --name-only origin/main...HEAD') {
            return 'src/packages/core/types.ts\n';
          }
          throw new Error(`Unexpected command: ${cmd}`);
        },
      });

      expect(calls).toEqual([
        'git rev-parse --verify --quiet origin/main',
        'git diff --name-only origin/main...HEAD',
      ]);
      expect(result).toEqual({ status: 'ok', files: new Set(['src/packages/core/types.ts']) });

      const noBranchChanges = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js', '--branch'],
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          if (cmd === 'git rev-parse --verify --quiet origin/main') return 'abc123\n';
          if (cmd === 'git diff --name-only origin/main...HEAD') return '';
          throw new Error(`Unexpected command: ${cmd}`);
        },
      });
      expect(noBranchChanges).toEqual({ status: 'skip', reason: 'no-branch-changes' });
    });

    it('fails closed with Fix message when --branch has no base ref or git diff fails', () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const errors: string[] = [];
      vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.join(' ')));

      const missingBase = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js', '--branch'],
        execSync: () => {
          throw new Error('unknown revision');
        },
      });
      expect(missingBase).toEqual({ status: 'error' });
      expect(
        errors.some((l) => l.startsWith('Fix:') && l.includes('git fetch origin main') && l.includes('node scripts/test_script.js <file>...'))
      ).toBe(true);

      errors.length = 0;
      const diffFailure = resolveChangedFiles({
        ...baseOptions,
        env: {},
        argv: ['node', 'scripts/test_script.js', '--branch'],
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          if (cmd === 'git rev-parse --verify --quiet origin/main') return 'abc123\n';
          throw new Error('no common ancestor');
        },
      });
      expect(diffFailure).toEqual({ status: 'error' });
      expect(
        errors.some((l) => l.startsWith('Fix:') && l.includes('git diff --name-only origin/main...HEAD'))
      ).toBe(true);
    });
  });
});
