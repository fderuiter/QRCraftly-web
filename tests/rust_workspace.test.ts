import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  checkRustWorkspace,
  externalDependencies,
  mismatchedHashes,
  parseLockPackages,
} from '../scripts/rust_no_deps_check.js';
import {
  RUSTUP_INIT_SHA256,
  RUSTUP_VERSION,
  bootstrapRustup,
  compareWithCommitted,
  ensureModules,
  isModuleUpToDate,
  reproducibleRustFlags,
  resolveCargoEnv,
  resolveEnsureTargets,
  resolveRustupTarget,
  rustupInitUrl,
  verifyBuiltAgainstSidecars,
} from '../scripts/build_wasm.js';
import {
  committedModuleNames,
  foundryDefines,
  foundrySwitchName,
  hashLine,
  parseMembers,
  readCrates,
  sha256,
} from '../scripts/utils/rustWorkspace.js';

const temps: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rust-workspace-'));
  temps.push(dir);
  return dir;
}

function write(root: string, file: string, content: string | Buffer): void {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

/** A workspace like crates/: a shared library and one module that uses it. */
function makeWorkspace(extraModuleDeps = ''): { cratesDir: string; wasmDir: string } {
  const root = tempDir();
  write(root, 'crates/Cargo.toml', '[workspace]\nresolver = "2"\nmembers = ["core", "mod-a"]\n');
  write(root, 'crates/core/Cargo.toml', '[package]\nname = "qrcraftly-core"\n\n[lib]\nname = "qrcraftly_core"\n');
  write(
    root,
    'crates/mod-a/Cargo.toml',
    `[package]\nname = "mod-a"\n\n[lib]\ncrate-type = ["cdylib", "rlib"]\n\n[dependencies]\nqrcraftly-core = { path = "../core" }\n${extraModuleDeps}`,
  );
  write(
    root,
    'crates/Cargo.lock',
    '# generated\nversion = 4\n\n[[package]]\nname = "mod-a"\nversion = "0.0.0"\ndependencies = [\n "qrcraftly-core",\n]\n\n[[package]]\nname = "qrcraftly-core"\nversion = "0.0.0"\n',
  );
  return { cratesDir: path.join(root, 'crates'), wasmDir: path.join(root, 'src/wasm') };
}

afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('reading the workspace', () => {
  it('lists members and marks cdylib crates as modules', () => {
    const { cratesDir } = makeWorkspace();
    expect(parseMembers('[workspace]\nmembers = ["a", "b/c"]\n')).toEqual(['a', 'b/c']);
    const crates = readCrates(cratesDir).map(({ name, isModule }) => ({ name, isModule }));
    expect(crates).toEqual([
      { name: 'qrcraftly-core', isModule: false },
      { name: 'mod-a', isModule: true },
    ]);
  });

  it('matches the real workspace in crates/', () => {
    const modules = readCrates().filter(crate => crate.isModule).map(crate => crate.name);
    expect(modules).toContain('selftest');
    expect(checkRustWorkspace()).toEqual([]);
  });
});

describe('scripts/rust_no_deps_check.js', () => {
  it('accepts a workspace whose only dependencies are path crates', () => {
    expect(checkRustWorkspace(makeWorkspace())).toEqual([]);
  });

  it('rejects a registry dependency in a manifest', () => {
    const problems = checkRustWorkspace(makeWorkspace('serde = "1"\n'));
    expect(problems.join('\n')).toContain('mod-a depends on serde');
  });

  it('rejects git, table-style and dev dependencies too', () => {
    expect(externalDependencies('[dependencies]\nfoo = { git = "https://example.com/foo" }\n')).toEqual(['foo']);
    expect(externalDependencies('[dev-dependencies]\nproptest = "1"\n')).toEqual(['proptest']);
    expect(externalDependencies('[dependencies.bar]\nversion = "1"\n')).toEqual([
      'bar (use an inline { path = "..." } dependency)',
    ]);
    expect(externalDependencies('[target.wasm32-unknown-unknown.dependencies]\nbaz = "1"\n')).toEqual(['baz']);
    expect(externalDependencies('[package]\nname = "x"\n[dependencies]\ncore2 = { path = "../core" }\n')).toEqual([]);
  });

  it('rejects a lockfile that pulls in a crate from a registry', () => {
    const ws = makeWorkspace();
    fs.appendFileSync(
      path.join(ws.cratesDir, 'Cargo.lock'),
      '\n[[package]]\nname = "libc"\nversion = "0.2.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n',
    );
    expect(parseLockPackages(fs.readFileSync(path.join(ws.cratesDir, 'Cargo.lock'), 'utf8'))).toContainEqual({
      name: 'libc',
      external: true,
    });
    expect(checkRustWorkspace(ws).join('\n')).toContain('Cargo.lock contains libc');
  });

  it('requires a committed Cargo.lock', () => {
    const ws = makeWorkspace();
    fs.rmSync(path.join(ws.cratesDir, 'Cargo.lock'));
    expect(checkRustWorkspace(ws).join('\n')).toContain('Cargo.lock is missing');
  });

  it('catches a hand-edited module or a missing hash sidecar', () => {
    const ws = makeWorkspace();
    const bytes = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
    write(ws.wasmDir, 'mod-a.wasm', bytes);
    write(ws.wasmDir, 'mod-a.wasm.sha256', hashLine('mod-a', bytes));
    expect(mismatchedHashes(ws.wasmDir)).toEqual([]);

    write(ws.wasmDir, 'mod-a.wasm', Buffer.from([...bytes, 0]));
    expect(mismatchedHashes(ws.wasmDir)).toEqual(['src/wasm/mod-a.wasm does not match src/wasm/mod-a.wasm.sha256.']);

    fs.rmSync(path.join(ws.wasmDir, 'mod-a.wasm.sha256'));
    expect(mismatchedHashes(ws.wasmDir)).toEqual(['src/wasm/mod-a.wasm has no .sha256 sidecar.']);
  });
});

describe('scripts/build_wasm.js', () => {
  it('remaps the checkout path so builds do not depend on where the repository lives', () => {
    expect(reproducibleRustFlags('/work/repo', '')).toBe('--remap-path-prefix=/work/repo=/qrcraftly');
    expect(reproducibleRustFlags('/work/my repo', '/opt/cargo').split('\x1f')).toEqual([
      '--remap-path-prefix=/work/my repo=/qrcraftly',
      '--remap-path-prefix=/opt/cargo=/cargo',
    ]);
  });

  it('passes when the committed files match the build', () => {
    const { wasmDir } = makeWorkspace();
    const bytes = Buffer.from('module bytes');
    write(wasmDir, 'mod-a.wasm', bytes);
    write(wasmDir, 'mod-a.wasm.sha256', hashLine('mod-a', bytes));
    expect(compareWithCommitted(new Map([['mod-a', bytes]]), wasmDir)).toEqual([]);
  });

  it('reports stale, missing and orphaned modules', () => {
    const { wasmDir } = makeWorkspace();
    const committed = Buffer.from('old build');
    write(wasmDir, 'mod-a.wasm', committed);
    write(wasmDir, 'mod-a.wasm.sha256', hashLine('mod-a', committed));
    write(wasmDir, 'gone.wasm', committed);

    const problems = compareWithCommitted(
      new Map([
        ['mod-a', Buffer.from('new build')],
        ['mod-b', Buffer.from('b')],
      ]),
      wasmDir,
    );
    expect(problems.some(p => p.startsWith('src/wasm/mod-a.wasm differs from a fresh build'))).toBe(true);
    expect(problems).toContain('src/wasm/mod-a.wasm.sha256 does not match a fresh build.');
    expect(problems).toContain('src/wasm/mod-b.wasm is missing.');
    expect(problems).toContain('src/wasm/gone.wasm has no crate in crates/.');
  });

  it('verifies uncommitted modules against their .sha256 sidecar even when .wasm is absent', () => {
    const { wasmDir } = makeWorkspace();
    const bytes = Buffer.from('modem bytes');
    write(wasmDir, 'modem.wasm.sha256', hashLine('modem', bytes));
    expect(compareWithCommitted(new Map([['modem', bytes]]), wasmDir)).toEqual([]);
    expect(committedModuleNames(wasmDir)).toEqual(['modem']);

    // Stale sidecar fails even when .wasm is absent.
    expect(compareWithCommitted(new Map([['modem', Buffer.from('changed')]]), wasmDir)).toEqual([
      'src/wasm/modem.wasm.sha256 does not match a fresh build.',
    ]);

    // Stale local .wasm on disk is also caught.
    write(wasmDir, 'modem.wasm', Buffer.from('stale local'));
    const problems = compareWithCommitted(new Map([['modem', bytes]]), wasmDir);
    expect(problems.some(p => p.startsWith('src/wasm/modem.wasm differs from a fresh build'))).toBe(true);
  });

  it('checks whether an uncommitted module on disk is up to date', () => {
    const { wasmDir } = makeWorkspace();
    const bytes = Buffer.from('modem bytes');
    write(wasmDir, 'modem.wasm.sha256', hashLine('modem', bytes));
    expect(isModuleUpToDate('modem', wasmDir)).toBe(false);

    write(wasmDir, 'modem.wasm', Buffer.from('old bytes'));
    expect(isModuleUpToDate('modem', wasmDir)).toBe(false);

    write(wasmDir, 'modem.wasm', bytes);
    expect(isModuleUpToDate('modem', wasmDir)).toBe(true);

    // Missing sidecar fails closed instead of treating an unverified .wasm as up to date.
    fs.rmSync(path.join(wasmDir, 'modem.wasm.sha256'));
    expect(isModuleUpToDate('modem', wasmDir)).toBe(false);
  });

  it('rejects --ensure writes when built bytes differ from the committed .wasm.sha256 sidecar or sidecar is missing', () => {
    const { wasmDir } = makeWorkspace();
    const expectedBytes = Buffer.from('expected modem bytes');
    const mismatchedBytes = Buffer.from('tampered modem bytes');
    write(wasmDir, 'modem.wasm.sha256', hashLine('modem', expectedBytes));

    expect(verifyBuiltAgainstSidecars(new Map([['modem', mismatchedBytes]]), wasmDir)).toEqual([
      `Built src/wasm/modem.wasm (${sha256(mismatchedBytes).slice(0, 12)}) does not match committed src/wasm/modem.wasm.sha256.`,
    ]);

    expect(() =>
      ensureModules(['modem'], {
        wasmDir,
        build: () => new Map([['modem', mismatchedBytes]]),
      }),
    ).toThrow(/does not match committed src\/wasm\/modem\.wasm\.sha256[\s\S]*pnpm run wasm:build/);
    expect(fs.existsSync(path.join(wasmDir, 'modem.wasm'))).toBe(false);

    // Missing sidecar also fails closed without writing .wasm.
    fs.rmSync(path.join(wasmDir, 'modem.wasm.sha256'));
    expect(() =>
      ensureModules(['modem'], {
        wasmDir,
        build: () => new Map([['modem', expectedBytes]]),
      }),
    ).toThrow(/src\/wasm\/modem\.wasm\.sha256 is missing[\s\S]*pnpm run wasm:build/);
    expect(fs.existsSync(path.join(wasmDir, 'modem.wasm'))).toBe(false);

    // Matching sidecar writes the verified .wasm binary.
    write(wasmDir, 'modem.wasm.sha256', hashLine('modem', expectedBytes));
    expect(
      ensureModules(['modem'], {
        wasmDir,
        build: () => new Map([['modem', expectedBytes]]),
      }),
    ).toEqual(['modem']);
    expect(fs.readFileSync(path.join(wasmDir, 'modem.wasm'))).toEqual(expectedBytes);
  });

  it('pins rustup-init by target and SHA-256, rejects mismatches, and cleans up isolated temp directories', () => {
    const buildWasmSource = fs.readFileSync(path.join(import.meta.dirname, '../scripts/build_wasm.js'), 'utf8');
    expect(buildWasmSource).not.toContain('sh.rustup.rs');
    expect(RUSTUP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(RUSTUP_INIT_SHA256['x86_64-unknown-linux-gnu']).toMatch(/^[0-9a-f]{64}$/);
    expect(RUSTUP_INIT_SHA256['aarch64-unknown-linux-gnu']).toMatch(/^[0-9a-f]{64}$/);

    expect(resolveRustupTarget('linux', 'x64')).toBe('x86_64-unknown-linux-gnu');
    expect(resolveRustupTarget('linux', 'arm64')).toBe('aarch64-unknown-linux-gnu');
    expect(rustupInitUrl('x86_64-unknown-linux-gnu')).toBe(
      `https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/x86_64-unknown-linux-gnu/rustup-init`,
    );
    expect(() => resolveRustupTarget('darwin', 'arm64')).toThrow('Unsupported platform');
    expect(() => resolveRustupTarget('linux', 'ia32')).toThrow('Unsupported Linux architecture');

    // Checksum mismatch aborts before chmod/execution and removes the isolated temp dir.
    const tmpBaseMismatch = tempDir();
    const mismatchCalls: Array<{ file: string; args: string[] }> = [];
    let mismatchInstallerPath = '';
    expect(() =>
      bootstrapRustup(
        { PATH: '/usr/bin' },
        {
          platform: 'linux',
          arch: 'x64',
          tmpBase: tmpBaseMismatch,
          exec: (file, args = []) => {
            mismatchCalls.push({ file, args });
            if (file === 'curl') {
              const outIdx = args.indexOf('-o');
              mismatchInstallerPath = args[outIdx + 1];
              fs.writeFileSync(mismatchInstallerPath, Buffer.from('corrupted binary'));
            }
            return '';
          },
        },
      ),
    ).toThrow(/rustup-init SHA-256 mismatch/);
    expect(mismatchCalls).toHaveLength(1);
    expect(mismatchCalls[0].file).toBe('curl');
    expect(mismatchInstallerPath).not.toBe('');
    expect(fs.existsSync(path.dirname(mismatchInstallerPath))).toBe(false);
    expect(fs.readdirSync(tmpBaseMismatch)).toEqual([]);

    // Valid checksum verifies hash, executes rustup-init, and cleans up the isolated temp dir.
    const tmpBaseOk = tempDir();
    const fakeBinary = Buffer.from('#!/bin/sh\nexit 0\n');
    const okCalls: Array<{ file: string; args: string[] }> = [];
    let okInstallerPath = '';
    bootstrapRustup(
      { PATH: '/usr/bin' },
      {
        platform: 'linux',
        arch: 'arm64',
        tmpBase: tmpBaseOk,
        checksums: { 'aarch64-unknown-linux-gnu': sha256(fakeBinary) },
        exec: (file, args = []) => {
          okCalls.push({ file, args });
          if (file === 'curl') {
            const outIdx = args.indexOf('-o');
            okInstallerPath = args[outIdx + 1];
            fs.writeFileSync(okInstallerPath, fakeBinary);
          } else {
            expect(file).toBe(okInstallerPath);
            expect(fs.existsSync(okInstallerPath)).toBe(true);
          }
          return '';
        },
      },
    );
    expect(okCalls).toHaveLength(2);
    expect(okCalls[0].file).toBe('curl');
    expect(okCalls[0].args).toContain(rustupInitUrl('aarch64-unknown-linux-gnu'));
    expect(okCalls[1].file).toBe(okInstallerPath);
    expect(okCalls[1].args).toEqual(['-y', '--no-modify-path', '--profile', 'minimal', '--default-toolchain', 'none']);
    expect(fs.existsSync(path.dirname(okInstallerPath))).toBe(false);
    expect(fs.readdirSync(tmpBaseOk)).toEqual([]);
  });

  it('resolves cargo from PATH or CARGO_HOME, bootstraps in CI when missing, and errors clearly locally', () => {
    const onPath = resolveCargoEnv({ PATH: '/usr/bin' }, { checkCargo: () => true });
    expect(onPath.PATH).toBe('/usr/bin');

    const fromCargoHome = resolveCargoEnv(
      { PATH: '/usr/bin', CARGO_HOME: '/custom/cargo', RUSTUP_HOME: '/custom/rustup' },
      { checkCargo: env => Boolean(env.PATH?.includes(path.join('/custom/cargo', 'bin'))) },
    );
    expect(fromCargoHome.CARGO_HOME).toBe('/custom/cargo');
    expect(fromCargoHome.RUSTUP_HOME).toBe('/custom/rustup');
    expect(fromCargoHome.PATH).toContain(path.join('/custom/cargo', 'bin'));

    let bootstrappedEnv: NodeJS.ProcessEnv | undefined;
    const ciEnv = resolveCargoEnv(
      { PATH: '/usr/bin', WORKERS_CI: '1' },
      {
        checkCargo: () => false,
        bootstrap: env => {
          bootstrappedEnv = env;
        },
      },
    );
    expect(bootstrappedEnv).toBeDefined();
    expect(ciEnv.CARGO_HOME).toContain('qrcraftly-rustup');
    expect(ciEnv.RUSTUP_HOME).toContain('qrcraftly-rustup');
    expect(ciEnv.PATH).toContain(path.join(ciEnv.CARGO_HOME ?? '', 'bin'));

    const customCiEnv = resolveCargoEnv(
      { PATH: '/usr/bin', CI: 'true', CARGO_HOME: '/cache/cargo', RUSTUP_HOME: '/cache/rustup' },
      {
        checkCargo: () => false,
        bootstrap: () => {},
      },
    );
    expect(customCiEnv.CARGO_HOME).toBe('/cache/cargo');
    expect(customCiEnv.RUSTUP_HOME).toBe('/cache/rustup');
    expect(customCiEnv.PATH).toContain(path.join('/cache/cargo', 'bin'));

    expect(() => resolveCargoEnv({ PATH: '/usr/bin' }, { checkCargo: () => false })).toThrow('Rust toolchain (cargo) is not installed');
  });

  it('gates default --ensure modem builds on VITE_OPTICAL_MODEM=true, CI, WORKERS_CI, or explicit positional targets', () => {
    expect(resolveEnsureTargets([], {})).toEqual([]);
    expect(resolveEnsureTargets([], { VITE_OPTICAL_MODEM: 'false' })).toEqual([]);
    expect(resolveEnsureTargets([], { CI: 'false' })).toEqual([]);
    expect(resolveEnsureTargets([], { CI: '0' })).toEqual([]);
    expect(resolveEnsureTargets([], { CI: '  FALSE  ' })).toEqual([]);
    expect(resolveEnsureTargets([], { WORKERS_CI: 'false' })).toEqual([]);
    expect(resolveEnsureTargets([], { WORKERS_CI: '0' })).toEqual([]);
    expect(resolveEnsureTargets([], { VITE_OPTICAL_MODEM: 'true' })).toEqual(['modem']);
    expect(resolveEnsureTargets([], { CI: 'true' })).toEqual(['modem']);
    expect(resolveEnsureTargets([], { CI: '1' })).toEqual(['modem']);
    expect(resolveEnsureTargets([], { WORKERS_CI: '1' })).toEqual(['modem']);
    expect(resolveEnsureTargets(['modem'], {})).toEqual(['modem']);
  });
});

describe('Foundry canary switches', () => {
  it('names one switch per module', () => {
    expect(foundrySwitchName('selftest')).toBe('FOUNDRY_SELFTEST');
    expect(foundrySwitchName('qr-decode')).toBe('FOUNDRY_QR_DECODE');
    expect(committedModuleNames()).toContain('selftest');
  });

  it('defines non-cutover modules as "js" by default and fountain-bcur as "wasm" with explicit overrides', () => {
    expect(foundryDefines({}, ['selftest', 'qr-decode', 'fountain-bcur'])).toEqual({
      __FOUNDRY_SELFTEST__: '"js"',
      __FOUNDRY_QR_DECODE__: '"js"',
      __FOUNDRY_FOUNTAIN_BCUR__: '"wasm"',
    });
    expect(
      foundryDefines(
        { FOUNDRY_QR_DECODE: 'wasm', FOUNDRY_SELFTEST: 'js', FOUNDRY_FOUNTAIN_BCUR: 'js' },
        ['selftest', 'qr-decode', 'fountain-bcur'],
      ),
    ).toEqual({
      __FOUNDRY_SELFTEST__: '"js"',
      __FOUNDRY_QR_DECODE__: '"wasm"',
      __FOUNDRY_FOUNTAIN_BCUR__: '"js"',
    });
    expect(foundryDefines({ FOUNDRY_FOUNTAIN_BCUR: 'wasm' }, ['fountain-bcur'])).toEqual({
      __FOUNDRY_FOUNTAIN_BCUR__: '"wasm"',
    });
  });

  it('fails the build on a misspelt switch or value', () => {
    expect(() => foundryDefines({ FOUNDRY_SELFTSET: 'wasm' }, ['selftest'])).toThrow('FOUNDRY_SELFTSET names no module');
    expect(() => foundryDefines({ FOUNDRY_SELFTEST: 'rust' }, ['selftest'])).toThrow('must be "wasm" or "js"');
  });
});

describe('CI wiring', () => {
  const workflow = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/main.yml'), 'utf8');
  const rustChecksAction = fs.readFileSync(path.resolve(__dirname, '../.github/actions/rust-checks/action.yml'), 'utf8');

  it('rebuilds the committed modules and runs Rust checks via the shared composite action in a required job', () => {
    expect(workflow).toContain('uses: ./.github/actions/rust-checks');
    expect(rustChecksAction).toContain('cargo fmt --all --check');
    expect(rustChecksAction).toContain('cargo clippy --locked --all-targets -- -D warnings');
    expect(rustChecksAction).toContain('cargo clippy --locked --target wasm32-unknown-unknown -- -D warnings');
    expect(rustChecksAction).toContain('cargo test --locked');
    expect(rustChecksAction).toContain('run: pnpm run wasm:check');
    expect(workflow).toMatch(/needs: \[[^\]]*\bwasm-reproducible\b[^\]]*\]/);
    // No paths filter, so a change to crates/ alone still runs it (ADR 0050).
    expect(workflow).not.toMatch(/^\s+paths:/m);
  });

  it('installs Rust with the runner rustup, not a third-party action', () => {
    expect(workflow).toContain('run: rustup toolchain install');
    expect(workflow).not.toMatch(/uses: [^\n]*(rust-toolchain|actions-rs|setup-rust)/);
  });

  it('caches Cargo dependencies and build artifacts with Swatinem/rust-cache', () => {
    expect(workflow).toMatch(/uses: Swatinem\/rust-cache@[0-9a-f]{40}/);
    expect(workflow).toContain('workspaces: crates');
  });

  it('verifies Rust and WASM modules in release.yml build and verify jobs', () => {
    const releaseWorkflow = fs.readFileSync(path.join(import.meta.dirname, '../.github/workflows/release.yml'), 'utf8');
    const buildStart = releaseWorkflow.indexOf('\n  build:');
    const buildJob = releaseWorkflow.slice(buildStart);
    const wasmCheckIdx = buildJob.indexOf('run: pnpm run wasm:check');
    const packageIdx = buildJob.indexOf('ARCHIVE_NAME="qrcraftly-v${VERSION}.tar.gz"');
    expect(wasmCheckIdx).toBeGreaterThan(-1);
    expect(packageIdx).toBeGreaterThan(wasmCheckIdx);

    const verifyStart = releaseWorkflow.indexOf('\n  verify:');
    const prepareStart = releaseWorkflow.indexOf('\n  prepare-release-pr:');
    const verifyJob = releaseWorkflow.slice(verifyStart, prepareStart);

    expect(verifyJob).toContain("ensure-wasm: 'true'");
    expect(verifyJob).toContain('uses: ./.github/actions/rust-checks');
    expect(releaseWorkflow).not.toContain('\n  deploy-cloudflare:');
  });
});
