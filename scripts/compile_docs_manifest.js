import fs from 'fs';
import path from 'path';
import { tokenize, render, createSlugger, escapeTextContent, slugify } from './utils/markdown/index.js';

const repoRoot = path.join(import.meta.dirname, '..');
export const docsPublicDir = path.join(repoRoot, 'docs', 'public');
export const securityDocPath = path.join(repoRoot, 'docs', 'SECURITY.md');

const SCHEME_PREFIX = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/**
 * Reads the canonical repository URL from `package.json` (`repository.url`),
 * stripping any trailing `.git` or `/` to match `REPOSITORY_URL` in `src/data/repository.ts`.
 * @returns {string} Canonical GitHub repository URL.
 */
function readRepositoryUrl() {
  const pkgPath = path.join(repoRoot, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
  const rawUrl = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error(`Missing repository.url in ${pkgPath}`);
  }
  return rawUrl.trim().replace(/\/+$/, '').replace(/\.git$/, '').replace(/\/+$/, '');
}

const repositoryUrl = readRepositoryUrl();

/**
 * Normalizes a relative path between two filesystem paths to POSIX forward slashes.
 * @param {string} from Base directory.
 * @param {string} to Target path.
 * @returns {string} POSIX-normalized relative path.
 */
function toPosixRelative(from, to) {
  return path.relative(from, to).split(/[/\\]/).join('/');
}

/**
 * Whether a POSIX relative path escapes its base directory.
 * @param {string} relPosix POSIX-normalized relative path.
 * @returns {boolean} True when the path escapes upward or is absolute.
 */
function isOutsideBase(relPosix) {
  return relPosix === '..' || relPosix.startsWith('../') || path.isAbsolute(relPosix);
}

/**
 * Whether a link target begins with a URL scheme (for example `https:`, `mailto:`, `javascript:`).
 * Strips ASCII control characters and spaces first so obfuscated schemes still pass through to `safeUrl`.
 * @param {string} href Raw link target.
 * @returns {boolean} True when a scheme prefix is present.
 */
function hasUrlScheme(href) {
  // eslint-disable-next-line no-control-regex
  return SCHEME_PREFIX.test(href.replace(/[\x00-\x20]/g, ''));
}

/**
 * Resolves a non-manifest relative link from a repository document to a canonical GitHub
 * `blob/main` (file) or `tree/main` (directory) URL. Leaves links untouched when `docSource`
 * is missing or lies outside `repoRoot` (such as isolated temporary test fixtures).
 * @param {string | undefined} docSource Absolute path to the source Markdown document.
 * @param {string} href Original link target from Markdown.
 * @param {string} targetFile Link target without `#fragment`.
 * @param {string} hash Fragment identifier without leading `#`.
 * @returns {string} Rewritten GitHub URL or unchanged `href`.
 */
function resolveRepoRelativeLink(docSource, href, targetFile, hash) {
  if (!docSource) return href;
  const sourceRel = toPosixRelative(repoRoot, path.resolve(docSource));
  if (!sourceRel || isOutsideBase(sourceRel)) {
    return href;
  }

  const resolvedTarget = path.resolve(path.dirname(docSource), targetFile);
  const targetRel = toPosixRelative(repoRoot, resolvedTarget);
  if (isOutsideBase(targetRel)) {
    throw new Error(`Relative link "${href}" in "${docSource}" escapes the repository root.`);
  }
  if (isQuarantined(resolvedTarget)) {
    throw new Error(`Relative link "${href}" in "${docSource}" targets a quarantined path.`);
  }
  if (!fs.existsSync(resolvedTarget)) {
    throw new Error(`Relative link "${href}" in "${docSource}" points to a missing target.`);
  }

  const stats = fs.statSync(resolvedTarget);
  const kind = stats.isDirectory() ? 'tree' : 'blob';
  const baseUrl = targetRel ? `${repositoryUrl}/${kind}/main/${targetRel}` : `${repositoryUrl}/tree/main`;
  return hash ? `${baseUrl}#${hash}` : baseUrl;
}

