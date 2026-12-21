import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildNpmPurl,
  formatSpdxLicense,
  generateSbom,
  parseCargoLock,
  parsePnpmLockfile,
} from '../scripts/ci/generate_sbom.js';
import { execFile } from './utils/execHelper';

const repoRoot = path.resolve(import.meta.dirname, '..');
const scriptPath = path.join(repoRoot, 'scripts', 'ci', 'generate_sbom.js');

interface CdxHash {
  alg: string;
  content: string;
}

interface CdxProperty {
  name: string;
  value: string;
}

interface CdxLicenseEntry {
  license?: { id: string };
  expression?: string;
}

interface CdxComponent {
  type: string;
  'bom-ref': string;
  name: string;
  version?: string;
  scope?: string;
  licenses?: CdxLicenseEntry[];
  purl?: string;
  hashes?: CdxHash[];
  properties?: CdxProperty[];
}

interface CdxDependency {
  ref: string;
  dependsOn: string[];
}

interface CdxBom {
  $schema: string;
  bomFormat: string;
  specVersion: string;
  serialNumber: string;
  version: number;
  metadata: {
    timestamp: string;
    tools: {
      components: Array<{ type: string; name: string; version: string }>;
    };
    component: CdxComponent;
  };
  components: CdxComponent[];
  dependencies: CdxDependency[];
}

function getProp(component: CdxComponent, name: string): string | undefined {
  return component.properties?.find((p) => p.name === name)?.value;
}

function createTempManifestAndArchive(): { dir: string; manifestPath: string; archivePath: string; archiveSha256: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-sbom-'));
  const manifestPath = path.join(dir, 'MANIFEST.sha256');
  const archivePath = path.join(dir, 'qrcraftly-v0.17.0.tar.gz');
  const indexSha = crypto.createHash('sha256').update('<!doctype html><html></html>').digest('hex');
  const swSha = crypto.createHash('sha256').update('self.addEventListener("install", () => {});\n').digest('hex');
  fs.writeFileSync(manifestPath, `${indexSha}  index.html\n${swSha}  sw.js\n`, 'utf8');
  const archiveBytes = Buffer.from('deterministic-archive-fixture-bytes');
  fs.writeFileSync(archivePath, archiveBytes);
  const archiveSha256 = crypto.createHash('sha256').update(archiveBytes).digest('hex');
  return { dir, manifestPath, archivePath, archiveSha256 };
}

