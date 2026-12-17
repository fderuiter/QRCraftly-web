/**
 * README style and asset audit, run by `pnpm run docs:lint` (and so by `pnpm run lint` and CI).
 *
 * Prose files (README.md, CONTRIBUTING.md, docs/SECURITY.md and the SVG text in docs/assets/):
 * - no em dash, en dash, `&mdash;`, `&ndash;` or a double hyphen used as punctuation;
 * - none of the filler words in BANNED_WORDS or phrases in BANNED_PHRASES.
 * Code blocks, inline code, link targets and HTML attribute values are left out, so CLI flags
 * such as `--coverage` and badge URLs are fine.
 *
 * README.md only: at most MAX_BADGES badges and MAX_ALERTS GitHub alerts, no placeholder text,
 * no tags GitHub strips, no `#gh-dark-mode-only` fragments, alt text on every image, and a file
 * behind every local image source.
 *
 * Assets: every file in docs/assets/ stays under MAX_ASSET_KB, all of them under MAX_TOTAL_KB,
 * and social-preview.png is the 1280x640 GitHub asks for.
 *
 * Usage: node scripts/readme_audit.js
 */
import fs from 'fs';
import path from 'path';

const repoRoot = path.join(import.meta.dirname, '..');

function discoverSubdirReadmes(parentDir) {
  const absolute = path.join(repoRoot, parentDir);
  if (!fs.existsSync(absolute)) return [];
  return fs
    .readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${parentDir}/${entry.name}/README.md`)
    .filter((relative) => fs.existsSync(path.join(repoRoot, relative)))
    .sort();
}

export const PROSE_FILES = [
  'README.md',
  'CONTRIBUTING.md',
  'docs/SECURITY.md',
  ...discoverSubdirReadmes('crates'),
  ...discoverSubdirReadmes('src/packages'),
];
export const ASSET_DIR = 'docs/assets';
export const MAX_BADGES = 5;
export const MAX_ALERTS = 2;
export const MAX_ASSET_KB = 150;
export const MAX_TOTAL_KB = 1024;
export const SOCIAL_PREVIEW = { file: 'docs/assets/social-preview.png', width: 1280, height: 640 };

export const BANNED_WORDS = [
  'delve', 'seamless', 'seamlessly', 'elevate', 'unlock', 'empower', 'supercharge', 'revolutionize',
  'game-changer', 'cutting-edge', 'robust', 'comprehensive', 'streamline', 'streamlined', 'foster',
  'holistic', 'harness', 'pivotal', 'testament', 'landscape', 'realm', 'embark', 'endeavor',
  'effortless', 'effortlessly', 'next-generation', 'blazing-fast',
];

export const BANNED_PHRASES = [
  "in today's fast-paced world",
  'look no further',
  'designed with',
  'bridging the gap',
  "we're excited",
  "we're thrilled",
  "whether you're",
  'say goodbye to',
];

const PLACEHOLDERS = [/\bTODO\b/, /\bFIXME\b/, /example\.com/i, /your-username/i, /lorem ipsum/i];
const STRIPPED_TAGS = /<(video|iframe|script|link|style)\b/i;

const FIX = {
  dash: 'Rewrite with a period, comma, colon or parentheses. Hyphens are fine inside compound words.',
  word: 'Say the concrete thing instead. Swapping in a synonym usually keeps the problem.',
  badges: `Keep the badges that matter most (at most ${MAX_BADGES}).`,
  alerts: `Use GitHub alerts sparingly: at most ${MAX_ALERTS} in the README.`,
  alt: 'Describe what the picture shows, for people who cannot see it.',
  missing: 'Point at a file that exists, or run `pnpm run readme:capture` to make the screenshots.',
  fragment: 'Use <picture> with <source media="(prefers-color-scheme: dark)"> instead.',
  placeholder: 'Replace the placeholder with the real value, or remove it.',
  tag: 'GitHub strips this tag from READMEs. Link to the media instead.',
  size: `Compress the asset (WebP for screenshots) so each stays under ${MAX_ASSET_KB} KB and all under ${MAX_TOTAL_KB} KB.`,
  preview: 'Re-render it with `pnpm run readme:capture social-preview`.',
};

/**
 * Removes the parts of a Markdown or SVG file that are not prose: fenced code, inline code,
 * HTML comments, link and image targets, and HTML attribute values. Line count is preserved.
 * @param {string} text
 * @returns {string}
 */
export function proseOnly(text) {
  const blank = (match) => match.replace(/[^\n]/g, ' ');
  return text
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(/\]\([^)\s]*\)/g, blank)
    .replace(/<style[\s\S]*?<\/style>/gi, blank)
    .replace(/\s[\w:-]+="[^"]*"/g, blank);
}

/**
 * Escapes every character that has a meaning in a regular expression.
 * @param {string} text
 * @returns {string}
 */
export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
}

/**
 * Finds dash punctuation and filler words in prose.
 * @param {string} file - Repository-relative path, for messages
 * @param {string} text - File contents
 * @returns {Array<{ file: string, line: number, message: string, hint: string }>}
 */
export function auditProse(file, text) {
  const problems = [];
  const wordPattern = new RegExp(`\\b(${BANNED_WORDS.map(escapeRegExp).join('|')})\\b`, 'gi');
  proseOnly(text)
    .split(/\r?\n/)
    .forEach((line, index) => {
      const at = index + 1;
      if (/[–—]|&mdash;|&ndash;|&#821[12];/.test(line)) {
        problems.push({ file, line: at, message: 'Em or en dash used as punctuation.', hint: FIX.dash });
      }
      if (/(^|[^-<!])--(?![->])/.test(line) && !/^\s*\|?[\s|:-]*$/.test(line)) {
        problems.push({ file, line: at, message: 'Double hyphen used as punctuation.', hint: FIX.dash });
      }
      for (const match of line.matchAll(wordPattern)) {
        problems.push({ file, line: at, message: `Filler word "${match[0]}".`, hint: FIX.word });
      }
      const lower = line.toLowerCase().replace(/’/g, "'");
      for (const phrase of BANNED_PHRASES) {
        if (lower.includes(phrase)) problems.push({ file, line: at, message: `Filler phrase "${phrase}".`, hint: FIX.word });
      }
    });
  return problems;
}

/**
 * Lists the local image sources (Markdown images, `<img src>` and `<source srcset>`).
 * @param {string} text
 * @returns {string[]}
 */
export function localImageSources(text) {
  const sources = [];
  for (const match of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) sources.push(match[1]);
  for (const match of text.matchAll(/<(?:img|source)\b[^>]*?\s(?:src|srcset)="([^"]+)"/gi)) sources.push(match[1]);
  return sources.filter((source) => !/^[a-z]+:/i.test(source)).map((source) => source.split(/[?#\s]/)[0]);
}

/**
 * README-only structure checks.
 * @param {string} text - README contents
 * @param {(relative: string) => boolean} exists - Whether a repository-relative file exists
 * @returns {Array<{ file: string, line: number, message: string, hint: string }>}
 */
export function auditReadmeStructure(text, exists) {
  const file = 'README.md';
  const problems = [];
  const lineOf = (index) => text.slice(0, index).split(/\r?\n/).length;
  const outsideCode = proseOnly(text.replace(/\s(?:src|srcset|href|alt)="/g, ' data-keep="'));

  const badges = text.match(/\[!\[[^\]]*\]\([^)]*(?:badge|shields\.io)[^)]*\)\]/g) ?? [];
  if (badges.length > MAX_BADGES) problems.push({ file, line: 1, message: `${badges.length} badges.`, hint: FIX.badges });

  const alerts = text.match(/^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gm) ?? [];
  if (alerts.length > MAX_ALERTS) problems.push({ file, line: 1, message: `${alerts.length} GitHub alerts.`, hint: FIX.alerts });

  for (const match of text.matchAll(/#gh-(dark|light)-mode-only/g)) {
    problems.push({ file, line: lineOf(match.index), message: 'Deprecated theme fragment.', hint: FIX.fragment });
  }
  for (const match of text.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\salt="[^"]*\S[^"]*"/i.test(match[0])) problems.push({ file, line: lineOf(match.index), message: 'Image without alt text.', hint: FIX.alt });
  }
  for (const match of text.matchAll(/!\[\s*\]\(/g)) {
    problems.push({ file, line: lineOf(match.index), message: 'Image without alt text.', hint: FIX.alt });
  }
  for (const source of new Set(localImageSources(text))) {
    if (!exists(source)) problems.push({ file, line: lineOf(text.indexOf(source)), message: `Missing image ${source}.`, hint: FIX.missing });
  }
  outsideCode.split(/\r?\n/).forEach((line, index) => {
    if (PLACEHOLDERS.some((pattern) => pattern.test(line))) problems.push({ file, line: index + 1, message: 'Placeholder text.', hint: FIX.placeholder });
    if (STRIPPED_TAGS.test(line)) problems.push({ file, line: index + 1, message: 'Tag that GitHub strips.', hint: FIX.tag });
  });
  return problems;
}

/**
 * Reads a PNG's width and height from its IHDR chunk.
 * @param {Buffer} bytes
 * @returns {{ width: number, height: number } | null}
 */
export function pngSize(bytes) {
  if (bytes.length < 24 || bytes.toString('latin1', 1, 4) !== 'PNG' || bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/**
 * Checks asset sizes and the social preview's dimensions.
 * @param {Array<{ file: string, bytes: number }>} assets
 * @param {Buffer | null} socialPreview
 * @returns {Array<{ file: string, line: number, message: string, hint: string }>}
 */
export function auditAssets(assets, socialPreview) {
  const problems = [];
  let total = 0;
  for (const { file, bytes } of assets) {
    total += bytes;
    if (bytes > MAX_ASSET_KB * 1024) problems.push({ file, line: 0, message: `${(bytes / 1024).toFixed(1)} KB is over ${MAX_ASSET_KB} KB.`, hint: FIX.size });
  }
  if (total > MAX_TOTAL_KB * 1024) problems.push({ file: ASSET_DIR, line: 0, message: `${(total / 1024).toFixed(1)} KB in all is over ${MAX_TOTAL_KB} KB.`, hint: FIX.size });
  if (socialPreview) {
    const size = pngSize(socialPreview);
    if (!size || size.width !== SOCIAL_PREVIEW.width || size.height !== SOCIAL_PREVIEW.height) {
      problems.push({ file: SOCIAL_PREVIEW.file, line: 0, message: `Expected a ${SOCIAL_PREVIEW.width}x${SOCIAL_PREVIEW.height} PNG.`, hint: FIX.preview });
    }
  }
  return problems;
}

/**
 * Lists every file under a directory, recursively, as repository-relative POSIX paths.
 * @param {string} relativeDir
 * @returns {string[]}
 */
function listFiles(relativeDir) {
  const absolute = path.join(repoRoot, relativeDir);
  if (!fs.existsSync(absolute)) return [];
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const child = `${relativeDir}/${entry.name}`;
    return entry.isDirectory() ? listFiles(child) : [child];
  });
}

/**
 * Runs every check against the repository.
 * @returns {Array<{ file: string, line: number, message: string, hint: string }>}
 */
export function auditRepository() {
  const read = (relative) => fs.readFileSync(path.join(repoRoot, relative), 'utf8');
  const exists = (relative) => fs.existsSync(path.join(repoRoot, relative));
  const assets = listFiles(ASSET_DIR);
  const proseFiles = [...PROSE_FILES.filter(exists), ...assets.filter((file) => file.endsWith('.svg'))];
  const problems = proseFiles.flatMap((file) => auditProse(file, read(file)));
  problems.push(...auditReadmeStructure(read('README.md'), exists));
  const sized = assets.map((file) => ({ file, bytes: fs.statSync(path.join(repoRoot, file)).size }));
  const socialPreview = exists(SOCIAL_PREVIEW.file) ? fs.readFileSync(path.join(repoRoot, SOCIAL_PREVIEW.file)) : null;
  problems.push(...auditAssets(sized, socialPreview));
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const problems = auditRepository();
  for (const { file, line, message, hint } of problems) {
    console.error(`${file}${line ? `:${line}` : ''}: ${message}\n  Fix: ${hint}`);
  }
  if (problems.length > 0) {
    console.error(`\n[readme-audit] ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log('[readme-audit] README, CONTRIBUTING, SECURITY and docs/assets pass.');
}
