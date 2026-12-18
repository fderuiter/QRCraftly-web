import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execBinary } from '../utils/execHelper';
import {
  ZERO_SHA,
  decidePreCommit,
  decidePrePush,
  decidePrePushRust,
  decidePrePushShell,
  getRelatedTestTargets,
  hasCodeFiles,
  hasShellFiles,
  hasWasmTriggerFiles,
  parsePrePushRefs,
  runRelatedTests,
} from '../../scripts/hooks/gate.js';

// Inside a git hook, git exports GIT_DIR, GIT_INDEX_FILE and friends; clear them so temp-repo tests stay isolated.
const inheritedGitEnv = Object.keys(process.env).filter((key) => key.startsWith('GIT_'));
const savedGitEnv = new Map(inheritedGitEnv.map((key) => [key, process.env[key]]));

describe('scripts/hooks/gate.js pure helpers', () => {
  it('treats non-build Markdown as docs-only and build-consumed docs or source files as code', () => {
    expect(hasCodeFiles([])).toBe(false);
    expect(hasCodeFiles(['README.md', 'AGENTS.md', 'docs/adr/0044-own-git-hooks-and-staged-file-runner.md'])).toBe(false);
    expect(hasCodeFiles(['README.md', 'docs/public/SCALING.md'])).toBe(true);
    expect(hasCodeFiles(['docs/SECURITY.md'])).toBe(true);
    expect(hasCodeFiles(['src/App.tsx'])).toBe(true);
    expect(hasCodeFiles(['.githooks/pre-push'])).toBe(true);
  });

  it('detects WASM_PATHS triggers and shell script targets cleanly', () => {
    expect(hasWasmTriggerFiles(['src/App.tsx', 'README.md'])).toBe(false);
    expect(hasWasmTriggerFiles(['crates/core/src/lib.rs'])).toBe(true);
    expect(hasWasmTriggerFiles(['src/wasm/qr-decode.wasm'])).toBe(true);
    expect(hasWasmTriggerFiles(['scripts/build_wasm.js'])).toBe(true);
    expect(hasWasmTriggerFiles(['package.json'])).toBe(true);

    expect(hasShellFiles(['src/App.tsx', 'scripts/lint.js'])).toBe(false);
    expect(hasShellFiles(['.githooks/pre-push'])).toBe(true);
    expect(hasShellFiles(['scripts/ci/release_preview.sh'])).toBe(true);
    expect(hasShellFiles(['scripts/wizards/setup-local-dev.sh'])).toBe(true);
  });

  it('filters related test targets to non-doc files', () => {
    expect(getRelatedTestTargets(['README.md', 'src/App.tsx', 'docs/SECURITY.md'])).toEqual([
      'src/App.tsx',
      'docs/SECURITY.md',
    ]);
  });

  it('parses pre-push stdin ref lines and ignores blanks', () => {
    const shaA = 'a'.repeat(40);
    const shaB = 'b'.repeat(40);
    expect(
      parsePrePushRefs(`\nrefs/heads/feat/x ${shaA} refs/heads/feat/x ${shaB}\r\nrefs/heads/old ${ZERO_SHA} refs/heads/old ${shaB}\n`),
    ).toEqual([
      { localRef: 'refs/heads/feat/x', localSha: shaA, remoteRef: 'refs/heads/feat/x', remoteSha: shaB },
      { localRef: 'refs/heads/old', localSha: ZERO_SHA, remoteRef: 'refs/heads/old', remoteSha: shaB },
    ]);
  });

  it('skips vitest related when no existing code files are staged', () => {
    const exec = vi.fn(() => '');
    const log = vi.fn();
    const code = runRelatedTests({
      root: process.cwd(),
      git: () => 'README.md\0',
      exec,
      log,
    });
    expect(code).toBe(0);
    expect(exec).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('pre-commit: no existing code files staged for related tests.');
  });

  it('runs wasm:ensure then vitest related --run --passWithNoTests on staged code files', () => {
    const exec = vi.fn(() => '');
    const code = runRelatedTests({
      root: process.cwd(),
      git: () => 'README.md\0src/App.tsx\0scripts/hooks/gate.js\0',
      exec,
    });
    expect(code).toBe(0);
    expect(exec).toHaveBeenCalledTimes(2);
    expect(exec.mock.calls[0]?.[1]).toEqual([path.join(process.cwd(), 'scripts', 'build_wasm.js'), '--ensure']);
    const vitestArgs = exec.mock.calls[1]?.[1] ?? [];
    expect(vitestArgs.slice(-5)).toEqual(['related', '--run', '--passWithNoTests', 'src/App.tsx', 'scripts/hooks/gate.js']);
  });
});

