import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  generateAssetManifest,
  parseAssetManifest,
  relativePathToServedUrl,
} from '../../scripts/ci/generate_asset_manifest.js';
import { execFile } from '../utils/execHelper';

const scriptPath = path.join(import.meta.dirname, '../../scripts/ci/generate_asset_manifest.js');

describe('generate_asset_manifest', () => {
  it('maps dist/client relative paths to canonical Cloudflare Static Assets URLs', () => {
    expect(relativePathToServedUrl('index.html')).toBe('/');
    expect(relativePathToServedUrl('about/index.html')).toBe('/about');
    expect(relativePathToServedUrl('file-transfer/receive/index.html')).toBe('/file-transfer/receive');
    expect(relativePathToServedUrl('404.html')).toBe('/404');
    expect(relativePathToServedUrl('sw.js')).toBe('/sw.js');
    expect(relativePathToServedUrl('version.json')).toBe('/version.json');
    expect(relativePathToServedUrl('assets/chunks/a.js')).toBe('/assets/chunks/a.js');
  });

  it('generates full 64-character SHA-256 entries, excludes *.map and .vite, and is reproducible across runs', () => {
    const createFixture = (files: Array<[string, string]>) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-manifest-'));
      for (const [rel, content] of files) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), content);
      }
      return dir;
    };

    const files: Array<[string, string]> = [
      ['version.json', '{"version":"0.17.0","commit":"abc123"}\n'],
      ['sw.js', 'self.addEventListener("install", () => {});\n'],
      ['index.html', '<!doctype html><html></html>'],
      ['about/index.html', '<!doctype html><html><body>About</body></html>'],
      ['assets/app.js', 'console.log("hi");'],
      ['assets/app.js.map', '{"version":3}'],
      ['.vite/manifest.json', '{"index.html":{}}'],
    ];

    const dirA = createFixture(files);
    const dirB = createFixture([...files].reverse());
    try {
      const first = generateAssetManifest({ distDir: dirA });
      const second = generateAssetManifest({ distDir: dirB });

      expect(second.content).toBe(first.content);
      expect(first.entries.map((e) => e.path)).toEqual([
        'about/index.html',
        'assets/app.js',
        'index.html',
        'sw.js',
        'version.json',
      ]);

      for (const entry of first.entries) {
        expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      }

      const expectedSwSha = crypto
        .createHash('sha256')
        .update('self.addEventListener("install", () => {});\n')
        .digest('hex');
      const parsed = parseAssetManifest(first.content);
      expect(parsed.byRelativePath.get('sw.js')).toBe(expectedSwSha);
      expect(parsed.byUrl.get('/sw.js')).toBe(expectedSwSha);
      expect(parsed.byUrl.get('/')).toBe(
        crypto.createHash('sha256').update('<!doctype html><html></html>').digest('hex')
      );
      expect(parsed.byUrl.get('/about')).toBe(
        crypto.createHash('sha256').update('<!doctype html><html><body>About</body></html>').digest('hex')
      );
    } finally {
      fs.rmSync(dirA, { recursive: true, force: true });
      fs.rmSync(dirB, { recursive: true, force: true });
    }
  });

  it('writes MANIFEST.sha256 when invoked via CLI flags', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-manifest-cli-'));
    const distDir = path.join(dir, 'dist', 'client');
    const outPath = path.join(dir, 'MANIFEST.sha256');
    try {
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(path.join(distDir, 'index.html'), '<html></html>');
      fs.writeFileSync(path.join(distDir, 'sw.js'), '// sw');

      execFile(process.execPath, [scriptPath, '--dist', distDir, '--output', outPath], { stdio: 'pipe' });

      expect(fs.existsSync(outPath)).toBe(true);
      const parsed = parseAssetManifest(fs.readFileSync(outPath, 'utf8'));
      expect(parsed.byUrl.size).toBe(2);
      expect(parsed.byUrl.has('/')).toBe(true);
      expect(parsed.byUrl.has('/sw.js')).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when parsing empty, malformed, or duplicate manifests', () => {
    expect(() => parseAssetManifest('')).toThrow(/empty/i);
    expect(() => parseAssetManifest('not-a-valid-line\n')).toThrow(/malformed/i);
    expect(() => parseAssetManifest(`${'a'.repeat(8)}  sw.js\n`)).toThrow(/malformed/i);
    const validSha = 'a'.repeat(64);
    expect(() => parseAssetManifest(`${validSha}  sw.js\n${validSha}  sw.js\n`)).toThrow(/duplicate/i);
    expect(() => parseAssetManifest(`${validSha}  about.html\n${validSha}  about/index.html\n`)).toThrow(
      /duplicate served url/i
    );
  });
});
