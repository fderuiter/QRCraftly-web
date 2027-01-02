import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { spawnBinary } from '../../scripts/utils/execHelper.js';
import { discoverShellcheckFiles, isShellcheckTarget, parseShellcheckArgs, runShellcheck } from '../../scripts/hooks/shellcheck.js';

type SpawnResult = ReturnType<typeof spawnBinary>;

function spawnResult(partial: Partial<SpawnResult>): SpawnResult {
  return {
    pid: 1,
    output: [null, '', ''],
    stdout: '',
    stderr: '',
    status: 0,
    signal: null,
    ...partial,
  };
}

describe('scripts/hooks/shellcheck.js', () => {
  it('returns 0 without spawning when given no files', () => {
    const spawn = vi.fn(() => spawnResult({ status: 0 }));
    expect(runShellcheck([], { spawn })).toBe(0);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('passes file arguments directly to shellcheck with shell: false', () => {
    const spawn = vi.fn(() => spawnResult({ status: 0 }));
    const files = ['.githooks/pre-commit', '.githooks/pre-push'];
    expect(runShellcheck(files, { cwd: '/repo', spawn })).toBe(0);
    expect(spawn).toHaveBeenCalledWith('shellcheck', files, { cwd: '/repo', shell: false, stdio: 'inherit' });
  });

  it('propagates non-zero shellcheck exit codes', () => {
    const spawn = vi.fn(() => spawnResult({ status: 1 }));
    expect(runShellcheck(['scripts/ci/check.sh'], { spawn })).toBe(1);
  });

  it('fails closed with install instructions when shellcheck is not installed locally (ENOENT)', () => {
    const enoent = Object.assign(new Error('spawnSync shellcheck ENOENT'), { code: 'ENOENT' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: enoent }));
    const error = vi.fn();

    const code = runShellcheck(['.githooks/pre-commit', '.githooks/pre-push'], { spawn, error });

    expect(code).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain("'shellcheck' is not installed");
    expect(error.mock.calls[0]?.[0]).toContain('2 files');
    expect(error.mock.calls[0]?.[0]).toContain('brew install shellcheck');
  });

  it('fails closed on non-ENOENT spawn errors', () => {
    const eacces = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: eacces }));
    const error = vi.fn();

    const code = runShellcheck(['.githooks/pre-commit'], { spawn, error });

    expect(code).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain('permission denied');
  });

  it('warns and returns 0 on ENOENT in local advisory mode when CI and STRICT_HOOKS are unset or false', () => {
    const enoent = Object.assign(new Error('spawnSync shellcheck ENOENT'), { code: 'ENOENT' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: enoent }));
    const warn = vi.fn();
    const error = vi.fn();

    const code = runShellcheck(['.githooks/pre-commit'], {
      spawn,
      warn,
      error,
      warnMissing: true,
      env: { CI: 'false', STRICT_HOOKS: '0' },
    });

    expect(code).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(warn.mock.calls[0]?.[0]).toContain("'shellcheck' is not installed");
    expect(warn.mock.calls[0]?.[0]).toContain('STRICT_HOOKS=1');
    expect(warn.mock.calls[0]?.[0]).toContain('brew install shellcheck');
  });

  it('fails closed on ENOENT in advisory mode when CI=true or STRICT_HOOKS=1, and in explicit --all mode', () => {
    const enoent = Object.assign(new Error('spawnSync shellcheck ENOENT'), { code: 'ENOENT' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: enoent }));
    const warn = vi.fn();
    const error = vi.fn();

    expect(runShellcheck(['.githooks/pre-commit'], { spawn, warn, error, warnMissing: true, env: { CI: 'true' } })).toBe(1);
    expect(runShellcheck(['.githooks/pre-commit'], { spawn, warn, error, warnMissing: true, env: { STRICT_HOOKS: '1' } })).toBe(1);
    expect(runShellcheck(['.githooks/pre-commit'], { spawn, warn, error, env: {} })).toBe(1);
    expect(warn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(3);
  });

  it('still fails non-zero on non-ENOENT spawn errors and scanner findings even in advisory mode', () => {
    const eacces = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const spawnErr = vi.fn(() => spawnResult({ status: null, error: eacces }));
    const warn = vi.fn();
    const error = vi.fn();

    expect(runShellcheck(['.githooks/pre-commit'], { spawn: spawnErr, warn, error, warnMissing: true, env: {} })).toBe(1);
    expect(warn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);

    const spawnFinding = vi.fn(() => spawnResult({ status: 1 }));
    expect(runShellcheck(['.githooks/pre-commit'], { spawn: spawnFinding, warn, error, warnMissing: true, env: {} })).toBe(1);
  });

  it('parses CLI --all, --warn-missing, and file arguments', () => {
    expect(parseShellcheckArgs(['--all', '--warn-missing'])).toEqual({
      all: true,
      warnMissing: true,
      files: [],
    });
    expect(parseShellcheckArgs(['--warn-missing', '.githooks/pre-commit'])).toEqual({
      all: false,
      warnMissing: true,
      files: ['.githooks/pre-commit'],
    });
    expect(parseShellcheckArgs(['--all'])).toEqual({
      all: true,
      warnMissing: false,
      files: [],
    });
  });

  it('matches and discovers shell scripts and git hooks for --all mode', () => {
    expect(isShellcheckTarget('scripts/ci/check.sh')).toBe(true);
    expect(isShellcheckTarget('scripts/wizards/setup-local-dev.sh')).toBe(true);
    expect(isShellcheckTarget('.githooks/pre-commit')).toBe(true);
    expect(isShellcheckTarget('scripts/lint.js')).toBe(false);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shellcheck-discover-'));
    try {
      for (const rel of [
        '.githooks/pre-commit',
        '.githooks/pre-push',
        'scripts/ci/release.sh',
        'scripts/ci/plan.js',
        'scripts/wizards/setup.sh',
      ]) {
        const full = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, '#!/bin/sh\n', 'utf8');
      }
      expect(discoverShellcheckFiles(tmp)).toEqual([
        '.githooks/pre-commit',
        '.githooks/pre-push',
        'scripts/ci/release.sh',
        'scripts/wizards/setup.sh',
      ]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
