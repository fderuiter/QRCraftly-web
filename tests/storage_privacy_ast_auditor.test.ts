import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  auditStorageFile,
  isExcludedFile,
  ALLOWED_STORAGE_KEYS,
  runStorageAudit
} from '../scripts/storage_privacy_ast_auditor.js';

describe('Pre-Build Storage Privacy AST Auditor Guardrail', () => {
  const tempViolatingFile = path.resolve('src/temp-storage-violating.ts');
  const tempCleanFile = path.resolve('src/temp-storage-clean.ts');
  let snippetTempDir = '';
  let snippetCounter = 0;

  function auditSnippet(code: string) {
    const snippetPath = path.join(snippetTempDir, `snippet-${++snippetCounter}.ts`);
    fs.writeFileSync(snippetPath, code, 'utf8');
    return auditStorageFile(snippetPath);
  }

  beforeAll(() => {
    snippetTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-storage-audit-'));

    // Write a temporary file containing unauthorized persistent storage calls
    fs.writeFileSync(
      tempViolatingFile,
      `
      export function persistData(payload: string, dynamicKey: string) {
        // Unauthorized key
        localStorage.setItem('qr_payload_data', payload);
        
        // Unresolvable dynamic key
        localStorage.getItem(dynamicKey);
        
        // Unauthorized storage APIs
        sessionStorage.setItem('temp_qr_state', payload);
        indexedDB.open('QRDatabase');
        document.cookie = 'user_session=12345';
        caches.open('qr-cache-v1');
        
        // Unauthorized bracket key access
        const value = localStorage['unapproved_key_access'];
      }
      `,
      'utf8'
    );

    // Write a clean temporary file with authorized storage operations
    fs.writeFileSync(
      tempCleanFile,
      `
      export function handlePreferences() {
        const templates = localStorage.getItem('qrcraftly:brand-templates');
        localStorage.setItem('qrcraftly:brand-templates', JSON.stringify([]));

        const theme = localStorage.getItem('qrcraftly:theme');
        localStorage.setItem('qrcraftly:theme', 'dark');

        localStorage.setItem('__test__', '1');
        localStorage.removeItem('__test__');
      }
      `,
      'utf8'
    );
  });

  afterAll(() => {
    if (fs.existsSync(tempViolatingFile)) fs.unlinkSync(tempViolatingFile);
    if (fs.existsSync(tempCleanFile)) fs.unlinkSync(tempCleanFile);
    if (snippetTempDir && fs.existsSync(snippetTempDir)) {
      fs.rmSync(snippetTempDir, { recursive: true, force: true });
    }
  });

  describe('ALLOWED_STORAGE_KEYS', () => {
    it('contains all authorized persistent storage keys', () => {
      expect(ALLOWED_STORAGE_KEYS.has('qr-telemetry-opt-in')).toBe(false);
      expect(ALLOWED_STORAGE_KEYS.has('qrcraftly:dynamic-redirects')).toBe(false);
      expect(ALLOWED_STORAGE_KEYS.has('qrcraftly:dynamic-consent-accepted')).toBe(false);
      expect(ALLOWED_STORAGE_KEYS.has('qrcraftly:theme')).toBe(true);
      expect(ALLOWED_STORAGE_KEYS.has('qrcraftly:brand-templates')).toBe(true);
      expect(ALLOWED_STORAGE_KEYS.has('__test__')).toBe(true);
    });

    it('allows only the documented preference, template and probe keys', () => {
      expect([...ALLOWED_STORAGE_KEYS].sort()).toEqual([
        '__test__',
        'qrcraftly:brand-templates',
        'qrcraftly:theme',
      ]);
    });
  });

  describe('isExcludedFile', () => {
    it('correctly identifies files to exclude from storage scanning', () => {
      expect(isExcludedFile(path.resolve('node_modules/react/index.js'))).toBe(true);
      expect(isExcludedFile(path.resolve('dist/assets/index.js'))).toBe(true);
      expect(isExcludedFile(path.resolve('src/components/QRTool.test.tsx'))).toBe(true);
      expect(isExcludedFile(path.resolve('tests/storage_privacy_ast_auditor.test.ts'))).toBe(true);
      expect(isExcludedFile(path.resolve('scripts/storage_privacy_ast_auditor.js'))).toBe(true);
      expect(isExcludedFile(path.resolve('src/components/QRTool.tsx'))).toBe(false);
    });
  });

  describe('auditStorageFile', () => {
    it('should catch unauthorized persistent storage keys, banned APIs, and dynamic expressions', () => {
      const violations = auditStorageFile(tempViolatingFile);
      expect(violations.length).toBeGreaterThan(0);

      const types = violations.map(v => v.type);
      expect(types).toContain('Unauthorized Persistent Storage Key');
      expect(types).toContain('Unresolvable Dynamic Storage Key');
      expect(types).toContain('Unauthorized Persistent Storage API Call');
      expect(types).toContain('Unauthorized Cookie Storage Call');

      const messages = violations.map(v => v.message);
      expect(messages.some(m => m.includes('qr_payload_data'))).toBe(true);
      expect(messages.some(m => m.includes('sessionStorage'))).toBe(true);
      expect(messages.some(m => m.includes('indexedDB'))).toBe(true);
      expect(messages.some(m => m.includes('document.cookie'))).toBe(true);
      expect(messages.some(m => m.includes('caches'))).toBe(true);
      expect(messages.some(m => m.includes('unapproved_key_access'))).toBe(true);
    });

    it('should pass cleanly for compliant source files using allowed keys', () => {
      const violations = auditStorageFile(tempCleanFile);
      expect(violations.length).toBe(0);
    });

    it('should ignore test files completely', () => {
      const testFileWithStorage = path.resolve('src/context/QRContext.test.tsx');
      const violations = auditStorageFile(testFileWithStorage);
      expect(violations.length).toBe(0);
    });
  });

  describe('qualified global-receiver bypasses', () => {
    it.each([
      ['window.sessionStorage', `window.sessionStorage.setItem('k', 'v');`, 'sessionStorage'],
      ['globalThis.sessionStorage', `globalThis.sessionStorage.setItem('k', 'v');`, 'sessionStorage'],
      ['self.sessionStorage', `self.sessionStorage.getItem('k');`, 'sessionStorage'],
      ['window.indexedDB', `window.indexedDB.open('db');`, 'indexedDB'],
      ['globalThis.indexedDB', `globalThis.indexedDB.open('db');`, 'indexedDB'],
      ['self.indexedDB', `self.indexedDB.open('db');`, 'indexedDB'],
      ['window.caches', `window.caches.open('cache');`, 'caches'],
      ['globalThis.caches', `globalThis.caches.open('cache');`, 'caches'],
      ['self.caches', `self.caches.open('cache');`, 'caches'],
      ['window.self.sessionStorage', `window.self.sessionStorage.setItem('k', 'v');`, 'sessionStorage'],
      ['globalThis.window.indexedDB', `globalThis.window.indexedDB.open('db');`, 'indexedDB'],
      ['self.globalThis.caches', `self.globalThis.caches.open('cache');`, 'caches'],
      ['optional chaining window?.sessionStorage', `window?.sessionStorage?.setItem('k', 'v');`, 'sessionStorage'],
    ])('rejects %s', (_label, snippet, apiName) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === 'Unauthorized Persistent Storage API Call')).toBe(true);
      expect(violations.some(v => v.message.includes(apiName))).toBe(true);
    });
  });

  describe('document.cookie variants', () => {
    it.each([
      ['document.cookie write', `document.cookie = 'a=1';`],
      ['document.cookie read', `const c = document.cookie;`],
      ['window.document.cookie', `window.document.cookie = 'a=1';`],
      ['globalThis.document.cookie', `globalThis.document.cookie = 'a=1';`],
      ['self.document.cookie', `self.document.cookie = 'a=1';`],
      ['window.self.document.cookie', `window.self.document.cookie = 'a=1';`],
      ['globalThis.window.document.cookie', `const c = globalThis.window.document.cookie;`],
      [`document['cookie']`, `document['cookie'] = 'a=1';`],
      [`window.document['cookie']`, `window.document['cookie'] = 'a=1';`],
      [`globalThis.document['coo' + 'kie']`, `globalThis.document['coo' + 'kie'] = 'a=1';`],
      [`self.document['cookie']`, `const c = self.document['cookie'];`],
      [`window['document']['cookie']`, `window['document']['cookie'] = 'a=1';`],
    ])('rejects %s', (_label, snippet) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === 'Unauthorized Cookie Storage Call')).toBe(true);
    });
  });

  describe('bracketed global storage accesses', () => {
    it.each([
      [`window['sessionStorage']`, `window['sessionStorage'].setItem('k', 'v');`, 'sessionStorage'],
      [`globalThis['indexedDB']`, `globalThis['indexedDB'].open('db');`, 'indexedDB'],
      [`self['caches']`, `self['caches'].open('c');`, 'caches'],
      [`window['localStorage']`, `const s = window['localStorage'];`, 'localStorage'],
      [`globalThis['local' + 'Storage']`, `globalThis['local' + 'Storage'].setItem('qrcraftly:theme', 'dark');`, 'localStorage'],
      [`self['session' + 'Storage']`, `self['session' + 'Storage'].getItem('k');`, 'sessionStorage'],
      ['window.self bracketed indexedDB', `window.self['indexed' + 'DB'].open('db');`, 'indexedDB'],
      ['template literal bracketed caches', "globalThis[`ca${'ches'}`].open('c');", 'caches'],
    ])('rejects %s', (_label, snippet, apiName) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === 'Unauthorized Persistent Storage API Call')).toBe(true);
      expect(violations.some(v => v.message.includes(apiName))).toBe(true);
    });
  });

  describe('direct localStorage property reads and writes', () => {
    it.each([
      ['localStorage.secret write', `localStorage.secret = 'payload';`, 'secret'],
      ['window.localStorage.secret write', `window.localStorage.secret = 'payload';`, 'secret'],
      ['globalThis.localStorage.secret write', `globalThis.localStorage.secret = 'payload';`, 'secret'],
      ['self.localStorage.secret write', `self.localStorage.secret = 'payload';`, 'secret'],
      ['window.self.localStorage.secret write', `window.self.localStorage.secret = 'payload';`, 'secret'],
      ['localStorage.secret read', `const x = localStorage.secret;`, 'secret'],
      ['window.localStorage.secret read', `const x = window.localStorage.secret;`, 'secret'],
      [`localStorage['secret'] write`, `localStorage['secret'] = 'payload';`, 'secret'],
      [`window.localStorage['secret'] write`, `window.localStorage['secret'] = 'payload';`, 'secret'],
      [`localStorage['sec' + 'ret'] read`, `const x = localStorage['sec' + 'ret'];`, 'secret'],
    ])('rejects %s', (_label, snippet, expectedKey) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === 'Unauthorized Persistent Storage Key')).toBe(true);
      expect(violations.some(v => v.key === expectedKey)).toBe(true);
    });

    it.each([
      ['localStorage[dynamicKey] write', `export function f(k: string) { localStorage[k] = 'payload'; }`],
      ['window.localStorage[dynamicKey] read', `export function f(k: string) { return window.localStorage[k]; }`],
      ['globalThis.localStorage[dynamicKey] write', `export function f(k: string) { globalThis.localStorage[k] = 'payload'; }`],
    ])('rejects dynamic bracketed key %s', (_label, snippet) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === 'Unresolvable Dynamic Storage Key')).toBe(true);
    });
  });

  describe('bracketed method calls on localStorage', () => {
    it.each([
      [`localStorage['setItem'] with unauthorized key`, `localStorage['setItem']('secret', 'payload');`, 'Unauthorized Persistent Storage Key', 'secret'],
      [`window.localStorage['set' + 'Item'] with unauthorized key`, `window.localStorage['set' + 'Item']('secret', 'payload');`, 'Unauthorized Persistent Storage Key', 'secret'],
      [`globalThis.localStorage['getItem'] with unauthorized key`, `globalThis.localStorage['getItem']('secret');`, 'Unauthorized Persistent Storage Key', 'secret'],
      [`self.localStorage['removeItem'] with unauthorized key`, `self.localStorage['removeItem']('secret');`, 'Unauthorized Persistent Storage Key', 'secret'],
      [`localStorage['getItem'] with dynamic key`, `export function f(k: string) { return localStorage['getItem'](k); }`, 'Unresolvable Dynamic Storage Key', null],
      [`window.localStorage['set' + 'Item'] with dynamic key`, `export function f(k: string, v: string) { window.localStorage['set' + 'Item'](k, v); }`, 'Unresolvable Dynamic Storage Key', null],
    ])('rejects %s', (_label, snippet, expectedType, expectedKey) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === expectedType)).toBe(true);
      if (expectedKey !== null) {
        expect(violations.some(v => v.key === expectedKey)).toBe(true);
      }
    });

    it('allows bracketed standard method calls with allowlisted keys', () => {
      const violations = auditSnippet(`
        export function readAndWriteTheme() {
          const current = localStorage['getItem']('qrcraftly:theme');
          window.localStorage['set' + 'Item']('qrcraftly:theme', current ?? 'dark');
          globalThis.localStorage['removeItem']('__test__');
          localStorage['clear']();
        }
      `);
      expect(violations).toEqual([]);
    });
  });

  describe('aliased receiver bypasses', () => {
    it('rejects unauthorized localStorage method and bracket access through aliased receivers', () => {
      const violations = auditSnippet(`
        const w = window;
        w.localStorage.setItem('payload', 'x');
        const g: any = globalThis;
        g.localStorage['payload'] = 'y';
      `);
      expect(violations.length).toBe(2);
      expect(violations.every(v => v.type === 'Unauthorized Persistent Storage Key')).toBe(true);
      expect(violations.every(v => v.key === 'payload')).toBe(true);
    });

    it.each([
      ['aliased direct property write', `const w = window; w.localStorage.payload = 'x';`, 'Unauthorized Persistent Storage Key', 'payload'],
      ['aliased direct property read', `const g: any = globalThis; const v = g.localStorage.payload;`, 'Unauthorized Persistent Storage Key', 'payload'],
      ['aliased dynamic bracket key', `export function f(k: string) { const w = window; w.localStorage[k] = 'x'; }`, 'Unresolvable Dynamic Storage Key', null],
      ['aliased bracketed localStorage method call', `const g: any = globalThis; g['localStorage'].setItem('payload', 'x');`, 'Unauthorized Persistent Storage Key', 'payload'],
      ['aliased bracketed localStorage reference', `const g: any = globalThis; const s = g['localStorage'];`, 'Unauthorized Persistent Storage API Call', null],
    ])('rejects %s', (_label, snippet, expectedType, expectedKey) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === expectedType)).toBe(true);
      if (expectedKey !== null) {
        expect(violations.some(v => v.key === expectedKey)).toBe(true);
      }
    });

    it.each([
      ['aliased .sessionStorage', `const w = window; w.sessionStorage.setItem('k', 'v');`, 'sessionStorage'],
      ['aliased .indexedDB', `const g: any = globalThis; g.indexedDB.open('db');`, 'indexedDB'],
      ['aliased .caches', `const s: any = self; s.caches.open('c');`, 'caches'],
      [`aliased ['sessionStorage']`, `const w: any = window; w['sessionStorage'].setItem('k', 'v');`, 'sessionStorage'],
      [`aliased ['indexedDB']`, `const g: any = globalThis; g['indexedDB'].open('db');`, 'indexedDB'],
      [`aliased ['caches']`, `const s: any = self; s['caches'].open('c');`, 'caches'],
    ])('rejects %s', (_label, snippet, apiName) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === 'Unauthorized Persistent Storage API Call')).toBe(true);
      expect(violations.some(v => v.message.includes(apiName))).toBe(true);
    });

    it('allows aliased localStorage access with allowlisted keys', () => {
      const violations = auditSnippet(`
        export function readThemeViaAlias() {
          const w = window;
          return w.localStorage.getItem('qrcraftly:theme');
        }
      `);
      expect(violations).toEqual([]);
    });
  });

  describe('compliant usage and exclusions', () => {
    it('allows compliant window.localStorage usage, safe property checks, and non-storage identifiers', () => {
      const violations = auditSnippet(`
        import { caches as customCaches } from './mock';
        export { customCaches as caches };

        interface StorageLike {
          sessionStorage?: string;
          cookie?: string;
        }
        type CacheAlias = caches;

        export function compliantUsage(customObj: { cookie: string }) {
          const storage = window.localStorage ?? null;
          const theme = window.localStorage.getItem('qrcraftly:theme');
          window.localStorage.setItem('qrcraftly:theme', theme ?? 'system');
          window.localStorage.setItem('qrcraftly:brand-templates', '[]');
          const count = window.localStorage.length;
          const hasGetItem = typeof window.localStorage.getItem === 'function';
          const obj = { sessionStorage: 'ok', cookie: 'ok' };
          return { storage, count, hasGetItem, b: customObj.cookie, obj };
        }
      `);
      expect(violations).toEqual([]);
    });

    it('reports zero violations on compliant src/utils/theme.ts and src/utils/brandTemplateManager.ts', () => {
      expect(auditStorageFile(path.resolve('src/utils/theme.ts'))).toEqual([]);
      expect(auditStorageFile(path.resolve('src/utils/brandTemplateManager.ts'))).toEqual([]);
    });
  });

  describe('fail-closed error handling', () => {
    it('exits 1 and reports structured diagnostics to stderr when a file scan throws', () => {
      const exitCodes: number[] = [];
      const stderrLines: string[] = [];
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const timeSpy = vi.spyOn(console, 'time').mockImplementation(() => {});
      const timeEndSpy = vi.spyOn(console, 'timeEnd').mockImplementation(() => {});
      try {
        const code = runStorageAudit({
          files: [tempCleanFile],
          scan: () => {
            throw new Error('Unexpected storage AST parser error');
          },
          exit: (c?: number) => {
            exitCodes.push(c ?? 0);
          },
          writeError: (line: string) => stderrLines.push(line),
        });
        expect(code).toBe(1);
        expect(exitCodes).toEqual([1]);
        expect(stderrLines.join('\n')).toContain('Pre-Build Storage Privacy AST Auditor ERROR');
        expect(stderrLines.join('\n')).toContain('Unexpected storage AST parser error');
      } finally {
        logSpy.mockRestore();
        timeSpy.mockRestore();
        timeEndSpy.mockRestore();
      }
    });
  });
});
