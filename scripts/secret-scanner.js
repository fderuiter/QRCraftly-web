import fs from 'fs';
import path from 'path';
import { execBinary } from './utils/execHelper.js';
import { walkFiles } from './utils/sourceFiles.js';
import { runFileAudit } from './utils/auditRunner.js';

// Excluded files or directories
export const EXCLUDE_DIRS = [
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
];

export const EXCLUDE_FILES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'scripts/secret-scanner.js',
  'tests/secret-scanner.test.ts',
  '.gitleaks.toml',
];

export const BINARY_EXTENSIONS = /\.(png|jpg|jpeg|gif|ico|woff|woff2|eot|ttf|otf|mp4|webm|zip|tar\.gz|pdf|svg|exe|dll|so|dylib)$/i;

// Regex patterns for standard high-risk credentials
// Generic assignment tier (filtered through isFalsePositive, skipped in *.test.* / *.spec.* files)
// 1. SMTP Connection Strings (with password)
export const SMTP_URI_REGEX = /smtps?:\/\/[^:]+:([^@\s]+)@[^\s/]+/i;

// 2. SMTP Password / Keys assignment
export const SMTP_PASS_REGEX = /(smtp|mail|email|password|pass)[_-]?(password|pass|secret|key|token)?\s*[:=]\s*['"]?([a-zA-Z0-9_.@-]{4,})['"]?/i;

// 3. Cloudflare API Key or Token assignment
export const CLOUDFLARE_REGEX = /(cloudflare|cf|api|token|key|secret)[_-]?(api)?[_-]?(token|key|secret)?\s*[:=]\s*['"]?([a-zA-Z0-9_@-]{16,})['"]?/i;

// High-confidence tier (never suppressed by isFalsePositive, scanned on all non-binary tracked files including tests)
// 4. AWS Access Key ID
export const AWS_REGEX = /\b((?:AKIA|ASCA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ASIA)[A-Z0-9]{16})\b/i;

// 5. Stripe API Key
export const STRIPE_REGEX = /\b((?:sk|rk)_(?:live|test)_[a-zA-Z0-9]{24,})\b/i;

// 6. GitHub Personal Access Token
export const GITHUB_REGEX = /\b(gh[pousr]_[a-zA-Z0-9]{36}|github_pat_[a-zA-Z0-9_]{82})\b/i;

// 7. Google Cloud or Firebase API Key
export const GCP_REGEX = /\b(AIzaSy[a-zA-Z0-9_-]{33})\b/i;

// 8. Cryptographic Private Key
export const PRIVATE_KEY_REGEX = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

const GENERIC_ASSIGNMENT_RULES = [
  {
    type: 'SMTP URI Connection String',
    regex: SMTP_URI_REGEX,
    extractSecret: (match) => match[1],
    extractVarName: () => '',
  },
  {
    type: 'SMTP Password/Credential Assignment',
    regex: SMTP_PASS_REGEX,
    extractSecret: (match) => match[3],
    extractVarName: (match) => match[1] + (match[2] ? '_' + match[2] : ''),
  },
  {
    type: 'Cloudflare API Secret/Token',
    regex: CLOUDFLARE_REGEX,
    extractSecret: (match) => match[4],
    extractVarName: (match) => [match[1], match[2], match[3]].filter(Boolean).join('_'),
  },
];

const HIGH_CONFIDENCE_RULES = [
  {
    type: 'AWS Access Key ID',
    regex: AWS_REGEX,
    extractSecret: (match) => match[1],
  },
  {
    type: 'Stripe API Key',
    regex: STRIPE_REGEX,
    extractSecret: (match) => match[1],
  },
  {
    type: 'GitHub Personal Access Token',
    regex: GITHUB_REGEX,
    extractSecret: (match) => match[1],
  },
  {
    type: 'Google Cloud or Firebase API Key',
    regex: GCP_REGEX,
    extractSecret: (match) => match[1],
  },
  {
    type: 'Private Key',
    regex: PRIVATE_KEY_REGEX,
    extractSecret: (match) => match[0],
  },
];

const TEST_FILE_REGEX = /\.(test|spec)\.[jt]sx?$/i;

// Audited single-line inline allowlist comments: `secret-scanner: allow -- <non-empty reason>`
const INLINE_ALLOW_LINE_COMMENT_REGEX = /(?:^|[^:])\/\/\s*secret-scanner:\s*allow\s+--\s+(\S.*)$/;
const INLINE_ALLOW_HASH_COMMENT_REGEX = /(?:^|\s)#\s*secret-scanner:\s*allow\s+--\s+(\S.*)$/;
const INLINE_ALLOW_BLOCK_COMMENT_REGEX = /\/\*\s*secret-scanner:\s*allow\s+--\s+([\s\S]*?)\*\//;
const INLINE_ALLOW_HTML_COMMENT_REGEX = /<!--\s*secret-scanner:\s*allow\s+--\s+([\s\S]*?)-->/;

const CODE_IDENTIFIER_SHAPE_REGEX = /^[a-zA-Z]+(?:[._-][a-zA-Z]+)*$/;

const CODE_IDENTIFIER_WORDS = new Set([
  'target',
  'value',
  'params',
  'input',
  'element',
  'unexpected',
  'field',
  'unescape',
  'escape',
  'parsed',
  'path',
  'parse',
  'format',
  'action',
  'event',
  'expression',
  'evaluate',
  'eval',
  'resolve',
  'setup',
  'wizard',
]);

function splitIdentifierWords(value) {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[._\-\s]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

function hasInlineAllowComment(line) {
  if (INLINE_ALLOW_LINE_COMMENT_REGEX.test(line) || INLINE_ALLOW_HASH_COMMENT_REGEX.test(line)) {
    return true;
  }
  const blockMatch = line.match(INLINE_ALLOW_BLOCK_COMMENT_REGEX);
  if (blockMatch && blockMatch[1].trim().length > 0) {
    return true;
  }
  const htmlMatch = line.match(INLINE_ALLOW_HTML_COMMENT_REGEX);
  if (htmlMatch && htmlMatch[1].trim().length > 0) {
    return true;
  }
  return false;
}

function toGlobalRegex(regex) {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  return new RegExp(regex.source, flags);
}

// Helper to check if a value is a false positive
export function isFalsePositive(secret, varName = '') {
  if (!secret) return true;

  const lowerSecret = secret.toLowerCase();
  const lowerVar = varName.toLowerCase();

  // Environment variables or system references
  if (secret.startsWith('$') || secret.includes('${') || secret.includes('process.env') || secret.includes('import.meta')) {
    return true;
  }

  const codePrefixes = [
    'parsed.',
    'result.',
    'data.',
    'e.',
    'config.',
    'state.',
    'props.',
    'this.',
    'window.',
    'document.',
    'process.',
    'import.',
    'unescape',
    'parse',
  ];
  if (codePrefixes.some(pref => lowerSecret.startsWith(pref))) {
    return true;
  }

  // Code keywords, types, or event handling constructs
  const codeConstructs = [
    'string',
    'boolean',
    'number',
    'undefined',
    'null',
    'true',
    'false',
    'any',
    'unknown',
    'never',
    'void',
    'object',
    'e.target.value',
    'e.target.checked',
    'e.target.id',
    'e.currenttarget.value',
    'unspecified',
  ];
  if (codeConstructs.includes(lowerSecret)) {
    return true;
  }

  if (lowerSecret.includes('e.target') || lowerSecret.includes('target.value') || lowerSecret.includes('target.checked')) {
    return true;
  }

  const commonWords = ['password', 'pass', 'secret', 'ignore', 'test', 'dummy', 'none', 'value'];
  if (commonWords.includes(lowerSecret)) {
    return true;
  }

  // Standard safe placeholders or identical to variable name
  const placeholders = [
    'placeholder',
    'your-',
    'your_',
    '<your',
    'your-token',
    'your-password',
    'example',
    'dummy_value',
    'dummy-value',
    'dummy',
    'test@',
    'user@',
    'john@',
    'john.doe',
    'mailtrap',
    'nopass',
  ];

  if (placeholders.some(p => lowerSecret.includes(p))) {
    return true;
  }

  const keywords = new Set([
    'undefined',
    'null',
    'true',
    'false',
    'string',
    'boolean',
    'number',
    'any',
    'void',
    'pass',
    'nopass',
    'password',
    'mypassword',
    'secret',
    'ignore',
    'john',
    'test',
    'http',
    'https',
    'email',
  ]);

  if (keywords.has(lowerSecret)) {
    return true;
  }

  // Only suppress code-like identifier shapes containing known code words as discrete tokens,
  // so arbitrary credential strings (e.g. containing digits or embedded substrings) are not hidden.
  if (CODE_IDENTIFIER_SHAPE_REGEX.test(secret)) {
    const words = splitIdentifierWords(secret);
    if (words.some((word) => CODE_IDENTIFIER_WORDS.has(word))) {
      return true;
    }
  }

  // If secret value is identical/similar to the variable name (e.g. SMTP_PASSWORD = "SMTP_PASSWORD")
  const normalize = (str) => str.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (lowerVar && normalize(secret) === normalize(varName)) {
    return true;
  }

  // Check common code structures, TypeScript definitions, function calls, or common non-secret keywords
  const codeIdentifiers = [
    'true',
    'false',
    'null',
    'undefined',
    'string',
    'number',
    'boolean',
    'any',
    'unknown',
    'void',
    'nopass',
    'param',
    'value',
    'data',
    'result',
    'unencrypted',
    'ignore',
    'pass',
    'password',
    'email',
    'secret',
    'token',
    'key',
    'path',
    'error',
    'err',
  ];

  if (
    codeIdentifiers.includes(lowerSecret) ||
    lowerSecret.startsWith('e.target') ||
    lowerSecret.startsWith('target.') ||
    lowerSecret.startsWith('this.') ||
    lowerSecret.startsWith('data.') ||
    lowerSecret.startsWith('result.') ||
    lowerSecret.startsWith('unescape') ||
    lowerSecret.startsWith('split')
  ) {
    return true;
  }

  // Extremely short values or simple quotes
  if (secret.trim().length < 4) {
    return true;
  }

  return false;
}

// Function to scan a single file
export function scanFile(filePath) {
  const absolutePath = path.resolve(filePath);
  
  // Quick checks to ignore
  if (BINARY_EXTENSIONS.test(filePath)) return [];
  
  const relativePath = path.relative(process.cwd(), absolutePath);
  const normalizedPath = relativePath.replace(/\\/g, '/');
  const isTestFile = TEST_FILE_REGEX.test(normalizedPath);

  if (EXCLUDE_FILES.some(f => relativePath === f || normalizedPath === f)) {
    return [];
  }
  const pathSegments = normalizedPath.split('/');
  if (EXCLUDE_DIRS.some((d) => pathSegments.includes(d))) {
    return [];
  }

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
  const lines = content.split(/\r?\n/);
  const findings = [];

  // Construct global RegExp instances per scanFile() call so exported regex constants remain stateless
  const genericRules = isTestFile
    ? []
    : GENERIC_ASSIGNMENT_RULES.map((rule) => ({
        ...rule,
        globalRegex: toGlobalRegex(rule.regex),
      }));
  const highConfidenceRules = HIGH_CONFIDENCE_RULES.map((rule) => ({
    ...rule,
    globalRegex: toGlobalRegex(rule.regex),
  }));

  lines.forEach((line, index) => {
    if (hasInlineAllowComment(line)) {
      return;
    }

    const lineNumber = index + 1;

    // Generic assignment tier (filtered through isFalsePositive, skipped on test/spec files)
    for (const rule of genericRules) {
      for (const match of line.matchAll(rule.globalRegex)) {
        const secret = rule.extractSecret(match);
        const varName = rule.extractVarName(match);
        if (!isFalsePositive(secret, varName)) {
          findings.push({
            file: relativePath,
            line: lineNumber,
            type: rule.type,
            match: match[0],
            secret,
          });
        }
      }
    }

    // High-confidence tier (bypasses isFalsePositive, runs on all non-binary tracked files including tests)
    for (const rule of highConfidenceRules) {
      for (const match of line.matchAll(rule.globalRegex)) {
        const secret = rule.extractSecret(match);
        findings.push({
          file: relativePath,
          line: lineNumber,
          type: rule.type,
          match: match[0],
          secret,
        });
      }
    }
  });

  return findings;
}

// Main execution block
export function runSecretScan({
  files,
  scan = scanFile,
  exit = process.exit,
  writeError = (line) => console.error(line),
} = {}) {
  const startTime = Date.now();
  let filesToScan = [];

  if (files) {
    filesToScan = files;
  } else if (process.env.ALL_CHANGED_FILES) {
    // Parse files passed via environment variable or command line (e.g. from CI or the pre-commit hook)
    const raw = process.env.ALL_CHANGED_FILES.trim();
    if (raw.startsWith('[') && raw.endsWith(']')) {
      try {
        filesToScan = JSON.parse(raw);
      } catch (_e) {
        // fail-open-audit: allow -- falls back to whitespace splitting when ALL_CHANGED_FILES is not valid JSON so paths are still scanned
        filesToScan = raw.split(/\s+/).filter(Boolean);
      }
    } else {
      filesToScan = raw.split(/\s+/).filter(Boolean);
    }
  } else if (process.argv.length > 2) {
    filesToScan = process.argv.slice(2);
  } else {
    // No arguments, list files tracked by git
    try {
      const gitFiles = execBinary('git', ['ls-files'], { stdio: ['pipe', 'pipe', 'ignore'] })
        .split(/\r?\n/)
        .filter(Boolean);
      filesToScan = gitFiles;
    } catch {
      // fail-open-audit: allow -- falls back to a full recursive directory walk (which exits 1 on error) when git ls-files is unavailable
      console.warn('⚠️  Could not run git ls-files. Falling back to simple file scan.');
      try {
        filesToScan = walkFiles(process.cwd(), { excludeDirs: EXCLUDE_DIRS })
          .map((fullPath) => path.relative(process.cwd(), fullPath))
          .filter((relPath) => !EXCLUDE_DIRS.some((d) => relPath.replace(/\\/g, '/').split('/').includes(d)));
      } catch (walkErr) {
        writeError(`Error walking directory: ${walkErr instanceof Error ? walkErr.message : String(walkErr)}`);
        exit(1);
        return 1;
      }
    }
  }

  // Execute scan
  const { findings: allFindings, exitCode } = runFileAudit({
    auditorName: 'Secret Scanner',
    files: filesToScan,
    scanFile: scan,
    rootDir: process.cwd(),
    writeError,
  });

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);

  if (allFindings.length > 0) {
    writeError(`\n❌  [SECRET SCANNER FAILURE] Detected ${allFindings.length} plain-text credential(s) in ${duration}s:\n`);

    allFindings.forEach((f) => {
      const maskedSecret = f.secret.substring(0, Math.min(3, f.secret.length)) + '... [REDACTED]';
      writeError(`📍 Location: ${f.file}:${f.line}`);
      writeError(`🏷️  Type:     ${f.type}`);
      writeError(`🔒 Match:    ${f.match.replace(f.secret, maskedSecret)}`);
      writeError('--------------------------------------------------\n');
    });

    writeError(`💡 How to resolve:`);
    writeError(`   Do NOT commit raw credential secrets into the codebase.`);
    writeError(`   Please use environment variables (e.g., process.env.CLOUDFLARE_API_TOKEN)`);
    writeError(`   and configure them locally in a '.env' file or via deployment platforms.`);
    writeError(`   If you made a mistake, reset your staged files and remove the raw secret.\n`);
  }

  if (exitCode !== 0) {
    exit(1);
    return 1;
  }

  console.log(`✅ Secret scan completed successfully in ${duration}s. No secrets found.`);
  exit(0);
  return 0;
}

if (process.argv[1]) {
  const realScriptPath = fs.realpathSync(import.meta.filename);
  const realExecutedPath = fs.realpathSync(process.argv[1]);
  if (realScriptPath === realExecutedPath) {
    runSecretScan();
  }
}
