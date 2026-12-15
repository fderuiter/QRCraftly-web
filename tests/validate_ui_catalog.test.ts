import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execBinary } from './utils/execHelper';
import {
  validateCatalog,
  checkLineage,
  parseGitStatus,
  parseGitDiffNul,
  parseArgs,
  decodeGitPath,
  runValidator,
} from '../scripts/validate_ui_catalog.js';

const tempTestDir = path.join(import.meta.dirname, 'temp_validate_catalog_test');

describe('UI Catalog Validator and Lineage Sync Checks', () => {
  const mockUiDir = path.join(tempTestDir, 'ui');
  const mockCatalogPath = path.join(tempTestDir, 'UI_CATALOG.md');

  beforeAll(() => {
    fs.mkdirSync(tempTestDir, { recursive: true });
    fs.mkdirSync(mockUiDir, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(tempTestDir, { recursive: true, force: true });
  });

  describe('validateCatalog() Integrity Validation', () => {
    it('should pass validation when catalog perfectly matches disk files', () => {
      // Create mock UI component files
      fs.writeFileSync(path.join(mockUiDir, 'TestButton.tsx'), 'export const TestButton = () => <button />;');
      fs.writeFileSync(path.join(mockUiDir, 'TestButton.test.tsx'), '// test');
      fs.writeFileSync(path.join(mockUiDir, 'NoTestComp.tsx'), 'export const NoTestComp = () => <div />;');

      // Create a perfect mock catalog
      const mockCatalogContent = `
# UI Catalog
## 1. Core Shared UI Elements (\`src/components/ui/\`)
- **TestButton** (\`TestButton.tsx\` / \`TestButton.test.tsx\`): A fully accessible test button component with various states.
- **NoTestComp** (\`NoTestComp.tsx\`): Minimal container component designed without a test.
`;
      fs.writeFileSync(mockCatalogPath, mockCatalogContent);

      const errors = validateCatalog(mockUiDir, mockCatalogPath);
      expect(errors).toHaveLength(0);
    });

    it('should fail validation when a UI component file is missing from catalog', () => {
      fs.writeFileSync(path.join(mockUiDir, 'MissingComp.tsx'), 'export const MissingComp = () => <div />;');

      const errors = validateCatalog(mockUiDir, mockCatalogPath);
      expect(errors).toContain("UI component 'MissingComp.tsx' is missing from the catalog (UI_CATALOG.md).");

      // Clean up
      fs.unlinkSync(path.join(mockUiDir, 'MissingComp.tsx'));
    });

    it('should fail validation when a companion test file exists on disk but is not in catalog entry', () => {
      // Add a test file for NoTestComp.tsx
      fs.writeFileSync(path.join(mockUiDir, 'NoTestComp.test.tsx'), '// test');

      const errors = validateCatalog(mockUiDir, mockCatalogPath);
      expect(errors).toContain("UI component 'NoTestComp.tsx' has a companion test file 'NoTestComp.test.tsx' on disk, but it is not referenced in the catalog entry.");

      // Clean up
      fs.unlinkSync(path.join(mockUiDir, 'NoTestComp.test.tsx'));
    });

    it('should fail validation when catalog entry has an insufficient functional description', () => {
      // Rewrite catalog with too short description (less than 10 characters)
      const badCatalogContent = `
# UI Catalog
- **TestButton** (\`TestButton.tsx\` / \`TestButton.test.tsx\`): Short.
- **NoTestComp** (\`NoTestComp.tsx\`): Minimal container component designed without a test.
`;
      fs.writeFileSync(mockCatalogPath, badCatalogContent);

      const errors = validateCatalog(mockUiDir, mockCatalogPath);
      expect(errors).toContain("UI component 'TestButton.tsx' has an insufficient or missing functional description (must be at least 10 characters).");
    });

    it('should fail validation when catalog entry has invalid format without "):" delimiter', () => {
      const badCatalogContent = `
# UI Catalog
- **TestButton** (\`TestButton.tsx\` / \`TestButton.test.tsx\`) lacks colon description
- **NoTestComp** (\`NoTestComp.tsx\`): Minimal container component designed without a test.
`;
      fs.writeFileSync(mockCatalogPath, badCatalogContent);

      const errors = validateCatalog(mockUiDir, mockCatalogPath);
      expect(errors).toContain("UI component 'TestButton.tsx' catalog entry is missing or incorrectly formatted (expected '):' before description).");
    });

    it('should support validating multiple tracked directories', () => {
      const mockUiDir2 = path.join(tempTestDir, 'ui_test');
      const mockInputsDir = path.join(tempTestDir, 'inputs_test');
      fs.mkdirSync(mockUiDir2, { recursive: true });
      fs.mkdirSync(mockInputsDir, { recursive: true });

      fs.writeFileSync(path.join(mockUiDir2, 'TestButton.tsx'), 'export const TestButton = () => <button />;');
      fs.writeFileSync(path.join(mockInputsDir, 'TestInput.tsx'), 'export const TestInput = () => <input />;');

      const mockCatalogContent = `
# UI Catalog
- **TestButton** (\`TestButton.tsx\`): A button description.
- **TestInput** (\`TestInput.tsx\`): An input description.
`;
      const customCatalogPath = path.join(tempTestDir, 'CUSTOM_CATALOG.md');
      fs.writeFileSync(customCatalogPath, mockCatalogContent);

      const errors = validateCatalog([mockUiDir2, mockInputsDir], customCatalogPath);
      expect(errors).toHaveLength(0);

      // Clean up
      fs.rmSync(mockUiDir2, { recursive: true, force: true });
      fs.rmSync(mockInputsDir, { recursive: true, force: true });
      fs.unlinkSync(customCatalogPath);
    });

    it('should fail validation when a documented source file does not exist on disk', () => {
      const mockUiDirNew = path.join(tempTestDir, 'ui_not_exist_test');
      fs.mkdirSync(mockUiDirNew, { recursive: true });

      const mockCatalogContent = `
# UI Catalog
## 1. Core Shared UI Elements (\`src/components/ui/\`)
- **MissingSource** (\`MissingSource.tsx\`): This source component does not exist.
`;
      const customCatalogPath = path.join(tempTestDir, 'MISSING_SOURCE_CATALOG.md');
      fs.writeFileSync(customCatalogPath, mockCatalogContent);

      const errors = validateCatalog(mockUiDirNew, customCatalogPath);
      expect(errors).toContain("Documented source file 'MissingSource.tsx' does not exist on disk.");

      // Clean up
      fs.rmSync(mockUiDirNew, { recursive: true, force: true });
      fs.unlinkSync(customCatalogPath);
    });

    it('should fail validation when a documented test file does not exist in the same folder as its source component', () => {
      const mockUiDirNew = path.join(tempTestDir, 'ui_test_file_not_exist');
      fs.mkdirSync(mockUiDirNew, { recursive: true });
      fs.writeFileSync(path.join(mockUiDirNew, 'MyComp.tsx'), 'export const MyComp = () => <div />;');

      const mockCatalogContent = `
# UI Catalog
## 1. Core Shared UI Elements (\`src/components/ui/\`)
- **MyComp** (\`MyComp.tsx\` / \`MyComp.test.tsx\`): A component whose test file is missing.
`;
      const customCatalogPath = path.join(tempTestDir, 'MISSING_TEST_CATALOG.md');
      fs.writeFileSync(customCatalogPath, mockCatalogContent);

      const errors = validateCatalog(mockUiDirNew, customCatalogPath);
      expect(errors).toContain("Documented test file 'MyComp.test.tsx' does not exist in the same folder as its source component.");

      // Clean up
      fs.rmSync(mockUiDirNew, { recursive: true, force: true });
      fs.unlinkSync(customCatalogPath);
    });

    it('should fail validation if a component exists on disk but is listed under the wrong section heading in the catalog', () => {
      const mockUiDir1 = path.join(tempTestDir, 'ui_wrong_heading_test');
      const mockUiDir2 = path.join(tempTestDir, 'inputs_wrong_heading_test');
      fs.mkdirSync(mockUiDir1, { recursive: true });
      fs.mkdirSync(mockUiDir2, { recursive: true });

      // Put Accordion.tsx in ui_wrong_heading_test (so it's under ui)
      fs.writeFileSync(path.join(mockUiDir1, 'Accordion.tsx'), 'export const Accordion = () => <div />;');

      // Catalog lists Accordion.tsx under Inputs instead of UI
      const mockCatalogContent = `
# UI Catalog
## 1. Core Shared UI Elements (\`src/components/ui/\`)
- **Placeholder** (\`Placeholder.tsx\`): A generic placeholder description.

## 2. QR Input Form Panel Components (\`src/components/inputs/\`)
- **Accordion** (\`Accordion.tsx\`): Accordion component wrongly placed under inputs.
`;
      const customCatalogPath = path.join(tempTestDir, 'WRONG_HEADING_CATALOG.md');
      fs.writeFileSync(customCatalogPath, mockCatalogContent);

      const errors = validateCatalog([mockUiDir1, mockUiDir2], customCatalogPath);
      expect(errors.some(err => err.includes("wrong section heading") || err.includes("listed under the wrong section"))).toBe(true);

      // Clean up
      fs.rmSync(mockUiDir1, { recursive: true, force: true });
      fs.rmSync(mockUiDir2, { recursive: true, force: true });
      fs.unlinkSync(customCatalogPath);
    });
  });

  describe('shared src/components scope', () => {
    it('validates the real catalog, including shared components directly under src/components', () => {
      expect(validateCatalog()).toEqual([]);
    });

    it('maps a section to a directory by the exact backticked path in its heading', () => {
      const root = path.join(tempTestDir, 'scope');
      const componentsDir = path.join(root, 'src', 'components');
      const uiDir = path.join(componentsDir, 'ui');
      fs.mkdirSync(uiDir, { recursive: true });
      fs.writeFileSync(path.join(uiDir, 'Primitive.tsx'), 'export const Primitive = () => null;');
      fs.writeFileSync(path.join(componentsDir, 'Feature.tsx'), 'export const Feature = () => null;');
      const catalog = path.join(root, 'UI_CATALOG.md');
      fs.writeFileSync(catalog, [
        '# Catalog',
        '## 1. Core Shared UI Elements (`' + path.relative(path.join(import.meta.dirname, '..'), uiDir).split(path.sep).join('/') + '/`)',
        '- **Primitive** (`Primitive.tsx`): A primitive used by every feature component.',
        '## 4. Shared Feature Components (`' + path.relative(path.join(import.meta.dirname, '..'), componentsDir).split(path.sep).join('/') + '/`)',
        '- **Feature** (`Feature.tsx`): A shared feature component used by several routes.',
        '',
      ].join('\n'));

      expect(validateCatalog([uiDir, componentsDir], catalog)).toEqual([]);

      // A shared component that is not registered is reported.
      fs.writeFileSync(path.join(componentsDir, 'Unlisted.tsx'), 'export const Unlisted = () => null;');
      expect(validateCatalog([uiDir, componentsDir], catalog)).toContain("UI component 'Unlisted.tsx' is missing from the catalog (UI_CATALOG.md).");
    });

    it('does not attribute a section for an untracked subdirectory to its tracked parent', () => {
      const root = path.join(tempTestDir, 'nested');
      const componentsDir = path.join(root, 'src', 'components');
      fs.mkdirSync(path.join(componentsDir, 'arcade'), { recursive: true });
      fs.writeFileSync(path.join(componentsDir, 'Feature.tsx'), 'export const Feature = () => null;');
      fs.writeFileSync(path.join(componentsDir, 'arcade', 'Cockpit.tsx'), 'export const Cockpit = () => null;');
      const rel = path.relative(path.join(import.meta.dirname, '..'), componentsDir).split(path.sep).join('/');
      const catalog = path.join(root, 'UI_CATALOG.md');
      fs.writeFileSync(catalog, [
        '# Catalog',
        '## 3a. Arcade Components (`' + rel + '/arcade/`)',
        '- **Cockpit** (`Cockpit.tsx`): Arcade layout documented in its own untracked section.',
        '## 4. Shared Feature Components (`' + rel + '/`)',
        '- **Feature** (`Feature.tsx`): A shared feature component used by several routes.',
        '',
      ].join('\n'));

      expect(validateCatalog([componentsDir], catalog)).toEqual([]);
    });

    it('does not force a catalog edit for behaviour-only edits to shared or already-registered components', () => {
      expect(checkLineage(new Set(['src/components/QRTool.tsx']))).toEqual([]);
      expect(checkLineage(new Set(['src/components/ui/Button.tsx']))).toEqual([]);
      expect(checkLineage(new Set(['src/components/ui/UnregisteredComp.tsx']))).toHaveLength(1);
    });
  });

  describe('checkLineage() Git History Checks', () => {
    it('should pass validation for in-place edits to already-registered UI component and test files without modifying the catalog', () => {
      expect(checkLineage(new Set(['src/components/ui/Accordion.tsx']))).toEqual([]);
      expect(checkLineage(new Set(['src/components/ui/Accordion.test.tsx']))).toEqual([]);
      expect(checkLineage(new Set(['src/components/inputs/TextInput.tsx']))).toEqual([]);
      expect(checkLineage(new Set(['src/components/style-controls/BorderControls.tsx']))).toEqual([]);
    });

    it('should fail validation when an unregistered UI component file is modified without the catalog file', () => {
      const modified = new Set(['src/components/ui/NewAccordion.tsx']);
      const missing = checkLineage(modified);

      expect(missing).toHaveLength(1);
      expect(missing[0]).toEqual({
        codeFile: 'src/components/ui/NewAccordion.tsx',
        catalogFile: 'docs/public/UI_CATALOG.md'
      });
    });

    it('should fail validation when an unreferenced UI component companion test file is modified without the catalog file', () => {
      const modified = new Set(['src/components/ui/NewAccordion.test.tsx']);
      const missing = checkLineage(modified);

      expect(missing).toHaveLength(1);
      expect(missing[0]).toEqual({
        codeFile: 'src/components/ui/NewAccordion.test.tsx',
        catalogFile: 'docs/public/UI_CATALOG.md'
      });
    });

    it('should fail validation when an unregistered inputs component file is modified without the catalog file', () => {
      const modified = new Set(['src/components/inputs/NewTextInput.tsx']);
      const missing = checkLineage(modified);

      expect(missing).toHaveLength(1);
      expect(missing[0]).toEqual({
        codeFile: 'src/components/inputs/NewTextInput.tsx',
        catalogFile: 'docs/public/UI_CATALOG.md'
      });
    });

    it('should fail validation when an unregistered style-controls component file is modified without the catalog file', () => {
      const modified = new Set(['src/components/style-controls/NewBorderControls.tsx']);
      const missing = checkLineage(modified);

      expect(missing).toHaveLength(1);
      expect(missing[0]).toEqual({
        codeFile: 'src/components/style-controls/NewBorderControls.tsx',
        catalogFile: 'docs/public/UI_CATALOG.md'
      });
    });

    it('should pass validation when both an unregistered UI component file and the catalog file are modified together', () => {
      const modified = new Set(['src/components/ui/NewAccordion.tsx', 'docs/public/UI_CATALOG.md']);
      const missing = checkLineage(modified);

      expect(missing).toHaveLength(0);
    });

    it('should pass validation when no UI component files are modified', () => {
      const modified = new Set(['src/utils/colorUtils.ts', 'src/components/inputs/README.md']);
      const missing = checkLineage(modified);

      expect(missing).toHaveLength(0);
    });

    it('should ignore non-component/utility scripts in src/components/ui/', () => {
      const modified = new Set(['src/components/ui/styles.ts']);
      const missing = checkLineage(modified);

      expect(missing).toHaveLength(0);
    });
  });

  describe('Git Status Output and Argument Parsing', () => {
    it('should parse git status porcelain output correctly', () => {
      const mockStdout = ` M src/components/ui/Button.tsx\n?? src/components/ui/NewComp.tsx\n R  old.tsx -> src/components/ui/Renamed.tsx`;
      const parsed = parseGitStatus(mockStdout);

      expect(parsed.has('src/components/ui/Button.tsx')).toBe(true);
      expect(parsed.has('src/components/ui/NewComp.tsx')).toBe(true);
      expect(parsed.has('src/components/ui/Renamed.tsx')).toBe(true);
    });

    it('should parse command-line arguments and filter non-existing or space-separated files correctly', () => {
      const args = ['--verbose', 'src/components/ui/Button.tsx', 'docs/public/UI_CATALOG.md'];
      const parsed = parseArgs(args);

      expect(parsed).toContain('src/components/ui/Button.tsx');
      expect(parsed).toContain('docs/public/UI_CATALOG.md');
    });

    it('should decode octal escape sequences in git path decoding', () => {
      const encoded = '"src/components/ui/sh\\303\\251.tsx"';
      const decoded = decodeGitPath(encoded);
      expect(decoded).toBe('src/components/ui/shé.tsx');
    });

    it('should parse NUL-delimited staged output with spaces, non-ASCII characters, and Windows separators', () => {
      const parsed = parseGitDiffNul('src\\components\\ui\\Button.tsx\0src/components/ui/my file é.tsx\0');
      expect(parsed.has('src/components/ui/Button.tsx')).toBe(true);
      expect(parsed.has('src/components/ui/my file é.tsx')).toBe(true);
      expect(parseGitDiffNul('').size).toBe(0);
    });
  });

  describe('--staged index mode in runValidator()', () => {
    const inheritedGitEnv = Object.keys(process.env).filter((key) => key.startsWith('GIT_'));
    const savedGitEnv = new Map(inheritedGitEnv.map((key) => [key, process.env[key]]));
    let tmpDir: string;

    beforeAll(() => {
      for (const key of inheritedGitEnv) delete process.env[key];
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-catalog-staged-'));
    });

    afterAll(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      for (const [key, value] of savedGitEnv) process.env[key] = value;
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    function createTempRepo() {
      const repo = fs.mkdtempSync(path.join(tmpDir, 'repo-'));
      const git = (...args: string[]) => execBinary('git', args, { cwd: repo, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      git('init', '--quiet');
      git('config', 'user.email', 'test@example.com');
      git('config', 'user.name', 'Test');
      git('config', 'commit.gpgsign', 'false');
      git('config', 'core.autocrlf', 'false');

      const uiDir = path.join(repo, 'src', 'components', 'ui');
      const catalogPath = path.join(repo, 'docs', 'public', 'UI_CATALOG.md');
      fs.mkdirSync(uiDir, { recursive: true });
      fs.mkdirSync(path.dirname(catalogPath), { recursive: true });
      fs.mkdirSync(path.join(repo, 'src', 'utils'), { recursive: true });

      fs.writeFileSync(path.join(uiDir, 'Button.tsx'), 'export const Button = () => null;\n', 'utf8');
      fs.writeFileSync(path.join(uiDir, 'Button.test.tsx'), '// button test\n', 'utf8');
      fs.writeFileSync(path.join(uiDir, 'OldWidget.tsx'), 'export const OldWidget = () => null;\n', 'utf8');
      fs.writeFileSync(
        catalogPath,
        [
          '# UI Catalog',
          '## 1. Core Shared UI Elements (`src/components/ui/`)',
          '- **Button** (`Button.tsx` / `Button.test.tsx`): A reusable button primitive component.',
          '- **OldWidget** (`OldWidget.tsx`): A legacy widget component pending removal.',
          '',
        ].join('\n'),
        'utf8'
      );
      fs.writeFileSync(path.join(repo, 'src', 'utils', 'format.ts'), 'export const format = () => "";\n', 'utf8');
      git('add', '-A');
      git('commit', '--quiet', '-m', 'init');
      return { repo, uiDir, catalogPath, git };
    }

    it('passes when an already-registered UI component or its companion test is edited in place without staging UI_CATALOG.md', () => {
      const { repo, uiDir, catalogPath, git } = createTempRepo();
      fs.writeFileSync(path.join(uiDir, 'Button.tsx'), 'export const Button = () => <button />;\n', 'utf8');
      fs.writeFileSync(path.join(uiDir, 'Button.test.tsx'), '// updated button test\n', 'utf8');
      git('add', 'src/components/ui/Button.tsx', 'src/components/ui/Button.test.tsx');

      let exitCode: number | null = null;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});
      runValidator({
        env: {},
        argv: ['node', 'scripts/validate_ui_catalog.js', '--staged'],
        repoRoot: repo,
        uiDir,
        catalogPath,
        exit: (code) => { exitCode = code ?? 0; },
      });
      expect(exitCode).toBeNull();
    });

    it('fails with exit code 1 and docs:sync hint when a new unregistered component or unreferenced test is staged', () => {
      const { repo, uiDir, catalogPath, git } = createTempRepo();
      fs.writeFileSync(path.join(uiDir, 'NewBadge.tsx'), 'export const NewBadge = () => <span />;\n', 'utf8');
      git('add', 'src/components/ui/NewBadge.tsx');

      const errors: string[] = [];
      let exitCode: number | null = null;
      vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.join(' ')));
      vi.spyOn(console, 'log').mockImplementation(() => {});
      runValidator({
        env: {},
        argv: ['node', 'scripts/validate_ui_catalog.js', '--staged'],
        repoRoot: repo,
        uiDir,
        catalogPath,
        exit: (code) => { exitCode = code ?? 0; },
      });
      expect(exitCode).toBe(1);
      expect(errors.some((line) => line.includes("NewBadge.tsx") && line.includes('missing from the catalog'))).toBe(true);
      expect(errors.some((line) => line.includes('pnpm run docs:sync'))).toBe(true);
    });

    it('fails with exit code 1 when a UI component is staged for deletion without UI_CATALOG.md staged', () => {
      const { repo, uiDir, catalogPath, git } = createTempRepo();
      git('rm', '--quiet', 'src/components/ui/OldWidget.tsx');
      // Update UI_CATALOG.md on disk so validateCatalog() passes, but leave it unstaged.
      fs.writeFileSync(
        catalogPath,
        [
          '# UI Catalog',
          '## 1. Core Shared UI Elements (`src/components/ui/`)',
          '- **Button** (`Button.tsx`): A reusable button primitive component.',
          '',
        ].join('\n'),
        'utf8'
      );

      let exitCode: number | null = null;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});
      runValidator({
        env: {},
        argv: ['node', 'scripts/validate_ui_catalog.js', '--staged'],
        repoRoot: repo,
        uiDir,
        catalogPath,
        exit: (code) => { exitCode = code ?? 0; },
      });
      expect(exitCode).toBe(1);
    });

    it('exits 0 when a tracked UI component has only unstaged edits and an unrelated file is staged', () => {
      const { repo, uiDir, catalogPath, git } = createTempRepo();
      fs.writeFileSync(path.join(uiDir, 'Button.tsx'), 'export const Button = () => <button />;\n', 'utf8');
      fs.writeFileSync(path.join(repo, 'src', 'utils', 'format.ts'), 'export const format = () => "ok";\n', 'utf8');
      git('add', 'src/utils/format.ts');

      let exitCode: number | null = null;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});
      runValidator({
        env: {},
        argv: ['node', 'scripts/validate_ui_catalog.js', '--staged'],
        repoRoot: repo,
        uiDir,
        catalogPath,
        exit: (code) => { exitCode = code ?? 0; },
      });
      expect(exitCode).toBeNull();
    });

    it('fails closed with exit code 1 and a fix hint when .git is missing or git fails in --staged mode', () => {
      const { repo, uiDir, catalogPath } = createTempRepo();

      const runWithMocks = (overrides: Parameters<typeof runValidator>[0]) => {
        const errors: string[] = [];
        let exitCode: number | null = null;
        vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.join(' ')));
        vi.spyOn(console, 'log').mockImplementation(() => {});
        runValidator({
          env: {},
          argv: ['node', 'scripts/validate_ui_catalog.js', '--staged'],
          repoRoot: repo,
          uiDir,
          catalogPath,
          exit: (code) => { exitCode = code ?? 0; },
          ...overrides,
        });
        return { exitCode, fixes: errors.filter((line) => line.startsWith('Fix:')) };
      };

      const missingGit = runWithMocks({ existsSync: (p) => !String(p).endsWith('.git') });
      expect(missingGit.exitCode).toBe(1);
      expect(missingGit.fixes).toEqual([expect.stringContaining('SKIP_GIT_VALIDATION=1')]);

      const gitFailure = runWithMocks({
        existsSync: () => true,
        execSync: () => { throw new Error('git diff --cached failed'); },
      });
      expect(gitFailure.exitCode).toBe(1);
      expect(gitFailure.fixes).toEqual([expect.stringContaining('git diff --cached --name-only')]);
    });

    it('preserves CI target-branch diff even when --staged is passed', () => {
      const { repo, uiDir, catalogPath } = createTempRepo();
      const calls: string[] = [];
      let exitCode: number | null = null;
      vi.spyOn(console, 'log').mockImplementation(() => {});
      runValidator({
        env: { CI: 'true', GITHUB_ACTIONS: 'true' },
        argv: ['node', 'scripts/validate_ui_catalog.js', '--staged'],
        repoRoot: repo,
        uiDir,
        catalogPath,
        existsSync: () => true,
        execSync: (file, args = []) => {
          calls.push(`${file} ${args.join(' ')}`);
          return 'src/components/ui/Button.tsx\ndocs/public/UI_CATALOG.md';
        },
        exit: (code) => { exitCode = code ?? 0; },
      });
      expect(calls).toEqual(['git diff --name-only origin/main...HEAD']);
      expect(exitCode).toBeNull();
    });

    it('retries after fetch and decodes escaped non-ASCII paths in CI mode', () => {
      const { repo, uiDir, catalogPath } = createTempRepo();
      const calls: string[] = [];
      let fetched = false;
      let exitCode: number | null = null;
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});

      runValidator({
        env: { CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' },
        argv: ['node', 'scripts/validate_ui_catalog.js'],
        repoRoot: repo,
        uiDir,
        catalogPath,
        existsSync: () => true,
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          calls.push(cmd);
          if (cmd === 'git diff --name-only origin/main...HEAD') {
            if (!fetched) {
              throw new Error('unknown revision or path not in the working tree');
            }
            return '"src/components/ui/caf\\303\\251.tsx"\n';
          }
          if (cmd === 'git fetch origin main:refs/remotes/origin/main') {
            fetched = true;
            return '';
          }
          throw new Error(`Unexpected command: ${cmd}`);
        },
        exit: (code) => { exitCode = code ?? 0; },
      });

      expect(fetched).toBe(true);
      expect(calls).toEqual([
        'git diff --name-only origin/main...HEAD',
        'git fetch origin main:refs/remotes/origin/main',
        'git diff --name-only origin/main...HEAD',
      ]);
      // Decoded non-ASCII UI component modified without UI_CATALOG.md triggers lineage failure
      expect(exitCode).toBe(1);
    });

    it('falls back to double-dot diff in CI and fails closed with fetch hint when all attempts fail', () => {
      const { repo, uiDir, catalogPath } = createTempRepo();
      let fetched = false;
      let doubleDotTried = false;
      let exitCode: number | null = null;
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});

      runValidator({
        env: { CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' },
        argv: ['node', 'scripts/validate_ui_catalog.js'],
        repoRoot: repo,
        uiDir,
        catalogPath,
        existsSync: () => true,
        execSync: (file, args = []) => {
          const cmd = `${file} ${args.join(' ')}`;
          if (cmd === 'git diff --name-only origin/main...HEAD') {
            throw new Error(fetched ? 'No common ancestor' : 'unknown revision');
          }
          if (cmd === 'git fetch origin main:refs/remotes/origin/main') {
            fetched = true;
            return '';
          }
          if (cmd === 'git diff --name-only origin/main..HEAD') {
            doubleDotTried = true;
            return 'src/components/ui/Button.tsx\ndocs/public/UI_CATALOG.md\n';
          }
          throw new Error(`Unexpected command: ${cmd}`);
        },
        exit: (code) => { exitCode = code ?? 0; },
      });

      expect(fetched).toBe(true);
      expect(doubleDotTried).toBe(true);
      expect(exitCode).toBeNull();

      // When fetch itself fails, fail closed with an actionable Fix: hint
      const errors: string[] = [];
      let failExitCode: number | null = null;
      vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.join(' ')));
      runValidator({
        env: { CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' },
        argv: ['node', 'scripts/validate_ui_catalog.js'],
        repoRoot: repo,
        uiDir,
        catalogPath,
        existsSync: () => true,
        execSync: () => {
          throw new Error('shallow clone failure');
        },
        exit: (code) => { failExitCode = code ?? 0; },
      });

      expect(failExitCode).toBe(1);
      expect(errors.some((line) => line.startsWith('Fix:') && line.includes('git fetch origin main'))).toBe(true);
    });
  });
});
