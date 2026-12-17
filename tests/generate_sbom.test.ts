import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildNpmPurl,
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

interface CdxComponent {
  type: string;
  'bom-ref': string;
  name: string;
  version?: string;
  scope?: string;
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
      }

      // Dev-only packages are labeled as dev / excluded.
      const vitestComp = bom.components.find((c) => c.name === 'vitest' && c.purl?.startsWith('pkg:npm/'));
      expect(vitestComp).toBeDefined();
      expect(vitestComp?.scope).toBe('excluded');
      expect(getProp(vitestComp!, 'qrcraftly:shipped')).toBe('false');
      expect(getProp(vitestComp!, 'qrcraftly:scope')).toBe('dev');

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
