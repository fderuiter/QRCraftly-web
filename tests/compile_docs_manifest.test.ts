import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildManifest, compileDocHtml, parseFrontmatter, extractTitle } from '../scripts/compile_docs_manifest.js';
import { DOCS_MANIFEST_ID, docsManifest } from '../scripts/vite/docsManifest';
import { REPOSITORY_URL } from '../src/data/repository';

const repoRoot = path.join(import.meta.dirname, '..');


describe('Metadata-Driven Frontmatter Filtering', () => {
  const tempDir = path.join(repoRoot, 'tests', 'temp_compile_test_dir');

  beforeAll(() => {
    // Set up test directory and mockup files
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    fs.mkdirSync(tempDir, { recursive: true });

    // 1. Standard public document with no frontmatter
    fs.writeFileSync(
      path.join(tempDir, 'public-doc.md'),
      `# Public Document\n\nThis is a standard public document content.`,
      'utf-8'
    );

    // 2. Public document with draft: false
    fs.writeFileSync(
      path.join(tempDir, 'explicit-public-doc.md'),
      `---\ndraft: false\ntitle: "Explicit Public"\n---\n# Explicit Public Document\n\nThis is a public document.`,
      'utf-8'
    );

    // 3. Draft document with draft: true
    fs.writeFileSync(
      path.join(tempDir, 'draft-doc.md'),
      `---\ndraft: true\n---\n# Draft Document\n\nThis should be excluded.`,
      'utf-8'
    );

    // 4. Draft document with draft: "true" (quoted string)
    fs.writeFileSync(
      path.join(tempDir, 'quoted-draft-doc.md'),
      `---\ndraft: "true"\n---\n# Quoted Draft Document\n\nThis should also be excluded.`,
      'utf-8'
    );

    // 5. Draft document with draft: yes
    fs.writeFileSync(
      path.join(tempDir, 'draft-yes-doc.md'),
      `---\ndraft: yes\n---\n# Draft Yes Document\n\nThis should be excluded.`,
      'utf-8'
    );

    // 6. Draft document with draft: true # review pending
    fs.writeFileSync(
      path.join(tempDir, 'draft-comment-doc.md'),
      `---\ndraft: true # review pending\n---\n# Draft Comment Document\n\nThis should be excluded.`,
      'utf-8'
    );

    // 7. Public document with draft: no
    fs.writeFileSync(
      path.join(tempDir, 'draft-no-doc.md'),
      `---\ndraft: no\ntitle: "Draft No"\n---\n# Draft No Document\n\nThis should be included.`,
      'utf-8'
    );
  });

  afterAll(() => {
    // Clean up test directory and mockup files
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe('parseFrontmatter Unit tests', () => {
    it('should parse simple frontmatter correctly and return the body', () => {
      const input = `---\ndraft: true\ntitle: "Hello World"\n---\n# My Content`;
      const { frontmatter, body } = parseFrontmatter(input);
      expect(frontmatter.draft).toBe(true);
      expect(frontmatter.title).toBe('Hello World');
      expect(body.trim()).toBe('# My Content');
    });

    it('should return empty frontmatter and unchanged content if no frontmatter block is present', () => {
      const input = `# My Title\nSome content.`;
      const { frontmatter, body } = parseFrontmatter(input);
      expect(frontmatter).toEqual({});
      expect(body).toBe(input);
    });

    it('should parse single quoted and double quoted strings properly', () => {
      const input = `---\nsingle: 'single-quoted'\ndouble: "double-quoted"\n---\nContent`;
      const { frontmatter } = parseFrontmatter(input);
      expect(frontmatter.single).toBe('single-quoted');
      expect(frontmatter.double).toBe('double-quoted');
    });

    it('should strip trailing inline comments correctly', () => {
      const input = `---\ndraft: true # check this later\ntitle: "My Title #1" # inline comment\nauthor: 'Bob #2' # author comment\ntags: doc #\n---\nContent`;
      const { frontmatter } = parseFrontmatter(input);
      expect(frontmatter.draft).toBe(true);
      expect(frontmatter.title).toBe('My Title #1');
      expect(frontmatter.author).toBe('Bob #2');
      expect(frontmatter.tags).toBe('doc');
    });

    it('should map YAML truthy representations to boolean true for draft key', () => {
      const truthyVals = ['yes', 'YES', 'Yes', 'on', 'ON', 'On', '1', 'true', 'TRUE', 'True'];
      for (const val of truthyVals) {
        const input = `---\ndraft: ${val}\n---`;
        const { frontmatter } = parseFrontmatter(input);
        expect(frontmatter.draft).toBe(true);
      }
    });

    it('should map YAML falsy representations to boolean false for draft key', () => {
      const falsyVals = ['no', 'NO', 'No', 'off', 'OFF', 'Off', '0', 'false', 'FALSE', 'False'];
      for (const val of falsyVals) {
        const input = `---\ndraft: ${val}\n---`;
        const { frontmatter } = parseFrontmatter(input);
        expect(frontmatter.draft).toBe(false);
      }
    });

    it('should preserve non-draft metadata keys without altering their types', () => {
      const input = `---\ntitle: yes\nstatus: ON\nversion: 1\ntags: false\n---\nContent`;
      const { frontmatter } = parseFrontmatter(input);
      expect(frontmatter.title).toBe('yes');
      expect(frontmatter.status).toBe('ON');
      expect(frontmatter.version).toBe('1');
      expect(frontmatter.tags).toBe(false);
    });
  });

  describe('extractTitle Unit tests', () => {
    it('should extract title from the first heading line', () => {
      const body = `# Test Document Title\nSome body text.`;
      const title = extractTitle(body);
      expect(title).toBe('Test Document Title');
    });

    it('should return default title if no heading is present', () => {
      const body = `Some body text with no heading.`;
      const title = extractTitle(body);
      expect(title).toBe('Untitled Document');
    });
  });

  describe('Integration Compilation Pass', () => {
    it('should exclude draft documents and include public ones during compile pass', () => {
      // Execute compiling manifest pass using mockup folder
      const compiledData = buildManifest(tempDir);

      // We expect 3 documents to compile: public-doc, explicit-public-doc, draft-no-doc
      expect(compiledData).toHaveLength(3);

      const ids = compiledData.map((doc: { id: string }) => doc.id);
      expect(ids).toContain('public-doc');
      expect(ids).toContain('explicit-public-doc');
      expect(ids).toContain('draft-no-doc');
      
      expect(ids).not.toContain('draft-doc');
      expect(ids).not.toContain('quoted-draft-doc');
      expect(ids).not.toContain('draft-yes-doc');
      expect(ids).not.toContain('draft-comment-doc');

      // Verify content has frontmatter stripped for explicit-public-doc
      const explicitPub = compiledData.find((doc: { id: string }) => doc.id === 'explicit-public-doc');
      expect(explicitPub.title).toBe('Explicit Public Document');
      expect(explicitPub.html).not.toContain('draft: false');
      expect(explicitPub.html).toContain('This is a public document.');
    });
  });

  describe('Strict Opt-In and Quarantine Isolation Pass', () => {
    it('should ignore all markdown files inside a quarantine or internal folder regardless of folder casing', () => {
      const quarantineDir = path.join(tempDir, 'Quarantine');
      const internalDir = path.join(tempDir, 'Internal');
      if (!fs.existsSync(quarantineDir)) fs.mkdirSync(quarantineDir, { recursive: true });
      if (!fs.existsSync(internalDir)) fs.mkdirSync(internalDir, { recursive: true });

      fs.writeFileSync(
        path.join(quarantineDir, 'quarantined-note.md'),
        `# Internal Note\nThis should be completely ignored.`,
        'utf-8'
      );
      fs.writeFileSync(
        path.join(internalDir, 'internal-note.md'),
        `# Secret Note\nThis should also be completely ignored.`,
        'utf-8'
      );

      const compiledData = buildManifest(tempDir);
      const ids = compiledData.map((doc: { id: string }) => doc.id);
      expect(ids).not.toContain('quarantined-note');
      expect(ids).not.toContain('internal-note');
    });

    it('should resolve inter-document links case-insensitively with slugified hash fragments', () => {
      const sourceDir = path.join(tempDir, 'link_test');
      if (!fs.existsSync(sourceDir)) fs.mkdirSync(sourceDir, { recursive: true });

      fs.writeFileSync(
        path.join(sourceDir, 'TARGET_DOC.md'),
        `# Target Document\n\n## Section One\n\nTarget content.`,
        'utf-8'
      );

      fs.writeFileSync(
        path.join(sourceDir, 'REFERENCER_DOC.md'),
        `# Referencing Document\n\nSee [Target Link](target_doc.md#Section-One) for details.`,
        'utf-8'
      );

      const compiledData = buildManifest(sourceDir);
      const refDoc = compiledData.find((d: { id: string }) => d.id === 'referencer_doc');
      expect(refDoc).toBeDefined();
      expect(refDoc.html).toContain('href="#target_doc-section-one"');
    });

    it('should rewrite non-manifest relative file and directory links to canonical GitHub URLs with hash fragments preserved', () => {
      const sourceDir = path.join(tempDir, 'github_link_test');
      const subDir = path.join(sourceDir, 'nested');
      fs.mkdirSync(subDir, { recursive: true });
      fs.writeFileSync(path.join(subDir, 'note.md'), '# Note\n', 'utf-8');
      fs.writeFileSync(
        path.join(sourceDir, 'DOC.md'),
        [
          '# Relative Link Test',
          '',
          'File: [ADR](../../../docs/adr/0057-codeql-sast-scanning.md)',
          'File with hash: [ADR section](../../../docs/adr/0052-shared-core-package.md#decision)',
          'Dir: [Nested folder](./nested)',
          'Dir with hash: [Nested folder hash](./nested#readme)',
        ].join('\n'),
        'utf-8'
      );

      const compiledData = buildManifest(sourceDir);
      const doc = compiledData.find((d: { id: string }) => d.id === 'doc');
      expect(doc).toBeDefined();
      expect(doc.html).toContain(`href="${REPOSITORY_URL}/blob/main/docs/adr/0057-codeql-sast-scanning.md"`);
      expect(doc.html).toContain(`href="${REPOSITORY_URL}/blob/main/docs/adr/0052-shared-core-package.md#decision"`);
      expect(doc.html).toContain(`href="${REPOSITORY_URL}/tree/main/tests/temp_compile_test_dir/github_link_test/nested"`);
      expect(doc.html).toContain(`href="${REPOSITORY_URL}/tree/main/tests/temp_compile_test_dir/github_link_test/nested#readme"`);
    });

    it('should preserve external, scheme-prefixed, protocol-relative, and root-relative URLs and still drop dangerous schemes', () => {
      const sourceFile = path.join(tempDir, 'scheme-links.md');
      const unsafeScheme = ['java', 'script:alert(1)'].join('');
      const html = compileDocHtml(
        {
          id: 'scheme-links',
          source: sourceFile,
          content: [
            '# Scheme Links',
            '',
            '[HTTPS](https://example.com/path#frag)',
            '[HTTP](http://example.com/plain)',
            '[Mail](mailto:security@example.com)',
            '[ProtoRel](//example.com/proto)',
            '[RootRel](/security#report)',
            `[UnsafeJS](${unsafeScheme})`,
            '[UnsafeData](data:text/html,hi)',
          ].join('\n'),
        },
        []
      );

      expect(html).toContain('href="https://example.com/path#frag"');
      expect(html).toContain('href="http://example.com/plain"');
      expect(html).toContain('href="mailto:security@example.com"');
      expect(html).toContain('href="//example.com/proto"');
      expect(html).toContain('href="/security#report"');
      expect(html).not.toContain('alert(1)');
      expect(html).not.toContain('data:text/html');
      expect(html).toContain('UnsafeJS');
      expect(html).toContain('UnsafeData');
    });

    it('should throw naming doc.source and href when a relative link is missing, quarantined, or escapes repoRoot', () => {
      const sourceFile = path.join(tempDir, 'broken-links.md');
      const quarantinedFile = path.join(tempDir, 'Internal', 'secret.md');
      fs.mkdirSync(path.dirname(quarantinedFile), { recursive: true });
      fs.writeFileSync(quarantinedFile, '# Secret\n', 'utf-8');

      expect(() =>
        compileDocHtml(
          { id: 'broken', source: sourceFile, content: '# Broken\n\n[Missing](./does-not-exist.md)' },
          []
        )
      ).toThrow(/broken-links\.md.*does-not-exist\.md|does-not-exist\.md.*broken-links\.md/);

      expect(() =>
        compileDocHtml(
          { id: 'quarantined', source: sourceFile, content: '# Quarantined\n\n[Secret](./Internal/secret.md)' },
          []
        )
      ).toThrow(/broken-links\.md.*Internal\/secret\.md|Internal\/secret\.md.*broken-links\.md/);

      expect(() =>
        compileDocHtml(
          { id: 'escape', source: sourceFile, content: '# Escape\n\n[Out](../../../../../../outside.md)' },
          []
        )
      ).toThrow(/broken-links\.md.*outside\.md|outside\.md.*broken-links\.md/);
    });

    it('should leave relative links unchanged when compiling a temp fixture outside repoRoot', () => {
      const externalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-outside-repo-'));
      try {
        fs.writeFileSync(
          path.join(externalDir, 'OUTSIDE.md'),
          '# Outside Doc\n\nSee [Relative](./not-in-repo.md) for details.\n',
          'utf-8'
        );
        const compiledData = buildManifest(externalDir);
        expect(compiledData).toHaveLength(1);
        expect(compiledData[0].html).toContain('href="./not-in-repo.md"');
      } finally {
        fs.rmSync(externalDir, { recursive: true, force: true });
      }
    });

    it('should successfully parse publish-approved property', () => {
      const input = `---\npublish-approved: true\ntitle: "Approved Doc"\n---\n# Approved Document`;
      const { frontmatter } = parseFrontmatter(input);
      expect(frontmatter['publish-approved']).toBe(true);
    });
  });
});

describe('developer-audience documents (#978)', () => {
  it('omits documents marked audience: developers from the published manifest', async () => {
    const os = await import('os');
    const fsMod = await import('fs');
    const pathMod = await import('path');
    const { buildManifest: build, isDeveloperAudience } = await import('../scripts/compile_docs_manifest.js');
    const dir = fsMod.mkdtempSync(pathMod.join(os.tmpdir(), 'docs-audience-'));
    fsMod.writeFileSync(pathMod.join(dir, 'PUBLIC.md'), '---\npublish-approved: true\n---\n# Public Policy\n\nFor everyone.');
    fsMod.writeFileSync(pathMod.join(dir, 'INTERNAL.md'), '---\npublish-approved: true\naudience: developers # repo only\n---\n# Internal Guide\n\nFor contributors.');
    const manifest = build(dir);
    expect(manifest.map((d) => d.id)).toEqual(['public']);
    expect(isDeveloperAudience({ audience: 'Developers' })).toBe(true);
    expect(isDeveloperAudience({})).toBe(false);
    fsMod.rmSync(dir, { recursive: true, force: true });
  });

  it('does not publish internal developer docs on the /security page', async () => {
    const manifest = buildManifest();
    const ids = manifest.map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining(['security', 'compliance']));
    for (const internal of ['style_guide', 'ui_catalog', 'scaling']) {
      expect(ids).not.toContain(internal);
    }
  });
});

describe('virtual:docs-manifest plugin', () => {
  const plugin = docsManifest();
  const resolveId = plugin.resolveId as (id: string) => string | undefined;
  const load = plugin.load as (this: { addWatchFile: (file: string) => void }, id: string) => string | undefined;

  it('serves the compiled public docs as a module and watches their sources', () => {
    const resolved = resolveId(DOCS_MANIFEST_ID);
    expect(resolved).toBe(`\0${DOCS_MANIFEST_ID}`);
    expect(resolveId('some-other-module')).toBeUndefined();

    const watched: string[] = [];
    const code = load.call({ addWatchFile: (file) => watched.push(file) }, resolved ?? '');
    expect(code).toBe(`export default ${JSON.stringify(buildManifest())};`);
    expect(watched.map((file) => path.basename(file))).toEqual(expect.arrayContaining(['SECURITY.md', 'COMPLIANCE.md']));
    expect(load.call({ addWatchFile: () => undefined }, 'some-other-module')).toBeUndefined();
  });

  it('throws on a missing docs folder', () => {
    expect(() => buildManifest(path.join(repoRoot, 'tests', 'no-such-docs-dir'))).toThrow(/does not exist/);
  });
});
