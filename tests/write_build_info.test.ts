import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execBinary } from './utils/execHelper';
import { resolveCommit } from '../scripts/write_build_info.js';

/** Strips inherited GIT_* variables so git hooks never redirect temp repo commands. */
function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GIT_')) env[key] = value;
  }
  return env;
}

describe('write_build_info resolveCommit precedence', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it('prefers WORKERS_CI_COMMIT_SHA over git HEAD and GITHUB_SHA', () => {
    const workersSha = '1111111111111111111111111111111111111111';
    const githubSha = '2222222222222222222222222222222222222222';
    const gitSha = '3333333333333333333333333333333333333333';

    const commit = resolveCommit(
      { WORKERS_CI_COMMIT_SHA: `  ${workersSha}\n`, GITHUB_SHA: githubSha },
      { exec: () => `${gitSha}\n` }
    );

    expect(commit).toBe(workersSha);
  });

  it('prefers checked-out git HEAD over GITHUB_SHA when WORKERS_CI_COMMIT_SHA is unset', () => {
    const repoDir = makeTempDir('write-build-info-git-');
    const gitEnv = cleanGitEnv();

    execBinary('git', ['init', '-b', 'main'], { cwd: repoDir, env: gitEnv });
    execBinary('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, env: gitEnv });
    execBinary('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, env: gitEnv });
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'v1\n', 'utf8');
    execBinary('git', ['add', 'README.md'], { cwd: repoDir, env: gitEnv });
    execBinary('git', ['commit', '-m', 'initial'], { cwd: repoDir, env: gitEnv });
    const tagCommit = execBinary('git', ['rev-parse', 'HEAD'], { cwd: repoDir, env: gitEnv }).trim();
    execBinary('git', ['tag', '-a', 'v1.0.0', '-m', 'Release v1.0.0'], { cwd: repoDir, env: gitEnv });

    fs.writeFileSync(path.join(repoDir, 'README.md'), 'v2\n', 'utf8');
    execBinary('git', ['add', 'README.md'], { cwd: repoDir, env: gitEnv });
    execBinary('git', ['commit', '-m', 'later main commit'], { cwd: repoDir, env: gitEnv });
    const mainCommit = execBinary('git', ['rev-parse', 'HEAD'], { cwd: repoDir, env: gitEnv }).trim();
    expect(mainCommit).not.toBe(tagCommit);

    // Simulate workflow_dispatch checking out v1.0.0 while GITHUB_SHA still points to main.
    execBinary('git', ['checkout', '--detach', 'v1.0.0'], { cwd: repoDir, env: gitEnv });

    const commit = resolveCommit(
      { WORKERS_CI_COMMIT_SHA: '   ', GITHUB_SHA: mainCommit },
      {
        cwd: repoDir,
        exec: (file, args, options) => execBinary(file, args, { ...options, env: gitEnv }),
      }
    );

    expect(commit).toBe(tagCommit);
  });

  it('falls back to GITHUB_SHA when WORKERS_CI_COMMIT_SHA is unset and git fails', () => {
    const nonGitDir = makeTempDir('write-build-info-nogit-');
    const githubSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    const commit = resolveCommit(
      { GITHUB_SHA: ` ${githubSha} ` },
      {
        cwd: nonGitDir,
        exec: () => {
          throw new Error('git not available');
        },
      }
    );

    expect(commit).toBe(githubSha);
  });

  it('returns unknown when WORKERS_CI_COMMIT_SHA is unset, git fails, and GITHUB_SHA is missing or blank', () => {
    const commit = resolveCommit(
      { GITHUB_SHA: '   ' },
      {
        exec: () => {
          throw new Error('git not available');
        },
      }
    );

    expect(commit).toBe('unknown');
  });
});
