import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { spawnBinary } from '../../scripts/utils/execHelper.js';
import { runRustCheck, runRustFmtCheck } from '../../scripts/hooks/rust.js';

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

describe('scripts/hooks/rust.js', () => {
  it('runs cargo fmt --all --check inside crates/ with shell: false', () => {
    const spawn = vi.fn(() => spawnResult({ status: 0 }));
    expect(runRustFmtCheck({ cwd: '/repo', spawn })).toBe(0);
    expect(spawn).toHaveBeenCalledWith('cargo', ['fmt', '--all', '--check'], {
      cwd: path.join('/repo', 'crates'),
      shell: false,
      stdio: 'inherit',
    });
  });

  it('fails closed with rustup install instructions when cargo is missing (ENOENT)', () => {
    const enoent = Object.assign(new Error('spawnSync cargo ENOENT'), { code: 'ENOENT' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: enoent }));
    const error = vi.fn();

    const code = runRustFmtCheck({ cwd: '/repo', spawn, error });

    expect(code).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain("'cargo' is not installed");
    expect(error.mock.calls[0]?.[0]).toContain('rustup');
  });

  it('fails closed on non-ENOENT cargo spawn errors', () => {
    const eacces = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const spawn = vi.fn(() => spawnResult({ status: null, error: eacces }));
    const error = vi.fn();

    expect(runRustFmtCheck({ cwd: '/repo', spawn, error })).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toContain('permission denied');
  });

  it('runs all CI wasm-reproducible Rust checks in order followed by build_wasm.js --check', () => {
    const spawn = vi.fn(() => spawnResult({ status: 0 }));
    expect(runRustCheck({ cwd: '/repo', spawn })).toBe(0);

    const cratesDir = path.join('/repo', 'crates');
    expect(spawn).toHaveBeenCalledTimes(5);
    expect(spawn).toHaveBeenNthCalledWith(1, 'cargo', ['fmt', '--all', '--check'], {
      cwd: cratesDir,
      shell: false,
      stdio: 'inherit',
    });
    expect(spawn).toHaveBeenNthCalledWith(2, 'cargo', ['clippy', '--locked', '--all-targets', '--', '-D', 'warnings'], {
      cwd: cratesDir,
      shell: false,
      stdio: 'inherit',
    });
    expect(spawn).toHaveBeenNthCalledWith(
      3,
      'cargo',
      ['clippy', '--locked', '--target', 'wasm32-unknown-unknown', '--', '-D', 'warnings'],
      { cwd: cratesDir, shell: false, stdio: 'inherit' },
    );
    expect(spawn).toHaveBeenNthCalledWith(4, 'cargo', ['test', '--locked'], {
      cwd: cratesDir,
      shell: false,
      stdio: 'inherit',
    });
    expect(spawn).toHaveBeenNthCalledWith(5, process.execPath, [path.join('/repo', 'scripts', 'build_wasm.js'), '--check'], {
      cwd: '/repo',
      shell: false,
      stdio: 'inherit',
    });
  });

  it('stops on the first failing step in runRustCheck', () => {
    const spawn = vi
      .fn()
      .mockReturnValueOnce(spawnResult({ status: 0 }))
      .mockReturnValueOnce(spawnResult({ status: 101 }));

    expect(runRustCheck({ cwd: '/repo', spawn })).toBe(101);
    expect(spawn).toHaveBeenCalledTimes(2);
  });
});
