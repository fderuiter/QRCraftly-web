import { describe, expect, it, vi } from 'vitest';
import type { spawnBinary } from '../../scripts/utils/execHelper.js';
import { runSemgrepCheck, runSemgrepStaged, runSemgrepTest } from '../../scripts/hooks/semgrep.js';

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

describe('scripts/hooks/semgrep.js', () => {
  it('returns 0 without spawning when given no files or only tests/semgrep/ fixtures', () => {
    const spawn = vi.fn(() => spawnResult({ status: 0 }));
    expect(runSemgrepStaged([], { spawn })).toBe(0);
    expect(runSemgrepStaged(['tests/semgrep/semgrep.tsx'], { spawn })).toBe(0);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('scans staged files locally with shell: false and empty SEMGREP_APP_TOKEN', () => {
    const spawn = vi.fn(() => spawnResult({ status: 0 }));
    const code = runSemgrepStaged(['src/App.tsx', 'tests/semgrep/semgrep.tsx'], {
      cwd: '/repo',
      env: { PATH: '/usr/bin' },
      spawn,
    });

    expect(code).toBe(0);
    expect(spawn).toHaveBeenCalledWith(
      'semgrep',
      ['scan', '--config=semgrep.yml', '--error', '--metrics=off', '--disable-version-check', 'src/App.tsx'],
      {
        cwd: '/repo',
        env: { PATH: '/usr/bin', SEMGREP_APP_TOKEN: '' },
        shell: false,
        stdio: 'inherit',
      },
    );
  });

  it('runs semgrep rule tests with shell: false', () => {
    const spawn = vi.fn(() => spawnResult({ status: 0 }));
    expect(runSemgrepTest({ cwd: '/repo', env: {}, spawn })).toBe(0);
    expect(spawn).toHaveBeenCalledWith(
      'semgrep',
      ['--test', '--config', 'semgrep.yml', 'tests/semgrep/semgrep.tsx', '--metrics=off', '--disable-version-check'],
      {
        cwd: '/repo',
        env: { SEMGREP_APP_TOKEN: '' },
        shell: false,
        stdio: 'inherit',
      },
    );
  });

  it('runs semgrep ci followed by semgrep rule tests in runSemgrepCheck and stops on first failure', () => {
    const spawnPass = vi.fn(() => spawnResult({ status: 0 }));
    expect(runSemgrepCheck({ cwd: '/repo', env: {}, spawn: spawnPass })).toBe(0);
    expect(spawnPass).toHaveBeenCalledTimes(2);
    expect(spawnPass).toHaveBeenNthCalledWith(
      1,
      'semgrep',
      ['ci', '--config=semgrep.yml', '--metrics=off', '--disable-version-check'],
      { cwd: '/repo', env: { SEMGREP_APP_TOKEN: '' }, shell: false, stdio: 'inherit' },
    );
    expect(spawnPass).toHaveBeenNthCalledWith(
      2,
      'semgrep',
      ['--test', '--config', 'semgrep.yml', 'tests/semgrep/semgrep.tsx', '--metrics=off', '--disable-version-check'],
      { cwd: '/repo', env: { SEMGREP_APP_TOKEN: '' }, shell: false, stdio: 'inherit' },
    );

    const spawnFail = vi.fn(() => spawnResult({ status: 1 }));
    expect(runSemgrepCheck({ cwd: '/repo', env: {}, spawn: spawnFail })).toBe(1);
    expect(spawnFail).toHaveBeenCalledTimes(1);
  });

  it('fails closed with install instructions when semgrep is missing (ENOENT)', () => {
    const enoent = Object.assign(new Error('spawnSync semgrep ENOENT'), { code: 'ENOENT' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: enoent }));
    const error = vi.fn();

    const code = runSemgrepStaged(['src/App.tsx'], { spawn, error });

    expect(code).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain("'semgrep' is not installed");
    expect(error.mock.calls[0]?.[0]).toContain('requirements.txt');
  });

  it('fails closed on non-ENOENT semgrep spawn errors', () => {
    const eacces = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: eacces }));
    const error = vi.fn();

    expect(runSemgrepTest({ spawn, error })).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain('permission denied');
  });
});