describe('generate_sbom', () => {
  it('generates byte-identical CycloneDX 1.6 SBOMs across repeated runs on the same commit', () => {
    const fixture = createTempManifestAndArchive();
    try {
      const first = generateSbom({
        rootDir: repoRoot,
        manifestPath: fixture.manifestPath,
        archivePath: fixture.archivePath,
      });
      const second = generateSbom({
        rootDir: repoRoot,
        manifestPath: fixture.manifestPath,
        archivePath: fixture.archivePath,
      });

      expect(second.content).toBe(first.content);
      expect(second.sha256).toBe(first.sha256);

      const bom = JSON.parse(first.content) as CdxBom;
      expect(bom.$schema).toBe('http://cyclonedx.org/schema/bom-1.6.schema.json');
      expect(bom.bomFormat).toBe('CycloneDX');
      expect(bom.specVersion).toBe('1.6');
      expect(bom.version).toBe(1);
      expect(bom.serialNumber).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(bom.metadata.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(bom.metadata.tools.components[0]?.name).toBe('qrcraftly-generate-sbom');

      // Verify deterministic lexicographical sorting of components and dependencies.
      const refs = bom.components.map((c) => c['bom-ref']);
      const sortedRefs = [...refs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      expect(refs).toEqual(sortedRefs);

      const depRefs = bom.dependencies.map((d) => d.ref);
      const sortedDepRefs = [...depRefs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      expect(depRefs).toEqual(sortedDepRefs);
      for (const dep of bom.dependencies) {
        const sortedDependsOn = [...dep.dependsOn].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        expect(dep.dependsOn).toEqual(sortedDependsOn);
      }
    } finally {
      fs.rmSync(fixture.dir, { recursive: true, force: true });
    }
  });

  it('records all resolved npm packages with SHA-512 hashes, all 11 shipped packages, all 9 Rust crates, and MANIFEST.sha256 files', () => {
    const fixture = createTempManifestAndArchive();
    try {
      const result = generateSbom({
        rootDir: repoRoot,
        manifestPath: fixture.manifestPath,
        archivePath: fixture.archivePath,
      });
      const bom = JSON.parse(result.content) as CdxBom;

      // All resolved pnpm-lock.yaml packages have exact versions, pkg:npm PURLs, and 128-char hex SHA-512 hashes.
      const parsedLock = parsePnpmLockfile(fs.readFileSync(path.join(repoRoot, 'pnpm-lock.yaml'), 'utf8'));
      const lockNpmComponents = bom.components.filter(
        (c) => c.purl?.startsWith('pkg:npm/') && getProp(c, 'qrcraftly:vendored') !== 'true'
      );
      expect(lockNpmComponents).toHaveLength(parsedLock.packages.length);
      for (const comp of lockNpmComponents) {
        expect(comp.version).toBeTruthy();
        expect(comp.purl).toBe(buildNpmPurl(comp.name, comp.version));
        expect(comp.hashes).toHaveLength(1);
        expect(comp.hashes?.[0]?.alg).toBe('SHA-512');
        expect(comp.hashes?.[0]?.content).toMatch(/^[0-9a-f]{128}$/);
      }

      // All 11 browser-shipped packages from scripts/vite/shipped-packages.json are labeled as shipped.
      const expectedShipped = JSON.parse(
        fs.readFileSync(path.join(repoRoot, 'scripts', 'vite', 'shipped-packages.json'), 'utf8')
      ) as string[];
      expect(expectedShipped).toHaveLength(11);

      const shippedNpmComponents = bom.components.filter(
        (c) => c.purl?.startsWith('pkg:npm/') && getProp(c, 'qrcraftly:shipped') === 'true'
      );
      const shippedNames = [...new Set(shippedNpmComponents.map((c) => c.name))].sort();
      expect(shippedNames).toEqual([...expectedShipped].sort());
      for (const comp of shippedNpmComponents) {
        expect(comp.scope).toBe('required');
        expect(getProp(comp, 'qrcraftly:scope')).toBe('shipped');
        expect(comp.version).toBeTruthy();
        expect(comp.purl).toBe(buildNpmPurl(comp.name, comp.version));
        expect(comp.licenses).toHaveLength(1);
        const lic = comp.licenses?.[0];
        expect(Boolean(lic?.license?.id || lic?.expression)).toBe(true);
      }

      // Vendored @rollup/plugin-commonjs resolves version, versioned PURL, MIT license, and vite parent attribution.
      const commonjsComp = shippedNpmComponents.find((c) => c.name === '@rollup/plugin-commonjs');
      expect(commonjsComp).toBeDefined();
      const vitePkg = JSON.parse(
        fs.readFileSync(path.join(repoRoot, 'node_modules', 'vite', 'package.json'), 'utf8')
      ) as { devDependencies?: Record<string, string> };
      const expectedCommonjsVersion = (vitePkg.devDependencies?.['@rollup/plugin-commonjs'] ?? '').replace(/^[\^~]/, '');
      expect(expectedCommonjsVersion).toMatch(/^\d+\.\d+\.\d+/);
      expect(commonjsComp?.version).toBe(expectedCommonjsVersion);
      expect(commonjsComp?.purl).toBe(buildNpmPurl('@rollup/plugin-commonjs', expectedCommonjsVersion));
      expect(commonjsComp?.['bom-ref']).toBe(commonjsComp?.purl);
      expect(commonjsComp?.licenses).toEqual([{ license: { id: 'MIT' } }]);
      expect(getProp(commonjsComp!, 'qrcraftly:vendored')).toBe('true');
      expect(getProp(commonjsComp!, 'qrcraftly:bundled-in')).toBe('vite');

      // Every library component (including vendored @rollup/plugin-commonjs) has a dependencies[] node,
      // and vendored @rollup/plugin-commonjs is linked under vite's dependsOn array.
      const depByRef = new Map(bom.dependencies.map((d) => [d.ref, d]));
      const libraryComponents = bom.components.filter((c) => c.type === 'library');
      for (const lib of libraryComponents) {
        expect(depByRef.has(lib['bom-ref'])).toBe(true);
      }
      const commonjsDep = depByRef.get(commonjsComp!['bom-ref']);
      expect(commonjsDep).toEqual({ ref: commonjsComp!['bom-ref'], dependsOn: [] });
      const viteComps = bom.components.filter((c) => c.name === 'vite' && c.purl?.startsWith('pkg:npm/'));
      expect(viteComps.length).toBeGreaterThan(0);
      for (const viteComp of viteComps) {
        const viteDep = depByRef.get(viteComp['bom-ref']);
        expect(viteDep?.dependsOn).toContain(commonjsComp!['bom-ref']);
      }

      // Dev-only packages are labeled as dev / excluded and carry SPDX licenses when installed.
      const vitestComp = bom.components.find((c) => c.name === 'vitest' && c.purl?.startsWith('pkg:npm/'));
      expect(vitestComp).toBeDefined();
      expect(vitestComp?.scope).toBe('excluded');
      expect(getProp(vitestComp!, 'qrcraftly:shipped')).toBe('false');
      expect(getProp(vitestComp!, 'qrcraftly:scope')).toBe('dev');
      expect(vitestComp?.licenses).toEqual([{ license: { id: 'MIT' } }]);

      // Compound SPDX expressions in installed packages are emitted as CycloneDX `expression` entries.
      const compoundLicensed = lockNpmComponents.filter((c) => Boolean(c.licenses?.[0]?.expression));
      expect(compoundLicensed.length).toBeGreaterThan(0);
      for (const comp of lockNpmComponents) {
        if (!comp.licenses) continue;
        expect(comp.licenses).toHaveLength(1);
        const entry = comp.licenses[0];
        const hasId = typeof entry.license?.id === 'string' && entry.license.id.length > 0;
        const hasExpr = typeof entry.expression === 'string' && entry.expression.length > 0;
        expect(hasId !== hasExpr).toBe(true);
      }

      // All 9 first-party Rust workspace crates from crates/Cargo.toml and crates/Cargo.lock.
      const cargoComponents = bom.components.filter((c) => c.purl?.startsWith('pkg:cargo/'));
      expect(cargoComponents).toHaveLength(9);
      const wasmCrates = cargoComponents.filter((c) => (c.hashes?.length ?? 0) > 0);
      expect(wasmCrates).toHaveLength(8);
      for (const crate of wasmCrates) {
        expect(crate.hashes?.[0]?.alg).toBe('SHA-256');
        expect(crate.hashes?.[0]?.content).toMatch(/^[0-9a-f]{64}$/);
        expect(getProp(crate, 'qrcraftly:wasm-sha256')).toBe(crate.hashes?.[0]?.content);
      }

      // MANIFEST.sha256 files and release archive digest are linked in the SBOM.
      const fileComponents = bom.components.filter((c) => c.type === 'file');
      expect(fileComponents.map((c) => c.name)).toEqual(['index.html', 'sw.js']);
      expect(bom.metadata.component.hashes).toEqual([{ alg: 'SHA-256', content: fixture.archiveSha256 }]);
      expect(getProp(bom.metadata.component, 'qrcraftly:archive-sha256')).toBe(fixture.archiveSha256);
      expect(getProp(bom.metadata.component, 'qrcraftly:manifest-file-count')).toBe('2');
      expect(getProp(bom.metadata.component, 'qrcraftly:manifest-sha256')).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      fs.rmSync(fixture.dir, { recursive: true, force: true });
    }
  });

  it('produces byte-identical files when invoked twice via CLI', () => {
    const fixture = createTempManifestAndArchive();
    const outA = path.join(fixture.dir, 'run-a.cdx.json');
    const outB = path.join(fixture.dir, 'run-b.cdx.json');
    try {
      execFile(
        process.execPath,
        [scriptPath, '--manifest', fixture.manifestPath, '--archive', fixture.archivePath, '--output', outA],
        { cwd: repoRoot, stdio: 'pipe' }
      );
      execFile(
        process.execPath,
        [scriptPath, '--manifest', fixture.manifestPath, '--archive', fixture.archivePath, '--output', outB],
        { cwd: repoRoot, stdio: 'pipe' }
      );

      expect(fs.readFileSync(outA, 'utf8')).toBe(fs.readFileSync(outB, 'utf8'));
    } finally {
      fs.rmSync(fixture.dir, { recursive: true, force: true });
    }
  });

  it('encodes scoped and unscoped npm PURLs according to the PURL specification', () => {
    expect(buildNpmPurl('react', '19.2.8')).toBe('pkg:npm/react@19.2.8');
    expect(buildNpmPurl('@brillout/picocolors', '1.0.31')).toBe('pkg:npm/%40brillout/picocolors@1.0.31');
    expect(buildNpmPurl('@rollup/plugin-commonjs')).toBe('pkg:npm/%40rollup/plugin-commonjs');
    expect(() => buildNpmPurl('@invalid-scope', '1.0.0')).toThrow(/invalid scoped/i);
  });

  it('formats single SPDX identifiers and compound SPDX expressions for CycloneDX 1.6', () => {
    expect(formatSpdxLicense('MIT')).toEqual({ license: { id: 'MIT' } });
    expect(formatSpdxLicense('ISC')).toEqual({ license: { id: 'ISC' } });
    expect(formatSpdxLicense('Apache-2.0')).toEqual({ license: { id: 'Apache-2.0' } });
    expect(formatSpdxLicense('LGPL-3.0-or-later')).toEqual({ license: { id: 'LGPL-3.0-or-later' } });
    expect(formatSpdxLicense('MIT OR Apache-2.0')).toEqual({ expression: 'MIT OR Apache-2.0' });
    expect(formatSpdxLicense('(MIT OR Apache-2.0)')).toEqual({ expression: '(MIT OR Apache-2.0)' });
    expect(formatSpdxLicense('Apache-2.0 WITH LLVM-exception')).toEqual({
      expression: 'Apache-2.0 WITH LLVM-exception',
    });
    expect(() => formatSpdxLicense('')).toThrow(/non-empty/i);
    expect(() => formatSpdxLicense('   ')).toThrow(/non-empty/i);
  });

  it('fails closed when a shipped npm or vendored package lacks a license while tolerating uninstalled optional dev packages', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-sbom-synth-'));
    try {
      const sha512Base64 = Buffer.alloc(64, 7).toString('base64');
      const indexSha = crypto.createHash('sha256').update('<html></html>').digest('hex');

      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({ name: 'qrcraftly', version: '0.17.0', license: 'AGPL-3.0-or-later' }, null, 2),
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'pnpm-lock.yaml'),
        [
          "lockfileVersion: '9.0'",
          'importers:',
          '  .:',
          '    dependencies:',
          '      react:',
          '        specifier: ^19.2.8',
          '        version: 19.2.8',
          '    devDependencies:',
          '      dual-pkg:',
          '        specifier: ^1.0.0',
          '        version: 1.0.0',
          '      darwin-only:',
          '        specifier: ^1.0.0',
          '        version: 1.0.0',
          'packages:',
          '  darwin-only@1.0.0:',
          `    resolution: {integrity: sha512-${sha512Base64}}`,
          '  dual-pkg@1.0.0:',
          `    resolution: {integrity: sha512-${sha512Base64}}`,
          '  react@19.2.8:',
          `    resolution: {integrity: sha512-${sha512Base64}}`,
          'snapshots:',
          '  darwin-only@1.0.0: {}',
          '  dual-pkg@1.0.0: {}',
          '  react@19.2.8: {}',
          '',
        ].join('\n'),
        'utf8'
      );

      fs.mkdirSync(path.join(dir, 'scripts', 'vite'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'scripts', 'vite', 'shipped-packages.json'),
        JSON.stringify(['@rollup/plugin-commonjs', 'react'], null, 2),
        'utf8'
      );

      fs.mkdirSync(path.join(dir, 'crates'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'crates', 'Cargo.toml'),
        '[workspace]\nmembers = ["core"]\n[workspace.package]\nversion = "0.1.0"\nlicense = "AGPL-3.0-or-later"\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(dir, 'crates', 'Cargo.lock'),
        'version = 4\n\n[[package]]\nname = "qrcraftly-core"\nversion = "0.1.0"\n',
        'utf8'
      );
      fs.mkdirSync(path.join(dir, 'src', 'wasm'), { recursive: true });

      const manifestPath = path.join(dir, 'MANIFEST.sha256');
      fs.writeFileSync(manifestPath, `${indexSha}  index.html\n`, 'utf8');

      // Populate node_modules/.pnpm for react (shipped) and dual-pkg (dev, compound license),
      // intentionally leaving darwin-only uninstalled.
      const reactPkgPath = path.join(dir, 'node_modules', '.pnpm', 'react@19.2.8', 'node_modules', 'react', 'package.json');
      fs.mkdirSync(path.dirname(reactPkgPath), { recursive: true });
      fs.writeFileSync(reactPkgPath, JSON.stringify({ name: 'react', version: '19.2.8', license: 'MIT' }), 'utf8');

      const dualPkgPath = path.join(dir, 'node_modules', '.pnpm', 'dual-pkg@1.0.0_peer@1.0.0', 'node_modules', 'dual-pkg', 'package.json');
      fs.mkdirSync(path.dirname(dualPkgPath), { recursive: true });
      fs.writeFileSync(
        dualPkgPath,
        JSON.stringify({ name: 'dual-pkg', version: '1.0.0', license: 'MIT OR Apache-2.0' }),
        'utf8'
      );

      // Populate node_modules/vite for vendored @rollup/plugin-commonjs.
      const viteDir = path.join(dir, 'node_modules', 'vite');
      fs.mkdirSync(viteDir, { recursive: true });
      fs.writeFileSync(
        path.join(viteDir, 'package.json'),
        JSON.stringify({ name: 'vite', version: '6.4.6', devDependencies: { '@rollup/plugin-commonjs': '^28.0.3' } }),
        'utf8'
      );
      fs.writeFileSync(
        path.join(viteDir, 'LICENSE.md'),
        '# Vite License\n\n## @rollup/plugin-commonjs\nLicense: MIT\n> MIT License\n',
        'utf8'
      );

      const commonOpts = {
        rootDir: dir,
        manifestPath,
        commit: 'a'.repeat(40),
        timestamp: '2026-01-01T00:00:00.000Z',
      };

      // Happy path: shipped packages have SPDX licenses, compound dev license uses expression,
      // uninstalled optional dev package omits licenses without throwing.
      const ok = generateSbom(commonOpts);
      const bom = JSON.parse(ok.content) as CdxBom;
      expect(bom.components.find((c) => c.name === 'react')?.licenses).toEqual([{ license: { id: 'MIT' } }]);
      expect(bom.components.find((c) => c.name === 'dual-pkg')?.licenses).toEqual([{ expression: 'MIT OR Apache-2.0' }]);
      expect(bom.components.find((c) => c.name === 'darwin-only')?.licenses).toBeUndefined();
      const vendored = bom.components.find((c) => c.name === '@rollup/plugin-commonjs');
      expect(vendored?.version).toBe('28.0.3');
      expect(vendored?.purl).toBe('pkg:npm/%40rollup/plugin-commonjs@28.0.3');
      expect(vendored?.licenses).toEqual([{ license: { id: 'MIT' } }]);
      expect(getProp(vendored!, 'qrcraftly:bundled-in')).toBe('vite');
      const synthDepByRef = new Map(bom.dependencies.map((d) => [d.ref, d]));
      for (const lib of bom.components.filter((c) => c.type === 'library')) {
        expect(synthDepByRef.has(lib['bom-ref'])).toBe(true);
      }
      expect(synthDepByRef.get(vendored!['bom-ref'])).toEqual({
        ref: vendored!['bom-ref'],
        dependsOn: [],
      });
      // When no vite entry exists in pnpm-lock.yaml, the vendored component links from rootDependsOn.
      const synthRootDep = synthDepByRef.get(bom.metadata.component['bom-ref']);
      expect(synthRootDep?.dependsOn).toContain(vendored!['bom-ref']);

      // Fail closed when a shipped lockfile package lacks a license field.
      fs.writeFileSync(reactPkgPath, JSON.stringify({ name: 'react', version: '19.2.8' }), 'utf8');
      expect(() => generateSbom(commonOpts)).toThrow(/browser-shipped npm package "react@19\.2\.8"/i);

      // Fail closed when a shipped lockfile package is not installed in node_modules/.pnpm.
      fs.rmSync(reactPkgPath);
      expect(() => generateSbom(commonOpts)).toThrow(/browser-shipped npm package "react@19\.2\.8"/i);

      // Restore react and fail closed when vendored @rollup/plugin-commonjs lacks Vite license metadata.
      fs.writeFileSync(reactPkgPath, JSON.stringify({ name: 'react', version: '19.2.8', license: 'MIT' }), 'utf8');
      fs.rmSync(path.join(viteDir, 'LICENSE.md'));
      expect(() => generateSbom(commonOpts)).toThrow(/browser-shipped vendored npm package "@rollup\/plugin-commonjs"/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed on malformed pnpm-lock.yaml, Cargo.lock, manifest, or archive digest inputs', () => {
    expect(() => parsePnpmLockfile('')).toThrow(/empty/i);
    expect(() => parsePnpmLockfile("lockfileVersion: '9.0'\n")).toThrow(/no packages/i);

    const missingIntegrity = [
      "lockfileVersion: '9.0'",
      'packages:',
      '  react@19.2.8:',
      '    engines: {node: ">=18"}',
    ].join('\n');
    expect(() => parsePnpmLockfile(missingIntegrity)).toThrow(/missing resolution integrity hash/i);

    const nonSha512Integrity = [
      "lockfileVersion: '9.0'",
      'packages:',
      '  react@19.2.8:',
      '    resolution: {integrity: sha256-AAAA}',
    ].join('\n');
    expect(() => parsePnpmLockfile(nonSha512Integrity)).toThrow(/non-SHA-512/i);

    const badLengthSha512 = [
      "lockfileVersion: '9.0'",
      'packages:',
      '  react@19.2.8:',
      '    resolution: {integrity: sha512-AAAA}',
    ].join('\n');
    expect(() => parsePnpmLockfile(badLengthSha512)).toThrow(/invalid SHA-512/i);

    const duplicatePkg = [
      "lockfileVersion: '9.0'",
      'packages:',
      '  react@19.2.8:',
      `    resolution: {integrity: sha512-${Buffer.alloc(64, 1).toString('base64')}}`,
      '  react@19.2.8:',
      `    resolution: {integrity: sha512-${Buffer.alloc(64, 1).toString('base64')}}`,
    ].join('\n');
    expect(() => parsePnpmLockfile(duplicatePkg)).toThrow(/duplicate package/i);

    expect(() => parseCargoLock('')).toThrow(/empty/i);
    expect(() => parseCargoLock('version = 4\n')).toThrow(/no packages/i);
    expect(() => parseCargoLock('[[package]]\nname = "only-name"\n')).toThrow(/malformed/i);

    const fixture = createTempManifestAndArchive();
    try {
      expect(() =>
        generateSbom({
          rootDir: repoRoot,
          manifestPath: fixture.manifestPath,
          archiveSha256: 'not-a-sha256',
        })
      ).toThrow(/invalid archive SHA-256/i);

      expect(() =>
        generateSbom({
          rootDir: repoRoot,
          manifestPath: path.join(fixture.dir, 'does-not-exist.sha256'),
        })
      ).toThrow(/does not exist/i);
    } finally {
      fs.rmSync(fixture.dir, { recursive: true, force: true });
    }
  });
});
