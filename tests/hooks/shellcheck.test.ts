import { describe, expect, it, vi } from 'vitest';
import type { spawnBinary } from '../../scripts/utils/execHelper.js';
import { runShellcheck } from '../../scripts/hooks/shellcheck.js';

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

  it('skips gracefully with a clear diagnostic when shellcheck is not installed locally (ENOENT)', () => {
    const enoent = Object.assign(new Error('spawnSync shellcheck ENOENT'), { code: 'ENOENT' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: enoent }));
    const warn = vi.fn();
    const error = vi.fn();

    const code = runShellcheck(['.githooks/pre-commit', '.githooks/pre-push'], { spawn, warn, error });

    expect(code).toBe(0);
    expect(error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('shellcheck is not installed locally');
    expect(warn.mock.calls[0]?.[0]).toContain('2 files');
  });

  it('fails closed on non-ENOENT spawn errors', () => {
    const eacces = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: eacces }));
    const warn = vi.fn();
    const error = vi.fn();

    const code = runShellcheck(['.githooks/pre-commit'], { spawn, warn, error });

    expect(code).toBe(1);
    expect(warn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain('permission denied');
  });
});
