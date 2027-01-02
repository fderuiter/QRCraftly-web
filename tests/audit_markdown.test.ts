import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  getFilesToAudit,
  reportError,
  REMEDIATION_HINTS,
  slugify,
  checkPlaceholders,
  buildFileHeadings,
  verifyLinks,
  resetErrors,
  checkCodeSnippets,
  existsSyncCaseSensitive,
  checkPublishApproved,
  checkInlinePaths,
  auditGuidesData,
  checkIntegrationPackageCoverage,
  checkRustCrateDocCoverage,
  checkOrphanPublicDocs,
  checkWorkspaceReadmeCoverage,
  checkRepositoryDeepLinks,
  checkModuleReadmeFreshness,
  GUIDES_FILE,
} from '../scripts/audit_markdown.js';

describe('audit_markdown', () => {
  beforeEach(() => {
    resetErrors();
  });

  describe('slugify', () => {
    it('should lower case and replace spaces with hyphens', () => {
      expect(slugify('My Heading Title')).toBe('my-heading-title');
    });

    it('should strip HTML tags', () => {
      expect(slugify('Heading <span class="badge">New</span>')).toBe('heading-new');
    });

    it('should remove non-word characters except hyphens', () => {
      expect(slugify('Hello World! @2026')).toBe('hello-world-2026');
    });
  });

  describe('checkPlaceholders', () => {
    it('should detect TODO and FIXME', () => {
      expect(checkPlaceholders('test.md', 'This is a TODO item')).toBe(true);
      expect(checkPlaceholders('test.md', 'Please FIXME immediately')).toBe(true);
    });

    it('should pass when no placeholders are present', () => {
      expect(checkPlaceholders('test.md', 'This is clean text with no markers')).toBe(false);
    });
  });

  describe('buildFileHeadings', () => {
    it('should extract and slugify headings', () => {
      const content = '# Introduction\n## Installation Guide\n### API Reference';
      const headings = buildFileHeadings('test.md', content);
      expect(headings.has('introduction')).toBe(true);
      expect(headings.has('installation-guide')).toBe(true);
      expect(headings.has('api-reference')).toBe(true);
    });

    it('reports unsupported Markdown once, with the line in the file', () => {
      resetErrors();
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const content = '---\ndraft: false\n---\n# Title\n\nSubtitle\n--------\n';
        expect(buildFileHeadings('setext.md', content).size).toBe(0);
        expect(verifyLinks('setext.md', content, {})).toBe(false);
        expect(errorSpy).toHaveBeenCalledTimes(1);
        const message = String(errorSpy.mock.calls[0][0]);
        expect(message).toContain('Error in setext.md: Unsupported Markdown: setext.md:7: setext headings');
        expect(message).toContain(`Fix: ${REMEDIATION_HINTS.unsupported}`);
      } finally {
        errorSpy.mockRestore();
        resetErrors();
      }
    });
  });

  describe('verifyLinks', () => {
    let existsSpy;

    beforeEach(() => {
      existsSpy = vi.spyOn(fs, 'existsSync').mockImplementation((p) => {
        if (typeof p === 'string') {
          if (p.endsWith('missing.md')) return false;
          return true;
        }
        return false;
      });
    });

    afterEach(() => {
      existsSpy.mockRestore();
    });

    it('should ignore external links', () => {
      const content = '[Google](https://google.com) [Mail](mailto:test@example.com)';
      const fileHeadings = { 'test.md': new Set() };
      const hasLinkErrors = verifyLinks('test.md', content, fileHeadings);
      expect(hasLinkErrors).toBe(false);
    });

    it('should validate internal hash links inside the same file', () => {
      const content = '[Anchor Link](#my-anchor)';
      const fileHeadings = {
        'test.md': new Set(['my-anchor'])
      };
      
      const hasLinkErrors = verifyLinks('test.md', content, fileHeadings);
      expect(hasLinkErrors).toBe(false);
    });

    it('should flag internal hash links when anchor does not exist', () => {
      const content = '[Anchor Link](#missing-anchor)';
      const fileHeadings = {
        'test.md': new Set(['my-anchor'])
      };
      
      const hasLinkErrors = verifyLinks('test.md', content, fileHeadings);
      expect(hasLinkErrors).toBe(true);
    });

    it('should validate relative file links and check existence', () => {
      const content = '[About](../about.md)';
      const fileHeadings = {};

      const hasLinkErrors = verifyLinks('docs/test.md', content, fileHeadings);
      expect(hasLinkErrors).toBe(false);
    });

    it('should flag relative file links when file does not exist', () => {
      const content = '[About](../missing.md)';
      const fileHeadings = {};

      const hasLinkErrors = verifyLinks('docs/test.md', content, fileHeadings);
      expect(hasLinkErrors).toBe(true);
    });

    it('should block and flag any relative markdown link that resolves to a path outside the repository root', () => {
      const content = '[Malicious Link](../../../../etc/passwd)';
      const fileHeadings = {};

      const hasLinkErrors = verifyLinks('test.md', content, fileHeadings);
      expect(hasLinkErrors).toBe(true);
    });
  });

  describe('checkInlinePaths', () => {
    const realPath = path.join('src', 'packages', 'optical-scanner', 'lib', 'cameraSession.ts');
    let existsSpy;

    beforeEach(() => {
      // Only the real repository location exists on disk.
      existsSpy = vi.spyOn(fs, 'existsSync').mockImplementation(p => String(p).endsWith(realPath));
    });

    afterEach(() => {
      existsSpy.mockRestore();
    });

    it('fails when a backticked path in CONTEXT.md does not exist', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const content = 'The owner of the stream (`lib/cameraSession.ts`) stops every track.';
        expect(checkInlinePaths('CONTEXT.md', content)).toBe(true);
        const message = String(errorSpy.mock.calls[0][0]);
        expect(message).toContain("Error in CONTEXT.md: Inline path 'lib/cameraSession.ts' does not exist in the repository.");
        expect(message).toContain(`Fix: ${REMEDIATION_HINTS.inlinePath}`);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('passes when the backticked path is the corrected repository-relative path', () => {
      const content = `The owner of the stream (\`${realPath.split(path.sep).join('/')}\`) stops every track.`;
      expect(checkInlinePaths('CONTEXT.md', content)).toBe(false);
    });

    it('ignores paths inside fenced code blocks', () => {
      const content = '```text\nsee `lib/missing.ts` for details\n```\n';
      expect(checkInlinePaths('AGENTS.md', content)).toBe(false);
    });

    it('ignores globs such as src/**/*.ts', () => {
      const content = 'Run the checks on `src/**/*.ts` before committing.';
      expect(checkInlinePaths('AGENTS.md', content)).toBe(false);
    });
  });

  describe('checkCodeSnippets', () => {
    const tempFile = 'temp_test_snippets.md';

    afterEach(() => {
      if (fs.existsSync(tempFile)) {
        fs.unlinkSync(tempFile);
      }
    });

    it('should pass when code snippets compile successfully', () => {
      fs.writeFileSync(
        tempFile,
        '```ts\nconst val: number = 42;\nconsole.log(val);\n```',
        'utf-8'
      );
      const hasErrors = checkCodeSnippets([tempFile]);
      expect(hasErrors).toBe(false);
    });

    it('should fail when code snippets contain compilation errors', () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      fs.writeFileSync(
        tempFile,
        '```ts\nconst val: number = "not a number";\n```',
        'utf-8'
      );
      const hasErrors = checkCodeSnippets([tempFile]);
      expect(hasErrors).toBe(true);
      consoleSpy.mockRestore();
    });
  });

  describe('Draft-Aware Documentation Auditing', () => {
    it('should ignore TODO/FIXME in draft documents but flag them in non-draft documents', () => {
      const draftContent = `---\ndraft: true\n---\n# Draft Doc\nTODO: write this guide. FIXME later.`;
      const nonDraftContent = `---\ndraft: false\n---\n# Production Doc\nTODO: write this guide.`;
      const noFrontmatterContent = `# Production Doc\nFIXME: bug here.`;

      expect(checkPlaceholders('draft.md', draftContent)).toBe(false);
      expect(checkPlaceholders('nondraft.md', nonDraftContent)).toBe(true);
      expect(checkPlaceholders('nofromtmatter.md', noFrontmatterContent)).toBe(true);
    });

    it('should bypass syntax and compiler checks for code blocks in draft documents', () => {
      const draftFile = 'temp_draft_snippet.md';
      fs.writeFileSync(
        draftFile,
        `---\ndraft: true\n---\n\`\`\`ts\nconst badVal: number = "this is not a number";\n\`\`\``,
        'utf-8'
      );
      try {
        const hasErrors = checkCodeSnippets([draftFile]);
        expect(hasErrors).toBe(false);
      } finally {
        if (fs.existsSync(draftFile)) {
          fs.unlinkSync(draftFile);
        }
      }
    });

    it('should still validate and flag broken link targets inside draft documents', () => {
      const draftContent = `---\ndraft: true\n---\n# Draft Doc\n[Broken Target](../missing.md)`;
      const hasLinkErrors = verifyLinks('docs/draft.md', draftContent, {});
      expect(hasLinkErrors).toBe(true);
    });
  });

  describe('Quarantine and Strict Opt-In Auditing', () => {
    it('should fail validation if a public folder file lacks publish-approved metadata', () => {
      const content = `---\ntitle: "No Publish Approved"\n---\n# Some Content`;
      // Import checkPublishApproved from audit_markdown.js
      const { checkPublishApproved } = require('../scripts/audit_markdown.js');
      const hasErrors = checkPublishApproved('docs/public/test-no-approve.md', content);
      expect(hasErrors).toBe(true);
    });

    it('should pass validation if a public folder file has publish-approved: true metadata', () => {
      const content = `---\npublish-approved: true\ntitle: "Yes Publish Approved"\n---\n# Some Content`;
      const { checkPublishApproved } = require('../scripts/audit_markdown.js');
      const hasErrors = checkPublishApproved('docs/public/test-yes-approve.md', content);
      expect(hasErrors).toBe(false);
    });

    it('should pass validation for a non-public folder file even without publish-approved metadata', () => {
      const content = `# Global File`;
      const { checkPublishApproved } = require('../scripts/audit_markdown.js');
      const hasErrors = checkPublishApproved('docs/SECURITY.md', content);
      expect(hasErrors).toBe(false);
    });

    it('should completely bypass checking placeholders and return false for quarantined files', () => {
      const content = `TODO: this contains a placeholder but is quarantined.`;
      const hasPlaceholderErrors = checkPlaceholders('docs/internal/note.md', content);
      expect(hasPlaceholderErrors).toBe(false);

      const hasApproveErrors = checkPublishApproved('docs/internal/note.md', content);
      expect(hasApproveErrors).toBe(false);
    });

    it('should ignore uppercase or mixed-case quarantine folder variations', () => {
      const content = `TODO: this is a draft in uppercase quarantine folder.`;
      expect(checkPlaceholders('docs/Internal/note.md', content)).toBe(false);
      expect(checkPlaceholders('docs/QUARANTINE/note.md', content)).toBe(false);
      expect(checkPlaceholders('docs/Quarantined/note.md', content)).toBe(false);
    });
  });

  describe('existsSyncCaseSensitive & Targeted Case Safety', () => {
    it('should accurately validate exact case existence on disk', () => {
      const readmePath = path.join(process.cwd(), 'README.md');
      const lowerReadmePath = path.join(process.cwd(), 'readme.md');

      if (fs.existsSync(readmePath)) {
        expect(existsSyncCaseSensitive(readmePath)).toBe(true);
        expect(existsSyncCaseSensitive(lowerReadmePath)).toBe(false);
      }
    });

    it('should flag relative file links pointing to files with mismatched casing on disk', () => {
      // SECURITY.md exists in repo root or docs/SECURITY.md
      const secPath = path.join(process.cwd(), 'docs', 'SECURITY.md');
      if (fs.existsSync(secPath)) {
        const content = '[Security Notice](security.md)';
        const fileHeadings = {};
        const hasErrors = verifyLinks('docs/public/guide.md', content, fileHeadings);
        expect(hasErrors).toBe(true);
      }
    });

    it('should pass mixed-case heading anchor fragment links successfully', () => {
      const existsSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(true);
      try {
        const content = '[Anchor Link](#My-Mixed-Case-Heading)';
        const fileHeadings = {
          'test.md': new Set(['my-mixed-case-heading'])
        };

        const hasLinkErrors = verifyLinks('test.md', content, fileHeadings);
        expect(hasLinkErrors).toBe(false);
      } finally {
        existsSpy.mockRestore();
      }
    });
  });

  describe('audited file set', () => {
    it('covers CONTEXT.md, AGENTS.md, ADRs and agent docs as well as the public docs', () => {
      const files = getFilesToAudit();
      expect(files).toEqual(expect.arrayContaining([
        'README.md',
        'CONTEXT.md',
        'AGENTS.md',
        'crates/README.md',
        'crates/core/README.md',
        'crates/qr-encode/README.md',
        'src/packages/core/README.md',
        'src/packages/scannability/README.md',
        'docs/SECURITY.md',
        'docs/public/COMPLIANCE.md',
        'docs/public/INTEGRATION.md',
        'docs/agents/domain.md',
        'docs/adr/0001-client-side-storage-allowlist.md'
      ]));
      expect(new Set(files).size).toBe(files.length);
      for (const file of files) {
        expect(file).not.toContain('\\');
      }
    });
  });

  describe('remediation hints', () => {
    it('prints a Fix: hint with every error', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        checkPlaceholders('doc.md', 'A TODO marker');
        verifyLinks('docs/doc.md', '[x](./nope-missing.md)', {});
        verifyLinks('doc.md', '[x](#absent)', { 'doc.md': new Set(['present']) });
        const messages = errorSpy.mock.calls.map(call => String(call[0]));
        expect(messages.length).toBeGreaterThanOrEqual(3);
        for (const message of messages) {
          expect(message).toMatch(/\n {2}Fix: \S/);
        }
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('has a hint for every error kind', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const kinds: Array<keyof typeof REMEDIATION_HINTS> = [
          'missingFile', 'publishApproved', 'placeholder', 'outsideRoot',
          'brokenFile', 'brokenAnchor', 'snippet', 'unsupported', 'inlinePath',
          'unmatchedBacktick', 'dangerousUrl', 'packageCoverage', 'rustCrateCoverage',
          'orphanPublicDoc', 'moduleReadmeCoverage', 'deepLinkReadme', 'moduleReadmeFreshness'
        ];
        expect([...kinds].sort()).toEqual(Object.keys(REMEDIATION_HINTS).sort());
        for (const kind of kinds) {
          reportError('x.md', 'problem', kind);
        }
        expect(errorSpy).toHaveBeenCalledTimes(kinds.length);
        for (const call of errorSpy.mock.calls) {
          expect(String(call[0])).toContain('Fix: ');
        }
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('guides and package coverage auditing', () => {
    it('passes auditGuidesData and checkIntegrationPackageCoverage on repository files', () => {
      expect(auditGuidesData()).toBe(false);
      expect(checkIntegrationPackageCoverage()).toBe(false);
    });

    it('rejects unmatched backticks, dangerous links, and broken anchors in guides.ts while allowing public GitHub repo links', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const badGuides = `export const guides = [
          {
            slug: 'sample-guide',
            title: 'Sample',
            lead: 'Has \`unmatched backtick',
            sections: [
              {
                id: 'intro',
                heading: 'Intro',
                blocks: [
                  { type: 'p', text: 'Public [repo](https://github.com/fderuiter/QRCraftly-web) and [xss](javascript:alert(1)) and [missing](#no-such-anchor).' }
                ]
              }
            ],
            sources: [
              { label: 'Repo', url: 'https://github.com/fderuiter/QRCraftly-web', supports: 'Everything' }
            ]
          }
        ];`;

        expect(auditGuidesData(badGuides)).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain(REMEDIATION_HINTS.unmatchedBacktick);
        expect(messages).toContain(REMEDIATION_HINTS.dangerousUrl);
        expect(messages).toContain(REMEDIATION_HINTS.brokenAnchor);
        expect(messages).not.toContain('github.com/fderuiter/QRCraftly-web');
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('allows public repository links in docs/public Markdown files', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const content = '[Repository](https://github.com/fderuiter/QRCraftly-web)';
        expect(verifyLinks('docs/public/INTEGRATION.md', content, {})).toBe(false);
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('type-checks code blocks inside src/data/guides.ts', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const invalidSnippetGuides = `export const guides = [
          {
            slug: 'sample-guide',
            title: 'Sample',
            lead: 'Lead',
            sections: [
              {
                id: 'snippet',
                heading: 'Snippet',
                blocks: [
                  { type: 'code', language: 'typescript', code: 'const brokenCount: number = "wrong";' }
                ]
              }
            ],
            sources: []
          }
        ];`;

        expect(checkCodeSnippets([GUIDES_FILE], { guidesContent: invalidSnippetGuides })).toBe(true);
        expect(String(errorSpy.mock.calls[0][0])).toContain('sample-guide#snippet');
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('flags missing packages or unmarked experimental optical-modem in package coverage check', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const incompleteMd = 'Only mentions `@/packages/qr-matrix` and `@/packages/optical-modem` without marking it.';
        expect(checkIntegrationPackageCoverage({ integrationMdContent: incompleteMd })).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain(REMEDIATION_HINTS.packageCoverage);
        expect(messages).toContain("Package '@/packages/optical-modem' must be marked experimental.");
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('Rust crate documentation coverage', () => {
    const sampleCrates = [
      { name: 'qrcraftly-core', isModule: false },
      { name: 'qr-encode', isModule: true },
      { name: 'modem', isModule: true },
    ];

    it('passes checkRustCrateDocCoverage on repository files', () => {
      expect(checkRustCrateDocCoverage()).toBe(false);
    });

    it('flags a missing workspace crate in docs/RUST.md with a remediation hint', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const hasCoverageErrors = checkRustCrateDocCoverage({
          crates: sampleCrates,
          rustMdContent: 'Lists `qr-encode` and `modem`, but omits the core library.',
          securityMdContent: 'Modules: `qr-encode` and `modem`.',
          complianceMdContent: 'Modules: `qr-encode` and `modem`.',
          foundryMdContent: 'Modules: `qr-encode` and `modem`.',
          readmeContent: 'Modules: `qr-encode` and `modem`.',
        });
        expect(hasCoverageErrors).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain("Error in docs/RUST.md: Missing Rust workspace crate 'qrcraftly-core' in docs/RUST.md.");
        expect(messages).toContain(`Fix: ${REMEDIATION_HINTS.rustCrateCoverage}`);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('flags a missing cdylib WASM module in docs/SECURITY.md, docs/public/COMPLIANCE.md, docs/FOUNDRY.md, or README.md', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const hasCoverageErrors = checkRustCrateDocCoverage({
          crates: sampleCrates,
          rustMdContent: 'Crates: `qrcraftly-core`, `qr-encode`, `modem`.',
          securityMdContent: 'Modules: `qr-encode` only.',
          complianceMdContent: 'Modules: `qr-encode` only.',
          foundryMdContent: 'Modules: `modem` only.',
          // optical-modem must not satisfy the standalone `modem` module check.
          readmeContent: 'Packages: `optical-modem`. Modules: `qr-encode`.',
        });
        expect(hasCoverageErrors).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain("Error in docs/SECURITY.md: Missing WebAssembly module 'modem' in docs/SECURITY.md.");
        expect(messages).toContain("Error in docs/public/COMPLIANCE.md: Missing WebAssembly module 'modem' in docs/public/COMPLIANCE.md.");
        expect(messages).toContain("Error in docs/FOUNDRY.md: Missing WebAssembly module 'qr-encode' in docs/FOUNDRY.md.");
        expect(messages).toContain("Error in README.md: Missing WebAssembly module 'modem' in README.md.");
        expect(messages).toContain(`Fix: ${REMEDIATION_HINTS.rustCrateCoverage}`);
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('orphan public-doc guard', () => {
    it('passes checkOrphanPublicDocs on repository files', () => {
      expect(checkOrphanPublicDocs()).toBe(false);
    });

    it('fails when a publish-approved public document has no inbound link from README.md', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const hasOrphanErrors = checkOrphanPublicDocs({
          publicFiles: ['docs/public/LINKED.md', 'docs/public/ORPHAN.md'],
          readmeContent: '# Readme\n\nSee [Linked](docs/public/LINKED.md).\n',
          readPublicFile: () => '---\npublish-approved: true\n---\n# Public Doc\n',
        });
        expect(hasOrphanErrors).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain("Error in docs/public/ORPHAN.md: Public document 'docs/public/ORPHAN.md' has 'publish-approved: true' but no inbound link from README.md.");
        expect(messages).toContain(`Fix: ${REMEDIATION_HINTS.orphanPublicDoc}`);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('ignores docs/public files without publish-approved: true', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const hasOrphanErrors = checkOrphanPublicDocs({
          publicFiles: ['docs/public/UNAPPROVED.md'],
          readmeContent: '# Readme\n',
          readPublicFile: () => '---\ndraft: true\n---\n# Draft\n',
        });
        expect(hasOrphanErrors).toBe(false);
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('workspace module README coverage, deep-link, and freshness guards', () => {
    it('passes checkWorkspaceReadmeCoverage, checkRepositoryDeepLinks, and checkModuleReadmeFreshness on repository files', () => {
      expect(checkWorkspaceReadmeCoverage()).toBe(false);
      expect(checkRepositoryDeepLinks()).toBe(false);
      expect(checkModuleReadmeFreshness()).toBe(false);
    });

    it('fails checkWorkspaceReadmeCoverage when a crate or package lacks a non-empty README.md', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const hasCoverageErrors = checkWorkspaceReadmeCoverage({
          crateMembers: ['qr-encode', 'missing-crate'],
          packages: ['qr-matrix', 'empty-pkg'],
          exists: (relPath) => relPath !== 'crates/missing-crate/README.md',
          readFile: (relPath) => (relPath === 'src/packages/empty-pkg/README.md' ? '   \n' : '# Documented\n'),
        });
        expect(hasCoverageErrors).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain("Rust workspace crate 'missing-crate' is missing a non-empty 'crates/missing-crate/README.md'.");
        expect(messages).toContain("TypeScript package 'empty-pkg' is missing a non-empty 'src/packages/empty-pkg/README.md'.");
        expect(messages).toContain(`Fix: ${REMEDIATION_HINTS.moduleReadmeCoverage}`);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('fails checkRepositoryDeepLinks when subpath or getRepositoryTreeUrl targets an undocumented directory', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const virtualSources: Record<string, string> = {
          'src/pages/demo/+Page.tsx': [
            "import { getRepositoryTreeUrl } from '@/data/repository';",
            "const OK = getRepositoryTreeUrl('crates/qr-encode');",
            "const BAD = getRepositoryTreeUrl('crates/undocumented');",
            "const ENTRY = { subpath: 'src/packages/missing-readme' };",
          ].join('\n'),
          'crates/qr-encode/README.md': '# qr-encode\n',
        };
        const hasLinkErrors = checkRepositoryDeepLinks({
          files: ['src/pages/demo/+Page.tsx'],
          exists: (relPath) => relPath in virtualSources,
          readFile: (relPath) => virtualSources[relPath] ?? '',
        });
        expect(hasLinkErrors).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain("getRepositoryTreeUrl('crates/undocumented')");
        expect(messages).toContain("subpath: 'src/packages/missing-readme'");
        expect(messages).not.toContain('crates/qr-encode');
        expect(messages).toContain(`Fix: ${REMEDIATION_HINTS.deepLinkReadme}`);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('validates blob deep links directly against the target file in checkRepositoryDeepLinks', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const virtualSources: Record<string, string> = {
          'src/data/guides.ts': [
            "import { getRepositoryBlobUrl } from '@/data/repository';",
            "const OK_FILE = { subpath: 'docs/PLEDGE.md', kind: 'blob' };",
            "const BAD_FILE = { subpath: 'docs/MISSING.md', kind: 'blob' };",
            "const OK_CALL = getRepositoryBlobUrl('docs/PLEDGE.md');",
            "const BAD_CALL = getRepositoryBlobUrl('docs/EMPTY.md');",
          ].join('\n'),
          'docs/PLEDGE.md': '# Pledge\n',
          'docs/EMPTY.md': '   \n',
        };
        const hasLinkErrors = checkRepositoryDeepLinks({
          files: ['src/data/guides.ts'],
          exists: (relPath) => relPath in virtualSources,
          readFile: (relPath) => virtualSources[relPath] ?? '',
        });
        expect(hasLinkErrors).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain("subpath: 'docs/MISSING.md'");
        expect(messages).toContain("getRepositoryBlobUrl('docs/EMPTY.md')");
        expect(messages).not.toContain('docs/PLEDGE.md');
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('fails checkModuleReadmeFreshness when a package omits a root .ts entry point or a crate omits its member name', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const docs: Record<string, string> = {
          'src/packages/sample/README.md': '# sample\n\n- `index.ts`: main entry.\n',
          'crates/sample-crate/README.md': '# Wrong Title\n\nNo member token here.\n',
        };
        const hasFreshnessErrors = checkModuleReadmeFreshness({
          packages: ['sample'],
          packageEntryPoints: new Map([['sample', ['index.ts', 'client.ts']]]),
          crateMembers: ['sample-crate'],
          exists: (relPath) => relPath in docs,
          readFile: (relPath) => docs[relPath] ?? '',
        });
        expect(hasFreshnessErrors).toBe(true);
        const messages = errorSpy.mock.calls.map(call => String(call[0])).join('\n');
        expect(messages).toContain("does not mention root entry point 'client.ts'");
        expect(messages).toContain("does not mention its crates/Cargo.toml member name 'sample-crate'");
        expect(messages).toContain(`Fix: ${REMEDIATION_HINTS.moduleReadmeFreshness}`);
      } finally {
        errorSpy.mockRestore();
      }
    });
  });
});
