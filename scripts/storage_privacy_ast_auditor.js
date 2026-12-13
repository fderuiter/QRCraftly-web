import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { walkFiles } from './utils/sourceFiles.js';
import { runFileAudit } from './utils/auditRunner.js';

const require = createRequire(import.meta.url);
// typescript ships as CJS without an `exports` field; use createRequire so the
// CJS resolver can find it even when pnpm hoists it to a parent node_modules.
const ts = require('typescript');

const repoRoot = path.join(import.meta.dirname, '..');

// Approved storage keys allowed in client-side persistent storage operations
export const ALLOWED_STORAGE_KEYS = new Set([
  'qrcraftly:theme',
  'qrcraftly:brand-templates',
  '__test__'
]);

// Banned persistent storage APIs when accessed directly as identifiers
const BANNED_STORAGE_APIS = new Set([
  'sessionStorage',
  'indexedDB',
  'cookie',
  'document.cookie',
  'caches',
]);

// Banned persistent storage APIs when accessed on global receivers (property or bracketed access)
const BANNED_GLOBAL_STORAGE_APIS = new Set([
  'sessionStorage',
  'indexedDB',
  'caches',
]);

// Global receiver identifiers that alias the global object
const GLOBAL_RECEIVERS = new Set(['window', 'globalThis', 'self']);

// Standard Storage methods that take a key as their first argument
const STORAGE_KEY_METHODS = new Set(['getItem', 'setItem', 'removeItem']);

// Standard Storage methods allowed on localStorage
const STANDARD_STORAGE_METHODS = new Set([
  'getItem',
  'setItem',
  'removeItem',
  'clear',
  'key',
]);

// Standard Storage properties and methods allowed for direct dot access on localStorage
const STANDARD_STORAGE_PROPERTIES = new Set([
  ...STANDARD_STORAGE_METHODS,
  'length',
]);

const EXCLUDE_DIRS = ['node_modules', '.git', 'dist', 'build', 'coverage'];
const EXCLUDE_FILES = [
  'scripts/storage_privacy_ast_auditor.js',
  'tests/storage_privacy_ast_auditor.test.ts'
];

/**
 * Checks whether a file should be excluded from scanning.
 */
export function isExcludedFile(filePath) {
  const relativePath = path.relative(repoRoot, filePath).replace(/\\/g, '/');
  if (EXCLUDE_FILES.includes(relativePath)) return true;
  if (EXCLUDE_DIRS.some(d => relativePath.split('/').includes(d))) return true;
  if (
    relativePath.endsWith('.test.ts') ||
    relativePath.endsWith('.test.tsx') ||
    relativePath.endsWith('.spec.ts') ||
    relativePath.endsWith('.spec.tsx') ||
    relativePath.startsWith('tests/') ||
    relativePath.startsWith('e2e/')
  ) {
    return true;
  }
  if (!relativePath.endsWith('.ts') && !relativePath.endsWith('.tsx') && !relativePath.endsWith('.js') && !relativePath.endsWith('.jsx')) {
    return true;
  }
  return false;
}

/**
 * Unwraps parenthesized and non-null assertion expressions.
 */
function unwrapExpression(node) {
  let current = node;
  while (
    current &&
    (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * Statically evaluates a string node expression.
 */
export function evaluateExpression(node) {
  const expr = unwrapExpression(node);
  if (!expr) return null;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evaluateExpression(expr.left);
    const right = evaluateExpression(expr.right);
    if (left !== null && right !== null) {
      return left + right;
    }
  }
  if (ts.isTemplateExpression(expr)) {
    let text = expr.head.text;
    for (const span of expr.templateSpans) {
      const spanValue = evaluateExpression(span.expression);
      if (spanValue === null) return null;
      text += spanValue + span.literal.text;
    }
    return text;
  }
  return null;
}

/**
 * Checks whether an expression node refers to a global receiver
 * (e.g., window, globalThis, self, window.self, globalThis.window, window['self']).
 */
function isGlobalReceiver(node) {
  const expr = unwrapExpression(node);
  if (!expr) return false;
  if (ts.isIdentifier(expr) && GLOBAL_RECEIVERS.has(expr.text)) return true;
  if (ts.isPropertyAccessExpression(expr)) {
    return GLOBAL_RECEIVERS.has(expr.name.text) && isGlobalReceiver(expr.expression);
  }
  if (ts.isElementAccessExpression(expr)) {
    const prop = evaluateExpression(expr.argumentExpression);
    return prop !== null && GLOBAL_RECEIVERS.has(prop) && isGlobalReceiver(expr.expression);
  }
  return false;
}

/**
 * Checks whether an expression node refers to document or a global receiver's document
 * (e.g., document, window.document, globalThis.document, self.document, window['document']).
 */
function isDocumentObject(node) {
  const expr = unwrapExpression(node);
  if (!expr) return false;
  if (ts.isIdentifier(expr) && expr.text === 'document') return true;
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text === 'document' && isGlobalReceiver(expr.expression);
  }
  if (ts.isElementAccessExpression(expr)) {
    return evaluateExpression(expr.argumentExpression) === 'document' && isGlobalReceiver(expr.expression);
  }
  return false;
}

/**
 * Helper to check if an expression node refers to localStorage
 * (direct identifier, property access on a global receiver, or bracketed access on a global receiver).
 */
function isLocalStorageObject(node) {
  const expr = unwrapExpression(node);
  if (!expr) return false;
  if (ts.isIdentifier(expr) && expr.text === 'localStorage') return true;
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text === 'localStorage' && isGlobalReceiver(expr.expression);
  }
  if (ts.isElementAccessExpression(expr)) {
    return evaluateExpression(expr.argumentExpression) === 'localStorage' && isGlobalReceiver(expr.expression);
  }
  return false;
}

