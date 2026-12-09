import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { syncUICatalog } from './sync_docs.js';
import {
  decodeGitPath,
  parseGitStatus,
  parseGitDiffNul,
  parseArgs,
  resolveChangedFiles,
} from './utils/gitChanges.js';

export { decodeGitPath, parseGitStatus, parseGitDiffNul, parseArgs };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.join(__dirname, '..');

const DEFAULT_UI_DIR = path.join(repoRoot, 'src/components/ui');
const DEFAULT_CATALOG_PATH = path.join(repoRoot, 'docs/public/UI_CATALOG.md');

const TRACKED_DIRS = [
  'src/components/ui',
  'src/components/inputs',
  'src/components/style-controls',
  // Shared feature components directly under src/components (not recursive).
  'src/components'
];

/**
 * Directories whose component edits must be accompanied by a catalog edit in the same change set.
 * Shared feature components under src/components are validated for registration (validateCatalog)
 * but, because they change often for behaviour-only reasons, edits to them do not force a catalog edit.
 */
const LINEAGE_DIRS = [
  'src/components/ui',
  'src/components/inputs',
  'src/components/style-controls'
];

/**
 * Validates that all user-facing UI components (.tsx files in src/components/ui/, src/components/inputs/,
 * src/components/style-controls/ and the shared components directly under src/components/)
 * are documented in docs/public/UI_CATALOG.md with correct file references and descriptions.
 * 
 * @param {string|string[]} uiDir Absolute path(s) to the UI directory
 * @param {string} catalogPath Absolute path to the UI_CATALOG.md file
 * @returns {string[]} List of validation error messages
 */