export function isQuarantined(fileOrPath) {
  if (!fileOrPath) return false;
  const absolutePath = path.isAbsolute(fileOrPath) ? fileOrPath : path.resolve(repoRoot, fileOrPath);
  const relativeFromRoot = path.relative(repoRoot, absolutePath);
  const pathParts = relativeFromRoot.split(/[/\\]/);
  return pathParts.some(part => {
    const lower = part.toLowerCase();
    return lower === 'internal' || lower === 'quarantine' || lower === 'quarantined';
  });
}

/**
 * Whether a document's frontmatter marks it as internal developer documentation.
 * @param {Record<string, unknown>} frontmatter Parsed frontmatter.
 * @returns {boolean} True when `audience: developers` (or `developer`) is set.
 */
export function isDeveloperAudience(frontmatter) {
  const audience = typeof frontmatter.audience === 'string' ? frontmatter.audience.trim().toLowerCase() : '';
  return audience === 'developers' || audience === 'developer';
}

/**
 * Lines taken by the frontmatter block, so parser errors can name the line in the file.
 * @param {string} content Full file content.
 * @param {string} body Content after the frontmatter.
 * @returns {number} Number of lines before the body.
 */
function countFrontmatterLines(content, body) {
  return content.slice(0, content.length - body.length).split(/\r?\n/).length - 1;
}

export function extractTitle(content) {
  const match = content.match(/^#\s+(.+)$/m);
  return match ? match[1] : 'Untitled Document';
}

export function parseFrontmatter(content) {
  // A standard frontmatter block starts at the very beginning of the file.
  const match = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!match) {
    return { frontmatter: {}, body: content };
  }
  const rawYaml = match[1];
  const body = content.slice(match[0].length);

  const frontmatter = {};
  const lines = rawYaml.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const colonIndex = trimmed.indexOf(':');
    if (colonIndex !== -1) {
      const key = trimmed.slice(0, colonIndex).trim();
      let value = trimmed.slice(colonIndex + 1).trim();

      // Identify and strip trailing inline comment (indicated by '#')
      let commentIndex = -1;
      if (value.startsWith('"')) {
        const lastQuoteIndex = value.lastIndexOf('"');
        if (lastQuoteIndex > 0) {
          const hashIndex = value.indexOf('#', lastQuoteIndex + 1);
          if (hashIndex !== -1) {
            commentIndex = hashIndex;
          }
        }
      } else if (value.startsWith("'")) {
        const lastQuoteIndex = value.lastIndexOf("'");
        if (lastQuoteIndex > 0) {
          const hashIndex = value.indexOf('#', lastQuoteIndex + 1);
          if (hashIndex !== -1) {
            commentIndex = hashIndex;
          }
        }
      } else {
        commentIndex = value.indexOf('#');
      }

      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trim();
      }

      // Strip surrounding quotes if present
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      const lowerKey = key.toLowerCase();
      const lowerValue = value.toLowerCase();

      if (lowerKey === 'draft' || lowerKey === 'publish-approved') {
        const canonicalKey = lowerKey === 'draft' ? 'draft' : 'publish-approved';
        if (['true', 'yes', 'on', '1'].includes(lowerValue)) {
          frontmatter[key] = true;
          if (key !== canonicalKey) {
            frontmatter[canonicalKey] = true;
          }
        } else if (['false', 'no', 'off', '0'].includes(lowerValue)) {
          frontmatter[key] = false;
          if (key !== canonicalKey) {
            frontmatter[canonicalKey] = false;
          }
        } else {
          frontmatter[key] = value;
        }
      } else {
        if (lowerValue === 'true') {
          frontmatter[key] = true;
        } else if (lowerValue === 'false') {
          frontmatter[key] = false;
        } else {
          frontmatter[key] = value;
        }
      }
    }
  }

  return { frontmatter, body };
}

/**
 * Renders one document for the /security page: the H1 is dropped (the page shows the title),
 * headings move down one level and get unique `<docId>-<slug>` ids, and in-page and cross-doc
 * links point at those ids.
 * @param {{ id: string, content: string, source?: string, lineOffset?: number }} doc The document.
 * @param {{ id: string, filename: string }[]} manifest Every published document (link targets).
 * @returns {string} HTML.
 */