describe('scripts/hooks/gate.js git integration', () => {
  let tmp: string;
  let repo: string;

  function git(...args: string[]): string {
    return execBinary('git', args, { cwd: repo, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }

  function write(file: string, content: string): void {
    const full = path.join(repo, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }

  beforeAll(() => {
    for (const key of inheritedGitEnv) delete process.env[key];
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-gate-'));
  });

  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const [key, value] of savedGitEnv) process.env[key] = value;
  });

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
    git('init', '--quiet', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
    write('README.md', '# Base\n');
    write('src/app.ts', 'export const x = 1;\n');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'base');
  });

  it('skips pre-commit typecheck/tests for docs-only staged changes and runs for code changes', () => {
    write('README.md', '# Updated\n');
    git('add', 'README.md');
    expect(decidePreCommit({ root: repo })).toBe('skip');

    write('src/app.ts', 'export const x = 2;\n');
    git('add', 'src/app.ts');
    expect(decidePreCommit({ root: repo })).toBe('run');
  });

  it('skips pre-push for docs-only existing-branch updates and runs for code updates', () => {
    const baseSha = git('rev-parse', 'HEAD');
    write('docs/notes.md', '# Notes\n');
    git('add', 'docs/notes.md');
    git('commit', '--quiet', '-m', 'docs only');
    const docsSha = git('rev-parse', 'HEAD');

    expect(
      decidePrePush({
        root: repo,
        stdinText: `refs/heads/main ${docsSha} refs/heads/main ${baseSha}\n`,
      }),
    ).toBe('skip');

    write('src/app.ts', 'export const x = 3;\n');
    git('add', 'src/app.ts');
    git('commit', '--quiet', '-m', 'code change');
    const codeSha = git('rev-parse', 'HEAD');

    expect(
      decidePrePush({
        root: repo,
        stdinText: `refs/heads/main ${codeSha} refs/heads/main ${docsSha}\n`,
      }),
    ).toBe('run');
  });

  it('gates new branches against main and skips remote branch deletions', () => {
    git('checkout', '--quiet', '-b', 'docs/update');
    write('README.md', '# Branch doc\n');
    git('add', 'README.md');
    git('commit', '--quiet', '-m', 'branch doc');
    const branchSha = git('rev-parse', 'HEAD');

    expect(
      decidePrePush({
        root: repo,
        stdinText: `refs/heads/docs/update ${branchSha} refs/heads/docs/update ${ZERO_SHA}\n`,
      }),
    ).toBe('skip');

    expect(
      decidePrePush({
        root: repo,
        stdinText: `(delete) ${ZERO_SHA} refs/heads/old ${branchSha}\n`,
      }),
    ).toBe('skip');

    write('docs/SECURITY.md', '# Security\n');
    git('add', 'docs/SECURITY.md');
    git('commit', '--quiet', '-m', 'security doc counts as code');
    const securitySha = git('rev-parse', 'HEAD');

    expect(
      decidePrePush({
        root: repo,
        stdinText: `refs/heads/docs/update ${securitySha} refs/heads/docs/update ${ZERO_SHA}\n`,
      }),
    ).toBe('run');
  });

  it('fails safe to run when a pushed diff range cannot be computed', () => {
    const missingSha = 'f'.repeat(40);
    const headSha = git('rev-parse', 'HEAD');
    expect(
      decidePrePush({
        root: repo,
        stdinText: `refs/heads/main ${headSha} refs/heads/main ${missingSha}\n`,
      }),
    ).toBe('run');
  });

  it('falls back to baseRef...HEAD when stdin is empty', () => {
    git('checkout', '--quiet', '-b', 'docs/manual');
    write('README.md', '# Manual\n');
    git('add', 'README.md');
    git('commit', '--quiet', '-m', 'manual doc');
    expect(decidePrePush({ root: repo, stdinText: '' })).toBe('skip');

    write('src/app.ts', 'export const x = 99;\n');
    git('add', 'src/app.ts');
    git('commit', '--quiet', '-m', 'manual code');
    expect(decidePrePush({ root: repo, stdinText: '' })).toBe('run');
  });

  it('gates pre-push Rust/WASM checks on WASM_PATHS and fails safe when diff cannot be computed', () => {
    const baseSha = git('rev-parse', 'HEAD');
    write('src/app.ts', 'export const x = 10;\n');
    git('add', 'src/app.ts');
    git('commit', '--quiet', '-m', 'js only');
    const jsSha = git('rev-parse', 'HEAD');

    expect(
      decidePrePushRust({
        root: repo,
        stdinText: `refs/heads/main ${jsSha} refs/heads/main ${baseSha}\n`,
      }),
    ).toBe('skip');

    write('crates/core/src/lib.rs', 'pub fn x() -> u8 { 1 }\n');
    git('add', 'crates/core/src/lib.rs');
    git('commit', '--quiet', '-m', 'rust change');
    const rustSha = git('rev-parse', 'HEAD');

    expect(
      decidePrePushRust({
        root: repo,
        stdinText: `refs/heads/main ${rustSha} refs/heads/main ${jsSha}\n`,
      }),
    ).toBe('run');

    expect(
      decidePrePushRust({
        root: repo,
        stdinText: `(delete) ${ZERO_SHA} refs/heads/old ${rustSha}\n`,
      }),
    ).toBe('skip');

    const missingSha = 'e'.repeat(40);
    expect(
      decidePrePushRust({
        root: repo,
        stdinText: `refs/heads/main ${rustSha} refs/heads/main ${missingSha}\n`,
      }),
    ).toBe('run');
  });

  it('gates pre-push ShellCheck checks on shell scripts and git hooks', () => {
    const baseSha = git('rev-parse', 'HEAD');
    write('src/app.ts', 'export const x = 11;\n');
    git('add', 'src/app.ts');
    git('commit', '--quiet', '-m', 'js only');
    const jsSha = git('rev-parse', 'HEAD');

    expect(
      decidePrePushShell({
        root: repo,
        stdinText: `refs/heads/main ${jsSha} refs/heads/main ${baseSha}\n`,
      }),
    ).toBe('skip');

    write('.githooks/pre-push', '#!/bin/sh\nset -eu\n');
    git('add', '.githooks/pre-push');
    git('commit', '--quiet', '-m', 'hook change');
    const hookSha = git('rev-parse', 'HEAD');

    expect(
      decidePrePushShell({
        root: repo,
        stdinText: `refs/heads/main ${hookSha} refs/heads/main ${jsSha}\n`,
      }),
    ).toBe('run');
  });

  it('does not skip pre-commit, pre-push, or pre-push ShellCheck gates when a hook or code file is renamed to Markdown', () => {
    write('.githooks/pre-push', '#!/bin/sh\nset -eu\necho "hook body"\n');
    git('add', '.githooks/pre-push');
    git('commit', '--quiet', '-m', 'add hook');
    const baseSha = git('rev-parse', 'HEAD');

    git('checkout', '--quiet', '-b', 'chore/rename-hook');
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    git('mv', '.githooks/pre-push', 'docs/old-hook.md');

    expect(decidePreCommit({ root: repo })).toBe('run');

    git('commit', '--quiet', '-m', 'rename hook to markdown');
    const renamedSha = git('rev-parse', 'HEAD');

    expect(
      decidePrePush({
        root: repo,
        stdinText: `refs/heads/chore/rename-hook ${renamedSha} refs/heads/chore/rename-hook ${baseSha}\n`,
      }),
    ).toBe('run');
    expect(decidePrePush({ root: repo, stdinText: '' })).toBe('run');
    expect(
      decidePrePushShell({
        root: repo,
        stdinText: `refs/heads/chore/rename-hook ${renamedSha} refs/heads/chore/rename-hook ${baseSha}\n`,
      }),
    ).toBe('run');
    expect(decidePrePushShell({ root: repo, stdinText: '' })).toBe('run');
  });

  it('keeps docs-only fast paths for genuine Markdown-only renames', () => {
    write('docs/old-guide.md', '# Guide\nSome content\n');
    git('add', 'docs/old-guide.md');
    git('commit', '--quiet', '-m', 'add guide');
    const baseSha = git('rev-parse', 'HEAD');

    git('mv', 'docs/old-guide.md', 'docs/new-guide.md');
    expect(decidePreCommit({ root: repo })).toBe('skip');

    git('commit', '--quiet', '-m', 'rename guide');
    const renamedSha = git('rev-parse', 'HEAD');
    expect(
      decidePrePush({
        root: repo,
        stdinText: `refs/heads/main ${renamedSha} refs/heads/main ${baseSha}\n`,
      }),
    ).toBe('skip');
  });
});