export function validateCatalog(uiDir = DEFAULT_UI_DIR, catalogPath = DEFAULT_CATALOG_PATH) {
  const errors = [];

  if (!fs.existsSync(catalogPath)) {
    errors.push(`Catalog file does not exist: ${catalogPath}`);
    return errors;
  }

  let directories = [];
  if (uiDir === DEFAULT_UI_DIR) {
    directories = TRACKED_DIRS.map(dir => path.join(repoRoot, dir));
  } else if (Array.isArray(uiDir)) {
    directories = uiDir;
  } else {
    directories = [uiDir];
  }

  // Read the catalog file
  const catalogContent = fs.readFileSync(catalogPath, 'utf8');
  const catalogLines = catalogContent.split(/\r?\n/);

  // Helper: Find directory for heading line
  function findDirForHeading(headingLine, dirs, root) {
    const cleanHeading = headingLine.replace(/\\/g, '/').toLowerCase();

    // Exact match: a backticked directory path in the heading, e.g. (`src/components/ui/`).
    const backtickedPaths = Array.from(cleanHeading.matchAll(/`([^`]+)`/g), m => m[1].replace(/\/+$/, ''));
    for (const candidate of backtickedPaths) {
      const exact = dirs.find(d => path.relative(root, d).replace(/\\/g, '/').toLowerCase() === candidate);
      if (exact) {
        return exact;
      }
    }
    // A heading that names an untracked subdirectory of a tracked directory (e.g. `src/components/arcade/`)
    // documents that subdirectory, not its tracked parent, so it must not fall through to a looser match.
    const trackedPaths = dirs.map(d => path.relative(root, d).replace(/\\/g, '/').toLowerCase());
    if (backtickedPaths.some(candidate => trackedPaths.some(tracked => tracked && candidate.startsWith(`${tracked}/`)))) {
      return null;
    }
    
    // List of key segments we want to check
    const segments = ['style-controls', 'inputs', 'ui'];

    for (const segment of segments) {
      if (cleanHeading.includes(segment)) {
        // Find a directory that contains this segment in its base name or path
        const matched = dirs.find(d => {
          const norm = d.replace(/\\/g, '/').toLowerCase();
          return norm.includes(segment);
        });
        if (matched) {
          return matched;
        }
      }
    }

    // Fallback 1: Try relative path match (case-insensitive)
    for (const d of dirs) {
      const relativePath = path.relative(root, d).replace(/\\/g, '/').toLowerCase();
      if (relativePath && cleanHeading.includes(relativePath)) {
        return d;
      }
    }

    // Fallback 2: Try exact base name match as whole word or path component (case-insensitive)
    for (const d of dirs) {
      const baseName = path.basename(d).toLowerCase();
      const escapedBaseName = baseName.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
      const regex = new RegExp(`(?:\\b|\\/|\\\\)${escapedBaseName}(?:\\b|\\/|\\\\)`);
      if (regex.test(cleanHeading)) {
        return d;
      }
    }

    // Fallback 3: If only one directory, and heading looks like a component section, return it
    if (dirs.length === 1 && (cleanHeading.includes('component') || cleanHeading.includes('src/'))) {
      return dirs[0];
    }

    return null;
  }

  // Parse the catalog into structured sections
  const sections = [];
  let currentSection = {
    headingLine: '',
    headingName: 'Root',
    dir: null,
    lines: []
  };

  for (const line of catalogLines) {
    if (line.startsWith('##')) {
      if (currentSection.lines.length > 0 || currentSection.headingLine) {
        sections.push(currentSection);
      }
      const headingName = line.replace(/^#+\s+/, '').trim();
      const matchedDir = findDirForHeading(line, directories, repoRoot);
      currentSection = {
        headingLine: line,
        headingName,
        dir: matchedDir,
        lines: []
      };
    } else {
      currentSection.lines.push(line);
    }
  }
  if (currentSection.lines.length > 0 || currentSection.headingLine) {
    sections.push(currentSection);
  }

  // Helper: Find if a file exists in any of the tracked directories
  function findFileInDirectories(filename, dirs) {
    for (const d of dirs) {
      if (fs.existsSync(path.join(d, filename))) {
        return d;
      }
    }
    return null;
  }

  // Helper: Extract all filenames ending in .tsx from a line
  function extractFileNames(line) {
    const regex = /`([^`]+)`/g;
    const files = [];
    let match;
    while ((match = regex.exec(line)) !== null) {
      const val = match[1].trim();
      if (val.endsWith('.tsx')) {
        files.push(val);
      }
    }
    return files;
  }

  // Pass 1: Catalog -> Disk (Reverse Check)
  for (const section of sections) {
    if (section.dir) {
      if (!fs.existsSync(section.dir)) {
        errors.push(`UI directory does not exist: ${section.dir}`);
        continue;
      }

      for (const line of section.lines) {
        const referencedFiles = extractFileNames(line);
        for (const file of referencedFiles) {
          const expectedPath = path.join(section.dir, file);
          if (!fs.existsSync(expectedPath)) {
            // Check if the file exists in some other tracked directory
            const actualDir = findFileInDirectories(file, directories);
            if (actualDir) {
              errors.push(`UI component '${file}' is listed under the wrong section heading in the catalog (referenced under '${section.headingName}', but exists in '${path.basename(actualDir)}').`);
            } else {
              if (file.endsWith('.test.tsx')) {
                errors.push(`Documented test file '${file}' does not exist in the same folder as its source component.`);
              } else {
                errors.push(`Documented source file '${file}' does not exist on disk.`);
              }
            }
          }
        }
      }
    }
  }

  // Pass 2: Disk -> Catalog (Forward Check)
  for (const dir of directories) {
    if (!fs.existsSync(dir)) {
      if (!errors.includes(`UI directory does not exist: ${dir}`)) {
        errors.push(`UI directory does not exist: ${dir}`);
      }
      continue;
    }

    // Discover all UI components (.tsx files) and exclude test files (.test.tsx)
    const files = fs.readdirSync(dir);
    const componentFiles = files.filter(file => file.endsWith('.tsx') && !file.endsWith('.test.tsx'));

    // Verify each discovered component
    for (const componentFile of componentFiles) {
      // Find which section lists this component
      const listingSection = sections.find(sec => sec.lines.some(line => line.includes(`\`${componentFile}\``)));

      if (!listingSection) {
        errors.push(`UI component '${componentFile}' is missing from the catalog (${path.basename(catalogPath)}).`);
        continue;
      }

      // Verify listingSection maps to the current directory
      if (listingSection.dir !== null && listingSection.dir !== dir) {
        errors.push(`UI component '${componentFile}' exists on disk in '${path.basename(dir)}' but is listed under the wrong section heading '${listingSection.headingName}' in the catalog.`);
        continue;
      }

      const componentLine = listingSection.lines.find(line => line.includes(`\`${componentFile}\``));
      if (!componentLine) {
        continue;
      }

      // Verify correct companion test reference if the test file exists on disk
      const testFile = componentFile.replace('.tsx', '.test.tsx');
      const testFileExists = fs.existsSync(path.join(dir, testFile));

      if (testFileExists && !componentLine.includes(`\`${testFile}\``)) {
        errors.push(`UI component '${componentFile}' has a companion test file '${testFile}' on disk, but it is not referenced in the catalog entry.`);
      }

      // Verify functional description exists
      const colonIndex = componentLine.indexOf('):');
      if (colonIndex === -1) {
        errors.push(`UI component '${componentFile}' catalog entry is missing or incorrectly formatted (expected '):' before description).`);
      } else {
        const description = componentLine.slice(colonIndex + 2).trim();
        if (description.length < 10) {
          errors.push(`UI component '${componentFile}' has an insufficient or missing functional description (must be at least 10 characters).`);
        }
      }
    }
  }

  return errors;
}

/**
 * Checks for missing catalog updates in the current changed/staged files.
 * If any UI component files under tracked directories are modified,
 * the UI_CATALOG.md file must be modified/updated in the same change set.
 * 
 * @param {Set<string>} modifiedFiles Set of relative or normalized modified file paths
 * @returns {Array<{codeFile: string, catalogFile: string}>} Array of missing catalog updates
 */
export function checkLineage(modifiedFiles) {
  const missingUpdates = [];
  
  // Find modified UI components (.tsx or .test.tsx in tracked directories)
  const changedUiFiles = Array.from(modifiedFiles).filter(file => {
    const normalized = file.replace(/\\/g, '/');
    const isInTrackedDir = LINEAGE_DIRS.some(dir => normalized.startsWith(dir + '/'));
    return isInTrackedDir && (normalized.endsWith('.tsx') || normalized.endsWith('.test.tsx'));
  });

  if (changedUiFiles.length > 0) {
    const catalogRelative = 'docs/public/UI_CATALOG.md';
    const isCatalogUpdated = Array.from(modifiedFiles).some(file => file.replace(/\\/g, '/') === catalogRelative);
    
    if (!isCatalogUpdated) {
      for (const codeFile of changedUiFiles) {
        missingUpdates.push({
          codeFile,
          catalogFile: catalogRelative
        });
      }
    }
  }

  return missingUpdates;
}

/**
 * Runs catalog integrity validation and git lineage verification.
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   argv?: string[],
 *   execSync?: typeof import('./utils/execHelper.js').execBinary,
 *   existsSync?: typeof fs.existsSync,
 *   exit?: (code?: number) => void,
 *   repoRoot?: string,
 *   uiDir?: string | string[],
 *   catalogPath?: string,
 * }} [options]
 */
export function runValidator(options = {}) {
  const argv = options.argv || process.argv;
  const exit = options.exit || process.exit;
  const root = options.repoRoot || repoRoot;
  const uiDir = options.uiDir || DEFAULT_UI_DIR;
  const catalogPath = options.catalogPath || DEFAULT_CATALOG_PATH;

  console.log('🔄 Running Automated UI Component Catalog Synchronization Validation...');
  const startTime = Date.now();

  try {
    // 0. Optional Auto-Fix Flag (--fix)
    const hasFixFlag = argv.includes('--fix');
    if (hasFixFlag) {
      console.log('🛠️ Auto-fix flag (--fix) detected. Synchronizing UI catalog entries...');
      syncUICatalog(
        TRACKED_DIRS.map(dir => path.join(root, dir)),
        catalogPath,
        root
      );
    }

    // 1. Run Catalog Integrity Verification
    const validationErrors = validateCatalog(uiDir, catalogPath);
    if (validationErrors.length > 0) {
      console.error('\n❌ [UI Catalog Sync] Catalog Integrity Validation Failed:');
      for (const err of validationErrors) {
        console.error(`  - ${err}`);
      }
      console.error('\nPlease register/update your UI components and companion test files in docs/public/UI_CATALOG.md.');
      exit(1);
      return;
    }
    console.log('✅ UI Catalog Integrity matches shared components perfectly.');

    // 2. Run Git Lineage / Change Set verification
    const resolution = resolveChangedFiles({
      logPrefix: '[UI Catalog Sync]',
      scriptPath: 'scripts/validate_ui_catalog.js',
      preferExplicitArgsInCi: true,
      execSync: options.execSync,
      existsSync: options.existsSync,
      repoRoot: root,
      env: options.env,
      argv,
    });

    if (resolution.status === 'error') {
      exit(1);
      return;
    }

    if (resolution.status === 'skip') {
      console.log(`\n🎉 All catalog synchronization validations passed in ${Date.now() - startTime}ms.`);
      return;
    }

    const lineageErrors = checkLineage(resolution.files);
    if (lineageErrors.length > 0) {
      console.error('\n❌ [UI Catalog Sync] Missing Concurrent Documentation Update!');
      for (const { codeFile, catalogFile } of lineageErrors) {
        console.error(`  - UI component file '${codeFile}' was modified, but the central catalog '${catalogFile}' was not in the same change set.`);
      }
      console.error(`\nTo resolve this, please update and commit a change to '${catalogPath}' detailing your component changes.`);
      console.error('Fix: update docs/public/UI_CATALOG.md (or run `pnpm run docs:sync`) and stage it with your component changes.');
      exit(1);
      return;
    }

    console.log('✅ UI Catalog change set lineage is fully synchronized.');
    console.log(`\n🎉 All catalog synchronization validations passed in ${Date.now() - startTime}ms.`);
  } catch (error) {
    console.error('[UI Catalog Sync] Unexpected fatal error during validation:', error);
    exit(1);
    return;
  }
}

// Only run automatically if executed directly from node CLI
if (process.argv[1] && (process.argv[1] === fileURLToPath(import.meta.url) || process.argv[1].endsWith('validate_ui_catalog.js'))) {
  runValidator();
}
