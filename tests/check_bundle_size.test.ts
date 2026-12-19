import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { randomBytes } from 'node:crypto';
import { ON_DEMAND_WASM_PAGES, OPTICAL_PROBE_MARKER, PAGE_SKIPPED_WASM_MODULES, WASM_MODULE_BUDGETS_KB, checkVendorChunk, readStartupWasm, wasmModuleName, MAX_LINK_SAFETY_GZIPPED_SIZE_KB, MAX_SW_CORE_PRECACHE_ENTRIES, checkWasmModuleBudgets, getFiles, isOwnWasmModule, measurePageLoads, measureSwPrecache, runCheck, verifyBundleSize, verifyLinkSafetyBundleSize } from '../scripts/check-bundle-size.js';
import { buildSwContent } from '../scripts/generate_sw.js';
import { isModemRequired } from '../scripts/utils/rustWorkspace.js';

const TEMP_TEST_DIR = path.resolve(import.meta.dirname, './temp_bundle_size_test');

describe('Bundle Size Verification Script Tests', () => {
  beforeEach(() => {
    if (fs.existsSync(TEMP_TEST_DIR)) {
      fs.rmSync(TEMP_TEST_DIR, { recursive: true, force: true });
    }
    fs.mkdirSync(TEMP_TEST_DIR, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(TEMP_TEST_DIR)) {
      fs.rmSync(TEMP_TEST_DIR, { recursive: true, force: true });
    }
  });

  it('should recursively get all file paths in a directory', () => {
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'file1.txt'), 'Hello');
    
    const subDir = path.join(TEMP_TEST_DIR, 'subdir');
    fs.mkdirSync(subDir);
    fs.writeFileSync(path.join(subDir, 'file2.txt'), 'World');

    const files = getFiles(TEMP_TEST_DIR);
    expect(files).toHaveLength(2);
    expect(files.some(f => f.endsWith('file1.txt'))).toBe(true);
    expect(files.some(f => f.endsWith('file2.txt'))).toBe(true);
  });

  it('should verify gzipped bundle size limit checks within limit', () => {
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'file1.js'), 'Short text content.');
    
    const result = verifyBundleSize(TEMP_TEST_DIR, 10); // 10 KB limit
    expect(result.exceeds).toBe(false);
    expect(result.reports).toHaveLength(1);
    expect(result.totalRawSize).toBeGreaterThan(0);
    expect(result.totalGzipSize).toBeGreaterThan(0);
  });

  it('should detect when gzipped size exceeds the specified limit', () => {
    // Write 5 KB of text to exceed a 1 KB limit (with compression, it will still exceed 1 KB)
    const bulkyContent = 'A'.repeat(5000);
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'heavy.js'), bulkyContent);

    const result = verifyBundleSize(TEMP_TEST_DIR, 0.01); // 10 bytes limit
    // Verify results
    expect(result.exceeds).toBe(true);
  });

  it('counts only JavaScript and CSS toward the site total, not pre-rendered HTML', () => {
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'page.html'), 'H'.repeat(5000));
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'app.js'), 'console.log(1);');

    const result = verifyBundleSize(TEMP_TEST_DIR, 1);
    expect(result.exceeds).toBe(false);
    expect(result.reports).toHaveLength(2);
    expect(verifyBundleSize(TEMP_TEST_DIR, 1).totalRawSize).toBe('console.log(1);'.length);
  });

  it('leaves the experimental optical probe chunk out of the site total (#1162)', () => {
    fs.mkdirSync(path.join(TEMP_TEST_DIR, 'assets'));
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'app.js'), 'console.log(1);');
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', 'chunk-AbC123.js'), `const marker = '${OPTICAL_PROBE_MARKER}';${'P'.repeat(9000)}`);

    const result = verifyBundleSize(TEMP_TEST_DIR, 1);
    expect(result.exceeds).toBe(false);
    expect(result.totalRawSize).toBe('console.log(1);'.length);
    expect(result.reports).toHaveLength(2);
  });

  it('flags WebAssembly that is not one of our Rust modules, outside the site total (ADR 0036)', () => {
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'app.js'), 'console.log(1);');
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'reader.wasm'), 'B'.repeat(5000));

    const result = verifyBundleSize(TEMP_TEST_DIR, 1);
    expect(result.exceeds).toBe(false);
    expect(result.unbudgetedWasm).toEqual(['reader.wasm']);
    expect(result.reports).toHaveLength(2);
  });

  it('gives each Rust module its own line, outside the site total (#1182)', () => {
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'selftest.Bb9Mx2Pu.wasm'), randomBytes(20_000));
    const result = verifyBundleSize(TEMP_TEST_DIR, 1);
    expect(result.exceeds).toBe(false);
    expect(result.unbudgetedWasm).toEqual([]);
    expect(isOwnWasmModule('assets/static/selftest.Bb9Mx2Pu.wasm')).toBe(true);
    expect(isOwnWasmModule('selftest.wasm')).toBe(true);
    expect(isOwnWasmModule('assets/qr-decode-CADHaSzS.wasm')).toBe(true);
    expect(isOwnWasmModule('assets/static/reader.Bb9Mx2Pu.wasm')).toBe(false);
    expect(isOwnWasmModule('selftester.wasm')).toBe(false);
  });

  it('measures committed Rust modules against their budgets and flags any without one (#1182)', () => {
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'small.wasm'), 'A'.repeat(100));
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'big.wasm'), randomBytes(5000));
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'stray.wasm'), 'C');
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'small.wasm.sha256'), 'not a module');
    const result = checkWasmModuleBudgets(TEMP_TEST_DIR, { small: 1, big: 1 });
    expect(result.modules.map((m) => [m.name, m.exceeds])).toEqual([['big', true], ['small', false]]);
    expect(result.unbudgeted).toEqual(['stray']);
  });

  it('keeps every committed Rust module within its budget', () => {
    const result = checkWasmModuleBudgets();
    const modemRequired = isModemRequired();
    const hasModem = fs.existsSync(path.resolve(import.meta.dirname, '../src/wasm/modem.wasm'));
    const expectedModules = Object.keys(WASM_MODULE_BUDGETS_KB)
      .filter((name) => name !== 'modem' || modemRequired || hasModem)
      .sort();
    expect(result.unbudgeted).toEqual([]);
    expect(result.modules.map((m) => m.name).sort()).toEqual(expectedModules);
    expect(result.modules.filter((m) => m.exceeds)).toEqual([]);
  });

  it('leaves generated share images and example pictures out of the site total (#1030)', () => {
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'app.js'), 'console.log(1);');
    fs.mkdirSync(path.join(TEMP_TEST_DIR, 'og'), { recursive: true });
    fs.mkdirSync(path.join(TEMP_TEST_DIR, 'examples'), { recursive: true });
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'og', 'wifi.png'), randomBytes(5000));
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'examples', 'wifi.svg'), randomBytes(5000));

    expect(verifyBundleSize(TEMP_TEST_DIR, 1).exceeds).toBe(false);
  });

  it('measures the first load of a page from its HTML, stylesheet and startup scripts only (#1106)', () => {
    const assets = path.join(TEMP_TEST_DIR, 'assets');
    fs.mkdirSync(path.join(assets, 'entries'), { recursive: true });
    fs.mkdirSync(path.join(assets, 'chunks'), { recursive: true });
    fs.mkdirSync(path.join(TEMP_TEST_DIR, 'about'), { recursive: true });
    fs.writeFileSync(
      path.join(TEMP_TEST_DIR, 'index.html'),
      '<link rel="stylesheet" href="/assets/s.css"><script src="/assets/entries/home.js"></script>'
    );
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'about', 'index.html'), '<script src="/assets/entries/about.js"></script>');
    fs.writeFileSync(path.join(assets, 's.css'), 'body{}');
    fs.writeFileSync(path.join(assets, 'entries', 'home.js'), 'import"../chunks/shared.js";const l=()=>import("../chunks/lazy.js");');
    fs.writeFileSync(path.join(assets, 'entries', 'about.js'), 'console.log("about");');
    fs.writeFileSync(path.join(assets, 'chunks', 'shared.js'), Math.random().toString(36).repeat(400));
    fs.writeFileSync(path.join(assets, 'chunks', 'lazy.js'), Math.random().toString(36).repeat(4000));

    const loads = measurePageLoads(TEMP_TEST_DIR);
    expect(loads.map((load) => load.page)).toEqual(['index.html', 'about/index.html']);
    // html + css + entry + shared chunk; the lazily imported chunk is not part of it.
    expect(loads[0].files).toBe(4);
    expect(loads[1].files).toBe(2);
    expect(loads[0].gzipSize).toBeGreaterThan(loads[1].gzipSize);
  });

  it('adds the Rust modules a page fetches on open to its first load, each once (#1594)', () => {
    const assets = path.join(TEMP_TEST_DIR, 'assets');
    fs.mkdirSync(path.join(assets, 'static'), { recursive: true });
    fs.mkdirSync(path.join(assets, 'entries'), { recursive: true });
    fs.mkdirSync(path.join(TEMP_TEST_DIR, 'sample'), { recursive: true });
    fs.mkdirSync(path.join(TEMP_TEST_DIR, 'about'), { recursive: true });
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'sample', 'index.html'), '<script src="/assets/entries/sample.js"></script>');
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'about', 'index.html'), '<script src="/assets/entries/about.js"></script>');
    // The page loads the encoder itself and starts a worker that loads a second copy and the decoder.
    fs.writeFileSync(
      path.join(assets, 'entries', 'sample.js'),
      'new URL("/assets/static/qr-encode.Ab12Cd34.wasm",import.meta.url);new Worker(new URL("/assets/worker-matrix-Ef56Gh78.js",import.meta.url));'
    );
    fs.writeFileSync(
      path.join(assets, 'worker-matrix-Ef56Gh78.js'),
      'new URL("/assets/qr-encode-Ab12Cd34.wasm",self.location.href);new URL("/assets/qr-decode-Ij90Kl12.wasm",self.location.href);'
    );
    fs.writeFileSync(path.join(assets, 'entries', 'about.js'), 'console.log("about");');
    for (const file of ['static/qr-encode.Ab12Cd34.wasm', 'qr-encode-Ab12Cd34.wasm', 'qr-decode-Ij90Kl12.wasm']) {
      fs.writeFileSync(path.join(assets, file), randomBytes(2000));
    }

    expect([...readStartupWasm(TEMP_TEST_DIR, 'sample/index.html').keys()].sort()).toEqual(['qr-decode', 'qr-encode']);
    const [sample, about] = measurePageLoads(TEMP_TEST_DIR);
    expect(sample.page).toBe('sample/index.html');
    expect(sample.wasm).toEqual(['qr-decode', 'qr-encode']);
    // Two 2000-byte random modules, counted once each; random bytes barely compress.
    expect(sample.wasmGzipSize).toBeGreaterThan(4000);
    expect(sample.wasmGzipSize).toBeLessThan(4200);
    expect(sample.totalGzipSize).toBe(sample.gzipSize + sample.wasmGzipSize);
    expect(about.wasm).toEqual([]);
    expect(about.totalGzipSize).toBe(about.gzipSize);
  });

  it('leaves out the modules of tools that start their workers only on request', () => {
    const page = ON_DEMAND_WASM_PAGES[0];
    fs.mkdirSync(path.join(TEMP_TEST_DIR, path.dirname(page)), { recursive: true });
    fs.mkdirSync(path.join(TEMP_TEST_DIR, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(TEMP_TEST_DIR, page), '<script src="/assets/tool.js"></script>');
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', 'tool.js'), 'new URL("/assets/modem.Ab12Cd34.wasm",import.meta.url);');
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', 'modem.Ab12Cd34.wasm'), randomBytes(100));

    expect(readStartupWasm(TEMP_TEST_DIR, page).size).toBe(0);
  });

  it('leaves out optional worker modules a page skips at runtime', () => {
    const page = 'arcade/index.html';
    const skipped = PAGE_SKIPPED_WASM_MODULES[page];
    const skippedModule = skipped[0];
    fs.mkdirSync(path.join(TEMP_TEST_DIR, path.dirname(page)), { recursive: true });
    fs.mkdirSync(path.join(TEMP_TEST_DIR, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(TEMP_TEST_DIR, page), '<script src="/assets/arcade.js"></script>');
    fs.writeFileSync(
      path.join(TEMP_TEST_DIR, 'assets', 'arcade.js'),
      'new URL("/assets/qr-encode.Ab12Cd34.wasm",import.meta.url);new Worker(new URL("/assets/worker-Ef56Gh78.js",import.meta.url));'
    );
    fs.writeFileSync(
      path.join(TEMP_TEST_DIR, 'assets', 'worker-Ef56Gh78.js'),
      `new URL("/assets/qr-decode-Ij90Kl12.wasm",self.location.href);new URL("/assets/${skippedModule}-Mn34Op56.wasm",self.location.href);`
    );
    for (const file of ['qr-encode.Ab12Cd34.wasm', 'qr-decode-Ij90Kl12.wasm', `${skippedModule}-Mn34Op56.wasm`]) {
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', file), randomBytes(100));
    }

    expect([...readStartupWasm(TEMP_TEST_DIR, page).keys()].sort()).toEqual(['qr-decode', 'qr-encode']);

    // URL landing pages skip both optical-sim and qr-decode on open.
    fs.writeFileSync(path.join(TEMP_TEST_DIR, 'index.html'), '<script src="/assets/arcade.js"></script>');
    expect([...readStartupWasm(TEMP_TEST_DIR, 'index.html').keys()].sort()).toEqual(['qr-encode']);
  });

  it('names a built module whatever hash it carries', () => {
    expect(wasmModuleName('assets/static/qr-decode.onI_tZ34.wasm')).toBe('qr-decode');
    expect(wasmModuleName('assets/qr-encode-CCYQ4vhX.wasm')).toBe('qr-encode');
    expect(wasmModuleName('assets/other.wasm')).toBeUndefined();
  });

  it('finds the vendor chunk and notices React back in the client entry (#1594)', () => {
    const assets = path.join(TEMP_TEST_DIR, 'assets');
    fs.mkdirSync(path.join(assets, 'chunks'), { recursive: true });
    fs.mkdirSync(path.join(assets, 'entries'), { recursive: true });
    fs.writeFileSync(path.join(assets, 'entries', 'entry-client-routing.Ab12Cd34.js'), 'import"../chunks/vendor.Ef56Gh78.js";');
    fs.writeFileSync(path.join(assets, 'chunks', 'vendor.Ef56Gh78.js'), 'function hydrateRoot(){}');
    expect(checkVendorChunk(TEMP_TEST_DIR)).toEqual({ vendor: 'assets/chunks/vendor.Ef56Gh78.js', entryHasReact: false });

    fs.writeFileSync(path.join(assets, 'entries', 'entry-client-routing.Ab12Cd34.js'), 'function hydrateRoot(){}');
    expect(checkVendorChunk(TEMP_TEST_DIR).entryHasReact).toBe(true);
    fs.rmSync(path.join(assets, 'chunks', 'vendor.Ef56Gh78.js'));
    expect(checkVendorChunk(TEMP_TEST_DIR).vendor).toBeNull();
  });

  it('keeps @/packages/link-safety strictly under the 6 KB gzipped budget', async () => {
    const result = await verifyLinkSafetyBundleSize(MAX_LINK_SAFETY_GZIPPED_SIZE_KB);
    expect(result.exceeds).toBe(false);
    expect(result.gzipSize).toBeLessThan(MAX_LINK_SAFETY_GZIPPED_SIZE_KB * 1024);
  });

  describe('service worker precache budgets', () => {
    it('measures CORE_PRECACHE_ASSETS and GENERATOR_WARM_ASSETS within budgets', () => {
      fs.mkdirSync(path.join(TEMP_TEST_DIR, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'index.html'), '<html><body>ok</body></html>');
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', 'app.js'), 'console.log(1);');
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', 'worker.js'), 'self.onmessage=()=>{};');
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', 'mod.wasm'), randomBytes(512));

      const sw = buildSwContent(
        [
          { url: '/', revision: '11111111' },
          { url: '/assets/app.js', revision: '22222222' },
        ],
        'abcdef123456',
        [
          { url: '/assets/worker.js', revision: '33333333' },
          { url: '/assets/mod.wasm', revision: '44444444' },
        ]
      );
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'sw.js'), sw);

      const result = measureSwPrecache(TEMP_TEST_DIR, {
        coreKb: 10,
        coreEntries: 5,
        warmKb: 10,
        warmEntries: 5,
      });
      expect(result.exceeds).toBe(false);
      expect(result.core.count).toBe(2);
      expect(result.warm.count).toBe(2);
      expect(result.core.missing).toEqual([]);
      expect(result.warm.missing).toEqual([]);
      expect(result.core.gzipSize).toBeGreaterThan(0);
      expect(result.warm.gzipSize).toBeGreaterThan(500);
    });

    it('flags core and warm precache budget violations for size, entry count, and missing files', () => {
      fs.mkdirSync(path.join(TEMP_TEST_DIR, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'index.html'), randomBytes(3000));
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', 'a.js'), 'export const a = 1;');
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'assets', 'worker.js'), randomBytes(2500));

      const sw = buildSwContent(
        [
          { url: '/', revision: '11111111' },
          { url: '/assets/a.js', revision: '22222222' },
        ],
        'abcdef123456',
        [
          { url: '/assets/worker.js', revision: '33333333' },
          { url: '/assets/missing.wasm', revision: '44444444' },
        ]
      );
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'sw.js'), sw);

      const result = measureSwPrecache(TEMP_TEST_DIR, {
        coreKb: 1,
        coreEntries: 1,
        warmKb: 1,
        warmEntries: 1,
      });
      expect(result.exceeds).toBe(true);
      expect(result.exceedsCoreSize).toBe(true);
      expect(result.exceedsCoreEntries).toBe(true);
      expect(result.exceedsWarmSize).toBe(true);
      expect(result.exceedsWarmEntries).toBe(true);
      expect(result.warm.missing).toEqual(['/assets/missing.wasm']);
    });

    it('exits non-zero from runCheck when a fixture exceeds the precache entry budget', async () => {
      const assets = path.join(TEMP_TEST_DIR, 'assets');
      fs.mkdirSync(path.join(assets, 'chunks'), { recursive: true });
      fs.mkdirSync(path.join(assets, 'entries'), { recursive: true });
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'index.html'), '<script src="/assets/entries/entry-client-routing.Ab12Cd34.js"></script>');
      fs.writeFileSync(path.join(assets, 'entries', 'entry-client-routing.Ab12Cd34.js'), 'import"../chunks/vendor.Ef56Gh78.js";');
      fs.writeFileSync(path.join(assets, 'chunks', 'vendor.Ef56Gh78.js'), 'function hydrateRoot(){}');

      const coreManifest = Array.from({ length: MAX_SW_CORE_PRECACHE_ENTRIES + 1 }, (_, i) => {
        const rel = `assets/chunks/c-${i}.js`;
        fs.writeFileSync(path.join(TEMP_TEST_DIR, rel), `export const x${i}=${i};`);
        return { url: `/${rel}`, revision: `rev${i}` };
      });
      fs.writeFileSync(path.join(TEMP_TEST_DIR, 'sw.js'), buildSwContent(coreManifest, 'deadbeef1234', []));

      const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        await runCheck(TEMP_TEST_DIR);
        expect(exitSpy).toHaveBeenCalledTimes(1);
        expect(exitSpy).toHaveBeenCalledWith(1);
        const stderr = errorSpy.mock.calls.map((args) => args.join(' ')).join('\n');
        expect(stderr).toMatch(/SW core precache.*exceeds budget/);
      } finally {
        exitSpy.mockRestore();
        logSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });
  });
});
