import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  DEFAULT_REPO,
  METADATA_WORKFLOW_FILE,
  MAX_DESCRIPTION_LENGTH,
  MIN_TOPICS,
  MAX_TOPICS,
  validateRepoMetadata,
  loadRepoMetadata,
  buildGitHubPayloads,
  resolveRepoSlug,
  fetchLiveRepoMetadata,
  diffRepoMetadata,
  formatMetadataDrift,
  checkLiveRepoMetadata,
  dispatchMetadataDriftCheck,
  applyRepoMetadata,
} from '../scripts/ci/repo_metadata.js';
import { METADATA_MARKER, METADATA_TITLE, syncMetadataIssue } from '../scripts/ci/metadata_issue.js';

const repoRoot = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(repoRoot, relative), 'utf8');

function buildGraphQlResponse(live: {
  description: string | null;
  homepageUrl: string | null;
  topics: string[];
  usesCustomOpenGraphImage: boolean;
}) {
  return JSON.stringify({
    data: {
      repository: {
        description: live.description,
        homepageUrl: live.homepageUrl,
        usesCustomOpenGraphImage: live.usesCustomOpenGraphImage,
        repositoryTopics: {
          nodes: live.topics.map((name) => ({ topic: { name } })),
        },
      },
    },
  });
}

describe('repository metadata (.github/repo-metadata.json)', () => {
  const metadataPath = path.join(repoRoot, '.github', 'repo-metadata.json');

  it('passes schema and GitHub API limit validation', () => {
    const metadata = loadRepoMetadata(metadataPath);
    expect(validateRepoMetadata(metadata)).toEqual([]);
    expect(metadata.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
    expect(metadata.homepage).toBe('https://qrcraftly.com');
    expect(metadata.topics.length).toBeGreaterThanOrEqual(MIN_TOPICS);
    expect(metadata.topics.length).toBeLessThanOrEqual(MAX_TOPICS);
    expect(metadata.topics).toEqual(
      expect.arrayContaining([
        'qr-code',
        'qr-scanner',
        'rust',
        'webassembly',
        'react',
        'typescript',
        'offline-first',
        'privacy',
        'optical-file-transfer',
        'pwa',
      ])
    );
  });

  it('builds PATCH /repos and PUT /repos/.../topics payloads', () => {
    const metadata = loadRepoMetadata(metadataPath);
    const payloads = buildGitHubPayloads(metadata);
    expect(payloads.repoPatch).toEqual({
      description: metadata.description,
      homepage: metadata.homepage,
    });
    expect(payloads.topicsPut).toEqual({
      names: metadata.topics,
    });
  });

  it('rejects descriptions over 350 chars, bad homepages, and invalid topic lists', () => {
    const validTopics = Array.from({ length: MIN_TOPICS }, (_, i) => `topic-${i + 1}`);

    expect(
      validateRepoMetadata({
        description: 'a'.repeat(MAX_DESCRIPTION_LENGTH + 1),
        homepage: 'https://qrcraftly.com',
        topics: validTopics,
      })
    ).toEqual([expect.stringContaining('exceeds')]);

    expect(
      validateRepoMetadata({
        description: 'Valid description',
        homepage: 'http://qrcraftly.com',
        topics: validTopics,
      })
    ).toEqual([expect.stringContaining('https://')]);

    expect(
      validateRepoMetadata({
        description: 'Valid description',
        homepage: 'https://qrcraftly.com',
        topics: validTopics.slice(0, MIN_TOPICS - 1),
      })
    ).toEqual([expect.stringContaining(`between ${MIN_TOPICS} and ${MAX_TOPICS}`)]);

    expect(
      validateRepoMetadata({
        description: 'Valid description',
        homepage: 'https://qrcraftly.com',
        topics: Array.from({ length: MAX_TOPICS + 1 }, (_, i) => `topic-${i + 1}`),
      })
    ).toEqual([expect.stringContaining(`between ${MIN_TOPICS} and ${MAX_TOPICS}`)]);

    expect(
      validateRepoMetadata({
        description: 'Valid description',
        homepage: 'https://qrcraftly.com',
        topics: [...validTopics.slice(0, MIN_TOPICS - 1), 'Bad_Topic'],
      })
    ).toEqual([expect.stringContaining('lowercase alphanumeric')]);

    expect(
      validateRepoMetadata({
        description: 'Valid description',
        homepage: 'https://qrcraftly.com',
        topics: [...validTopics.slice(0, MIN_TOPICS - 1), 'topic-1'],
      })
    ).toEqual([expect.stringContaining('duplicate topic')]);
  });
});

describe('live metadata parity checking and local apply', () => {
  const metadataPath = path.join(repoRoot, '.github', 'repo-metadata.json');
  const expected = loadRepoMetadata(metadataPath);

  it('resolves repository slug from CLI flag, GITHUB_REPOSITORY, gh repo view, or default', () => {
    expect(resolveRepoSlug({ repoArg: 'octocat/demo', env: { GITHUB_REPOSITORY: 'ignored/repo' } })).toBe(
      'octocat/demo'
    );
    expect(resolveRepoSlug({ env: { GITHUB_REPOSITORY: 'fderuiter/QRCraftly-web' } })).toBe(
      'fderuiter/QRCraftly-web'
    );
    expect(resolveRepoSlug({ env: {}, gh: () => 'custom/repo\n' })).toBe('custom/repo');
    expect(
      resolveRepoSlug({
        env: {},
        gh: () => {
          throw new Error('no gh');
        },
      })
    ).toBe(DEFAULT_REPO);
    expect(() => resolveRepoSlug({ repoArg: 'not a valid repo' })).toThrow('Invalid repository slug');
  });

  it('reports exact field diffs when description, homepage, topics, or Social preview drift', () => {
    const diff = diffRepoMetadata(expected, {
      description: 'Short 26-char description.',
      homepage: 'https://example.com',
      topics: ['qr-code', 'extra-topic'],
      usesCustomOpenGraphImage: false,
    });

    expect(diff.inSync).toBe(false);
    expect(diff.description).toEqual({
      expected: expected.description,
      actual: 'Short 26-char description.',
    });
    expect(diff.homepage).toEqual({
      expected: expected.homepage,
      actual: 'https://example.com',
    });
    expect(diff.topics.missing).toHaveLength(expected.topics.length - 1);
    expect(diff.topics.missing).not.toContain('qr-code');
    expect(diff.topics.extra).toEqual(['extra-topic']);
    expect(diff.socialPreviewMissing).toBe(true);

    const formatted = formatMetadataDrift(diff, DEFAULT_REPO);
    expect(formatted).toContain('Description mismatch');
    expect(formatted).toContain('Homepage mismatch');
    expect(formatted).toContain(`Missing topics (${expected.topics.length - 1})`);
    expect(formatted).toContain('Extra topics (1)');
    expect(formatted).toContain('`extra-topic`');
    expect(formatted).toContain('usesCustomOpenGraphImage: false');
    expect(formatted).toContain(`https://github.com/${DEFAULT_REPO}/settings`);
  });

  it('reports inSync when live metadata and custom Social preview match regardless of topic order', () => {
    const diff = diffRepoMetadata(expected, {
      description: expected.description,
      homepage: expected.homepage,
      topics: [...expected.topics].reverse(),
      usesCustomOpenGraphImage: true,
    });

    expect(diff.inSync).toBe(true);
    expect(diff.description).toBeNull();
    expect(diff.homepage).toBeNull();
    expect(diff.topics).toEqual({ missing: [], extra: [] });
    expect(diff.socialPreviewMissing).toBe(false);
  });

  it('queries live metadata via gh api graphql and writes a drift report on mismatch', () => {
    const calls: string[][] = [];
    const gh = (args: string[]) => {
      calls.push(args);
      return buildGraphQlResponse({
        description: 'Short description',
        homepageUrl: null,
        topics: [],
        usesCustomOpenGraphImage: false,
      });
    };

    const live = fetchLiveRepoMetadata({ repo: DEFAULT_REPO, gh });
    expect(live).toEqual({
      description: 'Short description',
      homepage: '',
      topics: [],
      usesCustomOpenGraphImage: false,
    });
    expect(calls[0]).toEqual(
      expect.arrayContaining(['api', 'graphql', '-F', 'owner=fderuiter', '-F', 'name=QRCraftly-web'])
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-metadata-report-'));
    const reportPath = path.join(tmpDir, 'drift.md');
    const errors: string[] = [];
    try {
      const result = checkLiveRepoMetadata({
        metadata: expected,
        repo: DEFAULT_REPO,
        gh,
        reportPath,
        log: () => {},
        errorLog: (msg) => errors.push(msg),
      });

      expect(result.diff.inSync).toBe(false);
      expect(result.report).toContain(`Missing topics (${expected.topics.length})`);
      expect(fs.readFileSync(reportPath, 'utf8')).toContain('usesCustomOpenGraphImage: false');
      expect(errors[0]).toContain('Live metadata drift detected');

      // When parity returns, any stale report file is removed.
      const synced = checkLiveRepoMetadata({
        metadata: expected,
        repo: DEFAULT_REPO,
        gh: () =>
          buildGraphQlResponse({
            description: expected.description,
            homepageUrl: expected.homepage,
            topics: expected.topics,
            usesCustomOpenGraphImage: true,
          }),
        reportPath,
        log: () => {},
        errorLog: () => {},
      });
      expect(synced.diff.inSync).toBe(true);
      expect(synced.report).toBeNull();
      expect(fs.existsSync(reportPath)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('applies PATCH /repos and PUT /repos/.../topics payloads and prints Social preview instructions when missing', () => {
    const calls: Array<{ args: string[]; input?: string }> = [];
    const logs: string[] = [];
    const gh = (args: string[], options?: { input?: string }) => {
      calls.push({ args, input: options?.input });
      if (args[0] === 'api' && args[1] === 'graphql') {
        return buildGraphQlResponse({
          description: expected.description,
          homepageUrl: expected.homepage,
          topics: expected.topics,
          usesCustomOpenGraphImage: false,
        });
      }
      return '';
    };

    const result = applyRepoMetadata({
      metadata: expected,
      repo: DEFAULT_REPO,
      gh,
      log: (msg) => logs.push(msg),
    });

    expect(calls).toHaveLength(3);
    expect(calls[0].args).toEqual(
      expect.arrayContaining(['api', '--method', 'PATCH', `repos/${DEFAULT_REPO}`, '--input', '-'])
    );
    expect(JSON.parse(calls[0].input ?? '{}')).toEqual({
      description: expected.description,
      homepage: expected.homepage,
    });
    expect(calls[1].args).toEqual(
      expect.arrayContaining(['api', '--method', 'PUT', `repos/${DEFAULT_REPO}/topics`, '--input', '-'])
    );
    expect(JSON.parse(calls[1].input ?? '{}')).toEqual({
      names: expected.topics,
    });
    expect(result.settingsUrl).toBe(`https://github.com/${DEFAULT_REPO}/settings`);
    expect(result.diff.socialPreviewMissing).toBe(true);
    expect(result.dispatched).toBe(false);
    expect(logs.join('\n')).toContain(`https://github.com/${DEFAULT_REPO}/settings`);
    expect(logs.join('\n')).toContain('docs/assets/social-preview.png');
    expect(logs.join('\n')).toContain(`gh workflow run ${METADATA_WORKFLOW_FILE} --repo ${DEFAULT_REPO} --ref main`);
  });

  it('confirms custom Social preview when usesCustomOpenGraphImage is true after apply', () => {
    const logs: string[] = [];
    const gh = (args: string[]) => {
      if (args[0] === 'api' && args[1] === 'graphql') {
        return buildGraphQlResponse({
          description: expected.description,
          homepageUrl: expected.homepage,
          topics: expected.topics,
          usesCustomOpenGraphImage: true,
        });
      }
      return '';
    };

    const result = applyRepoMetadata({
      metadata: expected,
      repo: DEFAULT_REPO,
      gh,
      log: (msg) => logs.push(msg),
    });

    expect(result.diff.inSync).toBe(true);
    expect(result.dispatched).toBe(false);
    expect(logs.join('\n')).toContain('usesCustomOpenGraphImage=true');
    expect(logs.join('\n')).not.toContain('Upload docs/assets/social-preview.png manually');
  });

  it('dispatches sync-repo-metadata.yml via gh workflow run when dispatchCheck is enabled', () => {
    const calls: Array<{ args: string[]; input?: string }> = [];
    const logs: string[] = [];
    const gh = (args: string[], options?: { input?: string }) => {
      calls.push({ args, input: options?.input });
      if (args[0] === 'api' && args[1] === 'graphql') {
        return buildGraphQlResponse({
          description: expected.description,
          homepageUrl: expected.homepage,
          topics: expected.topics,
          usesCustomOpenGraphImage: true,
        });
      }
      return '';
    };

    const result = applyRepoMetadata({
      metadata: expected,
      repo: DEFAULT_REPO,
      gh,
      log: (msg) => logs.push(msg),
      dispatchCheck: true,
    });

    expect(result.dispatched).toBe(true);
    expect(calls).toHaveLength(4);
    expect(calls[3].args).toEqual(['workflow', 'run', METADATA_WORKFLOW_FILE, '--repo', DEFAULT_REPO, '--ref', 'main']);
    expect(logs.join('\n')).toContain(`Dispatched ${METADATA_WORKFLOW_FILE} on ${DEFAULT_REPO} (ref: main)`);
  });

  it('validates repository slug and dispatches workflow with custom ref in dispatchMetadataDriftCheck', () => {
    const calls: string[][] = [];
    const dispatched = dispatchMetadataDriftCheck({
      repo: 'octocat/demo',
      ref: 'main',
      gh: (args) => {
        calls.push(args);
        return '';
      },
      log: () => {},
    });

    expect(dispatched).toEqual({ dispatched: true, workflow: METADATA_WORKFLOW_FILE, ref: 'main' });
    expect(calls).toEqual([['workflow', 'run', METADATA_WORKFLOW_FILE, '--repo', 'octocat/demo', '--ref', 'main']]);
    expect(() => dispatchMetadataDriftCheck({ repo: 'invalid repo', gh: () => '', log: () => {} })).toThrow(
      'Invalid repository slug'
    );
  });
});

describe('scripts/ci/metadata_issue.js alert lifecycle', () => {
  const RUN_URL = 'https://github.com/fderuiter/QRCraftly-web/actions/runs/42';
  const quiet = () => {};

  function fakeGh(openIssues: { number: number; body: string }[]) {
    const calls: string[][] = [];
    const gh = (args: string[]): string => {
      calls.push(args);
      return args[1] === 'list' ? JSON.stringify(openIssues) : '';
    };
    return { gh, calls };
  }

  it('opens one assigned tracking issue with drift diff and copy-paste remediation steps on failure', () => {
    const { gh, calls } = fakeGh([{ number: 7, body: '<!-- dependency-audit -->' }]);
    const outcome = syncMetadataIssue({
      outcome: 'failure',
      runUrl: RUN_URL,
      repo: DEFAULT_REPO,
      gh,
      readReport: () => '- **Missing topics (17)**: `qr-code`',
      log: quiet,
    });

    expect(outcome).toBe('opened');
    const create = calls.find((args) => args[1] === 'create');
    expect(create).toBeDefined();
    expect(create).toContain(METADATA_TITLE);
    expect(create).toContain('fderuiter');
    const joined = create?.join(' ') ?? '';
    expect(joined).toContain(METADATA_MARKER);
    expect(joined).toContain('pnpm run repo:sync-metadata');
    expect(joined).toContain('docs/assets/social-preview.png');
    expect(joined).toContain('gh workflow run sync-repo-metadata.yml --ref main');
    expect(joined).toContain('pnpm run repo:sync-metadata -- --dispatch-check');
    expect(joined).toContain('- **Missing topics (17)**: `qr-code`');
    expect(joined).toContain(RUN_URL);
  });

  it('comments on the existing open alert issue while drift persists', () => {
    const { gh, calls } = fakeGh([{ number: 12, body: `${METADATA_MARKER}\nprevious drift` }]);
    const outcome = syncMetadataIssue({
      outcome: 'failure',
      runUrl: RUN_URL,
      repo: DEFAULT_REPO,
      gh,
      readReport: () => '- **Social preview image**: missing',
      log: quiet,
    });

    expect(outcome).toBe('commented');
    expect(calls.at(-1)?.slice(0, 3)).toEqual(['issue', 'comment', '12']);
    expect(calls.at(-1)?.join(' ')).toContain('pnpm run repo:sync-metadata');
    expect(calls.at(-1)?.join(' ')).toContain('- **Social preview image**: missing');
  });

  it('closes the open alert issue when parity returns, and does nothing otherwise', () => {
    const open = fakeGh([{ number: 12, body: METADATA_MARKER }]);
    expect(syncMetadataIssue({ outcome: 'success', runUrl: RUN_URL, gh: open.gh, log: quiet })).toBe('closed');
    expect(open.calls.at(-1)?.slice(0, 3)).toEqual(['issue', 'close', '12']);

    const none = fakeGh([]);
    expect(syncMetadataIssue({ outcome: 'success', runUrl: RUN_URL, gh: none.gh, log: quiet })).toBe('none');
    expect(syncMetadataIssue({ outcome: 'cancelled', runUrl: RUN_URL, gh: none.gh, log: quiet })).toBe('none');
    expect(none.calls).toHaveLength(1);
  });
});

describe('sync-repo-metadata.yml workflow invariants', () => {
  const workflow = read('.github/workflows/sync-repo-metadata.yml');

  it('triggers on pushes to main touching metadata, workflow, CI scripts, or social preview, plus weekly schedule and workflow_dispatch', () => {
    const pushPathsBlock =
      workflow.match(/push:\r?\n\s+branches: \[main\]\r?\n\s+paths:\r?\n((?:\s+- '[^']+'\r?\n)+)/)?.[1] ?? '';
    const pushPaths = [...pushPathsBlock.matchAll(/^\s+- '([^']+)'$/gm)].map((match) => match[1]);
    expect(pushPaths).toEqual([
      '.github/repo-metadata.json',
      '.github/workflows/sync-repo-metadata.yml',
      'scripts/ci/repo_metadata.js',
      'scripts/ci/metadata_issue.js',
      'docs/assets/social-preview.png',
    ]);
    expect(workflow).toMatch(/schedule:\r?\n\s+- cron: '[^']+'/);
    expect(workflow).toContain('workflow_dispatch:');
  });

  it('runs only the secretless check-drift job guarded to refs/heads/main without REPO_METADATA_TOKEN', () => {
    expect(workflow).not.toMatch(/^ {2}sync:/m);
    expect(workflow).not.toContain('REPO_METADATA_TOKEN');
    expect(workflow).not.toContain('secrets.');
    expect(workflow).not.toMatch(/^\s+needs:\s+sync$/m);

    const checkDriftJob = workflow.match(/^ {2}check-drift:\r?\n((?:(?: {4}[^\r\n]*|)\r?\n)*)/m)?.[1] ?? '';
    expect(checkDriftJob).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'$/m);
    expect(checkDriftJob).toMatch(/contents: read/);
    expect(checkDriftJob).toMatch(/issues: write/);
    expect(checkDriftJob).toContain('timeout-minutes: 10');
    expect(checkDriftJob).toContain('node scripts/ci/repo_metadata.js --check-live');
    expect(checkDriftJob).toContain('node scripts/ci/metadata_issue.js');
    expect(checkDriftJob).toContain('GH_TOKEN: ${{ github.token }}');
  });

  it('declares least-privilege permissions, concurrency, timeout, and SHA-pinned checkout with persist-credentials: false', () => {
    expect(workflow).toMatch(/^permissions:\r?\n {2}contents: read/m);
    expect(workflow).toMatch(/^concurrency:\r?\n {2}group: sync-repo-metadata-/m);
    expect(workflow).toContain('timeout-minutes: 10');
    expect(workflow).toMatch(/uses: actions\/checkout@[0-9a-f]{40}/);
    expect(workflow).toContain('persist-credentials: false');
  });

  it('wizard Stage 3 offers immediate sync-repo-metadata.yml dispatch without requiring REPO_METADATA_TOKEN', () => {
    const wizard = read('scripts/wizards/setup-github-ci.sh');
    expect(wizard).not.toContain('REPO_METADATA_TOKEN');
    expect(wizard).toContain('pnpm run repo:sync-metadata');
    expect(wizard).toContain('gh workflow run sync-repo-metadata.yml --ref main');
  });
});

describe('readme-assets.yml social preview reminder', () => {
  const workflow = read('.github/workflows/readme-assets.yml');

  it('posts a step summary reminder when docs/assets/social-preview.png changes', () => {
    expect(workflow).toContain('docs/assets/social-preview.png');
    expect(workflow).toContain('Manual follow-up required: Social preview image');
    expect(workflow).toContain('GITHUB_STEP_SUMMARY');
  });
});

describe('package.json developer metadata', () => {
  const pkg = JSON.parse(read('package.json')) as {
    description: string;
    bugs?: { url?: string };
    keywords?: string[];
    scripts?: Record<string, string>;
  };

  it('includes bugs URL, expanded description, developer keywords, and repo:sync-metadata script', () => {
    expect(pkg.bugs?.url).toBe('https://github.com/fderuiter/QRCraftly-web/issues');
    expect(pkg.description).toMatch(/Rust/i);
    expect(pkg.description).toMatch(/WebAssembly/i);
    expect(pkg.description).toMatch(/scan/i);
    expect(pkg.description).toMatch(/optical file transfer/i);
    expect(pkg.keywords).toEqual(
      expect.arrayContaining([
        'qr-scanner',
        'webassembly',
        'rust',
        'optical-file-transfer',
        'offline-first',
        'typescript',
        'pwa',
      ])
    );
    expect(pkg.scripts?.['repo:sync-metadata']).toBe('node scripts/ci/repo_metadata.js --apply');
  });
});
