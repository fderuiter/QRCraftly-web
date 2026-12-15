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

  describe('lexical localStorage aliases, reassignments, and destructuring', () => {
    it.each([
      ['const alias to localStorage', `const s = localStorage; s.setItem('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['const alias to window.localStorage', `const s = window.localStorage; s.getItem('secret');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['chained localStorage alias', `const s1 = globalThis.localStorage; const s2 = s1; s2.removeItem('secret');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['type-asserted localStorage alias', `const s = window.localStorage as Storage; s.setItem('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['nullish-coalesced localStorage alias', `const s = window.localStorage ?? null; s?.setItem('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['aliased localStorage direct property write', `const s = localStorage; s.secret = 'data';`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['aliased localStorage bracket access', `const s = localStorage; const v = s['secret'];`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['aliased localStorage bracketed method call', `const s = localStorage; s['setItem']('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['aliased localStorage dynamic key', `export function f(k: string) { const s = localStorage; s.setItem(k, 'data'); }`, 'Unresolvable Dynamic Storage Key', null],
      ['let reassigned to localStorage', `export function f() { let s: Storage | null = null; s = localStorage; s.setItem('secret', 'data'); }`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['var hoisted inside function', `export function f(c: boolean) { if (c) { var s = localStorage; } s!.setItem('secret', 'data'); }`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['let reassigned from localStorage to unknown fails closed', `export function f(other: Storage) { let s = localStorage; s = other; s.setItem('secret', 'data'); }`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['let reassigned inside branch fails closed', `export function f(c: boolean, other: Storage) { let s = localStorage; if (c) { s = other; } s.setItem('secret', 'data'); }`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['destructured setItem from localStorage', `const { setItem } = localStorage; setItem('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['destructured renamed getItem from localStorage', `const { getItem: read } = window.localStorage; read('secret');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['destructured setItem from aliased localStorage', `const s = localStorage; const { setItem } = s; setItem('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['nested destructuring from window', `const { localStorage: { setItem } } = window; setItem('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['destructured setItem with dynamic key fails closed', `export function f(k: string) { const { setItem } = localStorage; setItem(k, 'data'); }`, 'Unresolvable Dynamic Storage Key', null],
      ['aliased method via property access', `const write = localStorage.setItem; write('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['bound Storage method', `const write = localStorage.setItem.bind(localStorage); write('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['indirect .call on destructured method', `const { setItem } = localStorage; setItem.call(localStorage, 'secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['destructured non-standard key from localStorage', `const { secret } = localStorage;`, 'Unauthorized Persistent Storage Key', 'secret'],
      ['destructuring assignment from localStorage', `let setItem: Storage['setItem']; ({ setItem } = localStorage); setItem('secret', 'data');`, 'Unauthorized Persistent Storage Key', 'secret'],
    ])('rejects %s', (_label, snippet, expectedType, expectedKey) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === expectedType)).toBe(true);
      if (expectedKey !== null) {
        expect(violations.some(v => v.key === expectedKey)).toBe(true);
      }
    });

    it('allows aliased and destructured localStorage calls with allowlisted keys and respects block shadowing', () => {
      const violations = auditSnippet(`
        export function compliantAliases(customMap: { setItem(k: string, v: string): void }) {
          const s = window.localStorage;
          s.getItem('qrcraftly:theme');
          const { setItem, getItem: read, clear, key } = s;
          setItem('qrcraftly:brand-templates', '[]');
          read('__test__');
          clear();
          key(0);
          {
            const s = customMap;
            s.setItem('not-browser-storage', 'ok');
          }
        }
      `);
      expect(violations).toEqual([]);
    });
  });

  describe('intra-file helper functions and const string key resolution', () => {
    it.each([
      [
        'helper function returning localStorage with unauthorized key',
        `
        function getStore() { return window.localStorage ?? null; }
        export function save() { getStore()?.setItem('secret', '1'); }
        `,
        'Unauthorized Persistent Storage Key',
        'secret',
      ],
      [
        'hoisted helper function called before declaration',
        `
        export function save() { const s = getStore(); s?.setItem('secret', '1'); }
        function getStore() { return localStorage; }
        `,
        'Unauthorized Persistent Storage Key',
        'secret',
      ],
      [
        'arrow helper returning localStorage with dynamic key',
        `
        const getStore = () => window.localStorage;
        export function load(k: string) { return getStore().getItem(k); }
        `,
        'Unresolvable Dynamic Storage Key',
        null,
      ],
      [
        'local const unauthorized key identifier',
        `
        const SECRET_KEY = 'qr_secret';
        export function save() { localStorage.setItem(SECRET_KEY, '1'); }
        `,
        'Unauthorized Persistent Storage Key',
        'qr_secret',
      ],
      [
        'mutable let key fails closed even if initialized to allowlisted value',
        `
        export function save(dynamicKey: string) {
          let key = 'qrcraftly:theme';
          key = dynamicKey;
          localStorage.setItem(key, 'dark');
        }
        `,
        'Unresolvable Dynamic Storage Key',
        null,
      ],
      [
        'mutable let key without reassignment still fails closed',
        `
        export function save() {
          let key = 'qrcraftly:theme';
          localStorage.setItem(key, 'dark');
        }
        `,
        'Unresolvable Dynamic Storage Key',
        null,
      ],
    ])('rejects %s', (_label, snippet, expectedType, expectedKey) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === expectedType)).toBe(true);
      if (expectedKey !== null) {
        expect(violations.some(v => v.key === expectedKey)).toBe(true);
      }
    });

    it('allows helper returning localStorage with immutable const allowlisted keys', () => {
      const violations = auditSnippet(`
        const PREFIX = 'qrcraftly:';
        const THEME_KEY = \`\${PREFIX}theme\`;
        const TEMPLATES_KEY = 'qrcraftly:brand-templates';

        function getStore(): Storage | null {
          if (typeof window === 'undefined') return null;
          return window.localStorage ?? null;
        }

        export function readAllowed() {
          const store = getStore();
          store?.getItem(THEME_KEY);
          return getStore()?.getItem(TEMPLATES_KEY);
        }
      `);
      expect(violations).toEqual([]);
    });
  });

  describe('aliased and destructured document.cookie bypasses', () => {
    it.each([
      ['aliased document write', `const d = document; d.cookie = 'x=1';`],
      ['aliased document read', `const d = window.document; const c = d.cookie;`],
      ['chained global + document alias', `const w = globalThis; const d = w.document; d.cookie = 'x=1';`],
      ['bracketed cookie on aliased document', `const d = document; d['cookie'] = 'x=1';`],
      ['const key bracketed cookie on aliased document', `const d = document; const k = 'cookie'; d[k] = 'x=1';`],
      ['destructured cookie from document', `const { cookie } = document;`],
      ['destructured renamed cookie from aliased document', `const d = window.document; const { cookie: c } = d;`],
      ['nested destructured cookie from window', `const { document: { cookie } } = window;`],
      ['destructuring assignment cookie from document', `let cookie = ''; ({ cookie } = document);`],
      ['let reassigned document alias fails closed', `export function f(other: Document) { let d = document; d = other; d.cookie = 'x=1'; }`],
    ])('rejects %s', (_label, snippet) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === 'Unauthorized Cookie Storage Call')).toBe(true);
    });

    it('allows destructuring a cookie property from a non-document object', () => {
      const violations = auditSnippet(`
        export function readCustom(customObj: { cookie: string }) {
          const { cookie } = customObj;
          return cookie;
        }
      `);
      expect(violations).toEqual([]);
    });
  });

  describe('OPFS (navigator.storage / getDirectory) detection', () => {
    it.each([
      ['navigator.storage.getDirectory()', `navigator.storage.getDirectory();`],
      ['window.navigator.storage.getDirectory()', `window.navigator.storage.getDirectory();`],
      ['self.navigator.storage.getDirectory()', `self.navigator.storage.getDirectory();`],
      ['globalThis.navigator.storage.getDirectory()', `globalThis.navigator.storage.getDirectory();`],
      ['direct navigator.storage access', `const s = navigator.storage;`],
      ['aliased navigator.storage', `const s = navigator.storage; s.getDirectory();`],
      ['aliased navigator object', `const nav = window.navigator; nav.storage.getDirectory();`],
      ['aliased global to navigator.storage', `const g = globalThis; const s = g.navigator.storage;`],
      ['destructured storage from navigator', `const { storage } = navigator;`],
      ['destructured storage from aliased navigator', `const nav = self.navigator; const { storage: opfs } = nav;`],
      ['nested destructured storage from window', `const { navigator: { storage } } = window;`],
      ['destructured getDirectory from navigator.storage', `const { getDirectory } = navigator.storage;`],
      [`bracketed navigator['storage']`, `const s = navigator['storage'];`],
      [`bracketed ['getDirectory'] on any receiver`, `export function f(dir: Record<string, () => void>) { dir['getDirectory'](); }`],
      ['dot .getDirectory on any receiver', `export function f(dir: { getDirectory(): void }) { dir.getDirectory(); }`],
      ['optional chaining navigator?.storage?.getDirectory?.()', `navigator?.storage?.getDirectory?.();`],
    ])('rejects %s', (_label, snippet) => {
      const violations = auditSnippet(snippet);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.some(v => v.type === 'Unauthorized Persistent Storage API Call')).toBe(true);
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