/**
 * Checks whether an expression node is the direct callee of a CallExpression
 * (accounting for optional parentheses or non-null assertions).
 */
function isCallCallee(node) {
  let current = node;
  while (
    current &&
    current.parent &&
    (ts.isParenthesizedExpression(current.parent) || ts.isNonNullExpression(current.parent))
  ) {
    current = current.parent;
  }
  return Boolean(current && current.parent && ts.isCallExpression(current.parent) && current.parent.expression === current);
}

/**
 * Audit a single source file for unauthorized browser storage calls.
 */
export function auditStorageFile(filePath) {
  const absolutePath = path.resolve(filePath);
  if (!fs.existsSync(absolutePath)) return [];

  const relativePath = path.relative(repoRoot, absolutePath).replace(/\\/g, '/');
  if (isExcludedFile(absolutePath)) return [];

  const content = fs.readFileSync(absolutePath, 'utf8');
  const sourceFile = ts.createSourceFile(
    relativePath,
    content,
    ts.ScriptTarget.Latest,
    true
  );

  const violations = [];

  function addViolation(node, type, message, key = null) {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    violations.push({
      file: relativePath,
      line: line + 1,
      character: character + 1,
      type,
      message,
      key,
      text: node.getText(sourceFile)
    });
  }

  function visit(node) {
    // 1. Check for banned APIs like sessionStorage, indexedDB, document.cookie, caches
    if (ts.isIdentifier(node)) {
      const name = node.text;
      if (BANNED_STORAGE_APIS.has(name)) {
        const parent = node.parent;
        const isPropertyAccessName = ts.isPropertyAccessExpression(parent) && parent.name === node && parent.expression !== node;
        const isPropertyAssignmentName = ts.isPropertyAssignment(parent) && parent.name === node;
        const isPropertySignatureName = ts.isPropertySignature(parent) && parent.name === node;
        const isTypeReference = ts.isTypeReferenceNode(parent) || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent);
        const isImportSpecifier = ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent);

        if (!isPropertyAccessName && !isPropertyAssignmentName && !isPropertySignatureName && !isTypeReference && !isImportSpecifier) {
          addViolation(
            node,
            'Unauthorized Persistent Storage API Call',
            `Use of banned storage API '${name}'. Transient QR payload and persistent application data must conform to privacy boundaries.`
          );
        }
      }
    }

    // 2. Check for property access on document.cookie, global banned APIs, or direct localStorage properties
    if (ts.isPropertyAccessExpression(node)) {
      const propName = node.name.text;
      if (propName === 'cookie' && isDocumentObject(node.expression)) {
        addViolation(
          node,
          'Unauthorized Cookie Storage Call',
          `Direct access to document.cookie is prohibited. Zero-transit privacy policy mandates volatile in-memory storage.`
        );
      } else if (BANNED_GLOBAL_STORAGE_APIS.has(propName) && isGlobalReceiver(node.expression)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage API Call',
          `Use of banned storage API '${propName}' via global receiver. Transient QR payload and persistent application data must conform to privacy boundaries.`
        );
      } else if (isLocalStorageObject(node.expression) && !STANDARD_STORAGE_PROPERTIES.has(propName)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage Key',
          `Direct property access '${propName}' on localStorage is prohibited. Persistent storage requires an allowlisted key through standard Storage methods.`,
          propName
        );
      }
    }

    // 3. Check for localStorage method calls (dot or bracketed: getItem, setItem, removeItem, clear)
    if (ts.isCallExpression(node)) {
      const expr = unwrapExpression(node.expression);
      let method = null;
      let targetObj = null;

      if (ts.isPropertyAccessExpression(expr)) {
        method = expr.name.text;
        targetObj = expr.expression;
      } else if (ts.isElementAccessExpression(expr)) {
        method = evaluateExpression(expr.argumentExpression);
        targetObj = expr.expression;
      }

      if (method && STORAGE_KEY_METHODS.has(method) && isLocalStorageObject(targetObj)) {
        if (node.arguments.length > 0) {
          const keyArg = node.arguments[0];
          const evaluatedStorageKey = evaluateExpression(keyArg);

          if (evaluatedStorageKey === null) {
            addViolation(
              node,
              'Unresolvable Dynamic Storage Key',
              `Storage call '${method}' uses an unresolvable or dynamic storage key. All persistent storage keys must be statically allowlisted.`
            );
          } else if (!ALLOWED_STORAGE_KEYS.has(evaluatedStorageKey)) {
            addViolation(
              node,
              'Unauthorized Persistent Storage Key',
              `Storage call '${method}' uses unauthorized key '${evaluatedStorageKey}'. Sensitive QR payload data must remain in volatile runtime memory.`,
              evaluatedStorageKey
            );
          }
        }
      }
    }

    // 4. Check for bracketed access on document.cookie, global storage APIs, and localStorage
    if (ts.isElementAccessExpression(node)) {
      const evaluatedKey = evaluateExpression(node.argumentExpression);

      if (evaluatedKey === 'cookie' && isDocumentObject(node.expression)) {
        addViolation(
          node,
          'Unauthorized Cookie Storage Call',
          `Direct access to document.cookie is prohibited. Zero-transit privacy policy mandates volatile in-memory storage.`
        );
      } else if (evaluatedKey !== null && BANNED_GLOBAL_STORAGE_APIS.has(evaluatedKey) && isGlobalReceiver(node.expression)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage API Call',
          `Use of banned storage API '${evaluatedKey}' via bracketed global access. Transient QR payload and persistent application data must conform to privacy boundaries.`
        );
      } else if (evaluatedKey === 'localStorage' && isGlobalReceiver(node.expression)) {
        addViolation(
          node,
          'Unauthorized Persistent Storage API Call',
          `Bracketed access to 'localStorage' via global receiver is prohibited. Use standard localStorage methods with allowlisted keys.`
        );
      } else if (isLocalStorageObject(node.expression)) {
        const isStandardMethodCall =
          evaluatedKey !== null &&
          STANDARD_STORAGE_METHODS.has(evaluatedKey) &&
          isCallCallee(node);

        if (!isStandardMethodCall) {
          if (evaluatedKey === null) {
            addViolation(
              node,
              'Unresolvable Dynamic Storage Key',
              `Element access on localStorage uses an unresolvable dynamic key. All persistent storage keys must be statically allowlisted.`
            );
          } else if (!ALLOWED_STORAGE_KEYS.has(evaluatedKey)) {
            addViolation(
              node,
              'Unauthorized Persistent Storage Key',
              `Element access on localStorage uses unauthorized key '${evaluatedKey}'.`,
              evaluatedKey
            );
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

/**
 * Main execution routine.
 */
export function runStorageAudit({
  files,
  scan = auditStorageFile,
  exit = process.exit,
  writeError = (line) => console.error(line),
} = {}) {
  console.log('\n=== [Pre-Build Storage Privacy AST Auditor] Scanning Source Code ===');
  console.time('Storage Audit Duration');

  let filesToScan = [];
  if (files) {
    filesToScan = files;
  } else if (process.argv.length > 2) {
    filesToScan = process.argv.slice(2).map((f) => path.resolve(f));
  } else {
    const srcDir = path.join(repoRoot, 'src');
    try {
      // walkFiles reports a missing root as empty; a missing src/ must still fail the scan.
      if (!fs.existsSync(srcDir)) throw new Error(`ENOENT: no such file or directory, scandir '${srcDir}'`);
      filesToScan = walkFiles(srcDir, { excludeDirs: EXCLUDE_DIRS });
    } catch (err) {
      writeError(`❌ [Pre-Build Storage Privacy AST Auditor] Error scanning directory: ${err instanceof Error ? err.message : String(err)}`);
      exit(1);
      return 1;
    }
  }

  const { findings: allViolations, exitCode } = runFileAudit({
    auditorName: 'Pre-Build Storage Privacy AST Auditor',
    files: filesToScan,
    scanFile: scan,
    rootDir: repoRoot,
    writeError,
  });

  console.timeEnd('Storage Audit Duration');

  if (allViolations.length > 0) {
    writeError(`\n❌ [STORAGE PRIVACY AST AUDIT FAILURE] Detected ${allViolations.length} unauthorized persistent storage violation(s):\n`);

    allViolations.forEach((v) => {
      writeError(`📍 Location:  ${v.file}:${v.line}:${v.character}`);
      writeError(`🏷️  Type:      ${v.type}`);
      if (v.key) writeError(`🔑 Key:       ${v.key}`);
      writeError(`⚠️  Message:   ${v.message}`);
      writeError(`💻 Code:      ${v.text}`);
      writeError('--------------------------------------------------\n');
    });

    writeError('💡 How to resolve:');
    writeError('   1. Ensure QR payload data remains exclusively in volatile memory (React state / closure).');
    writeError('   2. Do not use unapproved storage keys with localStorage or persistent browser storage.');
    writeError('   3. If adding an application setting, add the approved key to ALLOWED_STORAGE_KEYS in scripts/storage_privacy_ast_auditor.js.\n');
  }

  if (exitCode !== 0) {
    exit(1);
    return 1;
  }

  console.log('✅ Pre-build storage privacy AST audit passed successfully! No unauthorized storage calls found.\n');
  exit(0);
  return 0;
}

if (process.argv[1] && (process.argv[1] === import.meta.filename || process.argv[1].endsWith('storage_privacy_ast_auditor.js'))) {
  runStorageAudit();
}