export function compileDocHtml(doc, manifest) {
  const contentWithoutH1 = doc.content.replace(/^#\s+.+$/m, '');
  const slugger = createSlugger();
  const file = doc.source ? path.relative(repoRoot, doc.source).split(path.sep).join('/') : undefined;
  const tokens = tokenize(contentWithoutH1, { file, lineOffset: doc.lineOffset });
  return render(tokens, {
    heading({ text, depth }) {
      const newDepth = Math.min(depth + 1, 6);
      const id = `${doc.id}-${slugger.slug(text)}`;
      return `<h${newDepth} id="${id}">${escapeTextContent(text)}</h${newDepth}>`;
    },
    link(href) {
      if (!href) return href;
      if (href.startsWith('#')) {
        const fragment = href.slice(1);
        return fragment ? `#${doc.id}-${slugify(fragment)}` : href;
      }
      if (hasUrlScheme(href) || href.startsWith('//') || href.startsWith('/')) {
        return href;
      }
      const hashIndex = href.indexOf('#');
      const targetFile = hashIndex === -1 ? href : href.slice(0, hashIndex);
      const hash = hashIndex === -1 ? '' : href.slice(hashIndex + 1);
      const baseName = targetFile.split('/').pop() || targetFile;
      const targetDoc = manifest.find(d => d.filename && d.filename.toLowerCase() === baseName.toLowerCase());
      if (targetDoc) {
        return hash ? `#${targetDoc.id}-${slugify(hash)}` : `#${targetDoc.id}`;
      }
      return resolveRepoRelativeLink(doc.source, href, targetFile, hash);
    }
  });
}

/**
 * Compiles the public docs into the manifest the /security page renders. The Vite plugin in
 * `scripts/vite/docsManifest.ts` serves the result as `virtual:docs-manifest` at build, dev and
 * test time, so no generated copy is committed (and none can conflict in a merge).
 *
 * @param {string} [inputDir] Folder of Markdown sources.
 * @returns {{ id: string, filename: string, title: string, html: string }[]} The published documents.
 */
export function buildManifest(inputDir = docsPublicDir) {
  if (!fs.existsSync(inputDir)) {
    throw new Error(`Docs directory ${inputDir} does not exist.`);
  }

  const files = fs.readdirSync(inputDir).filter(file => file.endsWith('.md'));
  const manifest = [];

  for (const file of files) {
    const filePath = path.join(inputDir, file);
    if (isQuarantined(filePath)) {
      continue;
    }

    const content = fs.readFileSync(filePath, 'utf-8');
    const { frontmatter, body } = parseFrontmatter(content);

    if (inputDir === docsPublicDir) {
      if (frontmatter['publish-approved'] !== true || frontmatter.draft === true) {
        continue;
      }
    } else {
      // Skip compiling files where draft frontmatter flag is explicitly true
      if (frontmatter.draft === true) {
        continue;
      }
    }

    // Developer-facing references (style guide, UI catalog, capacity planning) stay in the
    // repository but are not published to end users on the /security page.
    if (isDeveloperAudience(frontmatter)) {
      continue;
    }

    const title = extractTitle(body);
    
    // Unique ID/slug could be based on filename without extension
    const id = path.parse(file).name.toLowerCase();

    manifest.push({
      id,
      filename: file,
      title,
      content: body,
      source: filePath,
      lineOffset: countFrontmatterLines(content, body)
    });
  }

  // If we are compiling the standard docs folder, explicitly include docs/SECURITY.md
  if (inputDir === docsPublicDir) {
    const securityPath = securityDocPath;
    if (fs.existsSync(securityPath) && !isQuarantined(securityPath)) {
      const content = fs.readFileSync(securityPath, 'utf-8');
      const { frontmatter, body } = parseFrontmatter(content);
      if (frontmatter.draft !== true) {
        const title = extractTitle(body);
        manifest.push({
          id: 'security',
          filename: 'SECURITY.md',
          title,
          content: body,
          source: securityPath,
          lineOffset: countFrontmatterLines(content, body)
        });
      }
    }
  }

  for (const doc of manifest) {
    doc.html = compileDocHtml(doc, manifest);
  }
  for (const doc of manifest) {
    delete doc.content;
    delete doc.source;
    delete doc.lineOffset;
  }

  return manifest;
}
