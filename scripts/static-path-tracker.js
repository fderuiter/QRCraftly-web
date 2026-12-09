import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { walkFiles } from './utils/sourceFiles.js';
import { runFileAudit } from './utils/auditRunner.js';

const require = createRequire(import.meta.url);
// typescript ships as CJS; use createRequire so pnpm hoisting works.
const ts = require('typescript');

const EXCLUDE_DIRS = ['node_modules', '.git', 'dist', 'build', 'coverage'];
const EXCLUDE_FILES = ['scripts/static-path-tracker.js', 'tests/static-path-tracker.test.ts'];

/**
 * Returns true when the source actually calls sanitizeSvg, or hands it to another
 * function as a callback (e.g. `.then(sanitizeSvg)`). Only real code counts: a
 * mention in a comment, a string or an import that is never used does not.
 *
 * @param {string} content Source text of a .ts/.tsx file.
 * @param {string} fileName File name, used to pick the TS/TSX parser.
 * @returns {boolean}
 */
export function callsSanitizeSvg(content, fileName) {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true, scriptKind);
  const isSanitizeRef = node =>
    (ts.isIdentifier(node) && node.text === 'sanitizeSvg') ||
    (ts.isPropertyAccessExpression(node) && node.name.text === 'sanitizeSvg');

  let found = false;
  (function visit(node) {
    if (found) return;
    if (ts.isCallExpression(node)) {
      if (isSanitizeRef(node.expression) || node.arguments.some(isSanitizeRef)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  })(sourceFile);
  return found;
}

/**
 * Scans a file for unvalidated SVG source-to-sink data flows.
 * 
 * Sources: FileReader, readAsText, readAsDataURL, fetch of logos/images.
 * Sinks: onSuccess, logoUrl, borderLogoUrl, return statement, dangerouslySetInnerHTML.
 * Validation: a real call to sanitizeSvg() (comments and strings do not count).
 * 
 * @param {string} filePath - Absolute path to the file to scan.
 * @returns {Array<object>} List of findings.
 */
export function scanFileForPaths(filePath) {
  const absolutePath = path.resolve(filePath);
  const relativePath = path.relative(process.cwd(), absolutePath);

  if (EXCLUDE_FILES.includes(relativePath.replace(/\\/g, '/'))) return [];
  if (EXCLUDE_DIRS.some((d) => relativePath.split(path.sep).includes(d))) return [];
  if (absolutePath.endsWith('.test.ts') || absolutePath.endsWith('.test.tsx')) return [];
  if (!absolutePath.endsWith('.ts') && !absolutePath.endsWith('.tsx')) return [];

  if (!fs.existsSync(absolutePath)) {
    return [];
  }

  try {
    const stats = fs.statSync(absolutePath);
    if (!stats.isFile()) return [];
  } catch (err) {
    if (err && typeof err === 'object' && err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const content = fs.readFileSync(absolutePath, 'utf8');
  
  const hasSource = content.includes('FileReader') || content.includes('readAsText') || content.includes('readAsDataURL') || (content.includes('fetch(') && content.includes('logoUrl'));
  const hasSink = content.includes('onSuccess') || content.includes('logoUrl') || content.includes('borderLogoUrl') || content.includes('dangerouslySetInnerHTML');
  const hasSanitization = callsSanitizeSvg(content, filePath);

  const findings = [];

  if (hasSource && hasSink && !hasSanitization) {
    findings.push({
      file: relativePath,
      type: 'Unvalidated SVG Source-to-Sink Path',
      message: 'Detected an SVG source (FileReader/fetch) flowing to a rendering/storage sink without passing through sanitizeSvg().',
    });
  }

  return findings;
}

export function runStaticPathAudit({
  files,
  scan = scanFileForPaths,
  exit = process.exit,
  writeError = (line) => console.error(line),
} = {}) {
  let filesToScan = [];

  if (files) {
    filesToScan = files;
  } else if (process.argv.length > 2) {
    // Parse files from command line arguments (e.g. from the pre-commit hook)
    filesToScan = process.argv.slice(2).map((f) => path.resolve(f));
  } else {
    // Walk through src directory recursively
    const srcDir = path.join(process.cwd(), 'src');
    try {
      // walkFiles reports a missing root as empty; a missing src/ must still fail the scan.
      if (!fs.existsSync(srcDir)) throw new Error(`ENOENT: no such file or directory, scandir '${srcDir}'`);
      filesToScan = walkFiles(srcDir, { excludeDirs: EXCLUDE_DIRS });
    } catch (err) {
      writeError(`Error walking src directory: ${err instanceof Error ? err.message : String(err)}`);
      exit(1);
      return 1;
    }
  }

  const { findings: allFindings, exitCode } = runFileAudit({
    auditorName: 'Static Path Tracker',
    files: filesToScan,
    scanFile: scan,
    rootDir: process.cwd(),
    writeError,
  });

  if (allFindings.length > 0) {
    writeError('\n❌  [STATIC PATH TRACKING FAILURE] Unvalidated source-to-sink paths detected:\n');
    allFindings.forEach((f) => {
      writeError(`📍 File:    ${f.file}`);
      writeError(`🏷️  Type:    ${f.type}`);
      writeError(`💡 Message: ${f.message}`);
      writeError('--------------------------------------------------\n');
    });
    writeError('💡 How to resolve:');
    writeError('   Ensure all custom SVG assets loaded via FileReader or fetch are');
    writeError('   sanitized using sanitizeSvg() from src/packages/core/security.ts prior to');
    writeError('   storage, state update, or output generation.\n');
  }

  if (exitCode !== 0) {
    exit(1);
    return 1;
  }

  console.log('✅ Static path tracking verification completed successfully. No unvalidated paths found.');
  exit(0);
  return 0;
}

if (process.argv[1]) {
  const realScriptPath = fs.realpathSync(fileURLToPath(import.meta.url));
  const realExecutedPath = fs.realpathSync(process.argv[1]);
  if (realScriptPath === realExecutedPath) {
    runStaticPathAudit();
  }
}
