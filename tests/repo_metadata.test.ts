import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  MAX_DESCRIPTION_LENGTH,
  MIN_TOPICS,
  MAX_TOPICS,
  validateRepoMetadata,
  loadRepoMetadata,
  buildGitHubPayloads,
} from '../scripts/ci/repo_metadata.js';

const repoRoot = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(repoRoot, relative), 'utf8');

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

describe('sync-repo-metadata.yml workflow invariants', () => {
  const workflow = read('.github/workflows/sync-repo-metadata.yml');

  it('triggers on pushes to main touching .github/repo-metadata.json and workflow_dispatch', () => {
    expect(workflow).toMatch(/push:\n\s+branches: \[main\]\n\s+paths:\n\s+- '\.github\/repo-metadata\.json'/);
    expect(workflow).toContain('workflow_dispatch:');
  });

  it('guards jobs.sync to refs/heads/main', () => {
    const syncJob = workflow.match(/^jobs:\r?\n {2}sync:\r?\n((?:(?: {4}[^\r\n]*|)\r?\n)*)/m)?.[1] ?? '';
    expect(syncJob).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'$/m);
  });

  it('declares least-privilege permissions, concurrency, timeout, SHA-pinned checkout, and explicit token check', () => {
    expect(workflow).toMatch(/^permissions:\n {2}contents: read/m);
    expect(workflow).toMatch(/^concurrency:\n {2}group: sync-repo-metadata-/m);
    expect(workflow).toContain('timeout-minutes: 10');
    expect(workflow).toMatch(/uses: actions\/checkout@[0-9a-f]{40}/);
    expect(workflow).toContain('persist-credentials: false');
    expect(workflow).toContain('secrets.REPO_METADATA_TOKEN');
    expect(workflow).toContain('REPO_METADATA_TOKEN secret is not set');
    expect(workflow).toContain('gh api --method PATCH "repos/${REPO}"');
    expect(workflow).toContain('gh api --method PUT "repos/${REPO}/topics"');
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
  };

  it('includes bugs URL, expanded description, and developer keywords', () => {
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
  });
});
