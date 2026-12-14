#!/usr/bin/env node
/**
 * scripts/ci/repo_metadata.js
 *
 * Validates `.github/repo-metadata.json` against GitHub repository metadata limits
 * and optionally writes JSON request payloads for `.github/workflows/sync-repo-metadata.yml`.
 *
 * Uses only Node.js built-ins so workflows can run it without installing npm dependencies.
 */

import fs from 'fs';
import path from 'path';

export const MAX_DESCRIPTION_LENGTH = 350;
export const MIN_TOPICS = 15;
export const MAX_TOPICS = 20;
export const MAX_TOPIC_LENGTH = 50;
export const TOPIC_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

const ALLOWED_FIELDS = new Set(['description', 'homepage', 'topics']);

/**
 * Validates a parsed `.github/repo-metadata.json` object against schema and GitHub API limits.
 *
 * @param {unknown} raw
 * @returns {string[]} List of validation error messages (empty when valid).
 */
export function validateRepoMetadata(raw) {
  const errors = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return ['Metadata root must be a JSON object.'];
  }

  const record = /** @type {Record<string, unknown>} */ (raw);

  for (const field of Object.keys(record)) {
    if (!ALLOWED_FIELDS.has(field)) {
      errors.push(`Unexpected metadata field "${field}".`);
    }
  }

  if (typeof record.description !== 'string' || record.description.trim().length === 0) {
    errors.push('description must be a non-empty string.');
  } else {
    if (record.description.length > MAX_DESCRIPTION_LENGTH) {
      errors.push(
        `description length (${record.description.length}) exceeds GitHub's ${MAX_DESCRIPTION_LENGTH}-character limit.`
      );
    }
    if (/[\r\n]/.test(record.description)) {
      errors.push('description must be a single line without newline characters.');
    }
  }

  if (typeof record.homepage !== 'string' || record.homepage.trim().length === 0) {
    errors.push('homepage must be a non-empty HTTPS URL string.');
  } else {
    try {
      const parsed = new URL(record.homepage);
      if (parsed.protocol !== 'https:') {
        errors.push(`homepage must use https:// (got "${parsed.protocol}").`);
      }
    } catch {
      errors.push(`homepage is not a valid URL: "${record.homepage}".`);
    }
  }

  if (!Array.isArray(record.topics)) {
    errors.push('topics must be an array of lowercase hyphenated strings.');
  } else {
    if (record.topics.length < MIN_TOPICS || record.topics.length > MAX_TOPICS) {
      errors.push(
        `topics must contain between ${MIN_TOPICS} and ${MAX_TOPICS} entries (got ${record.topics.length}).`
      );
    }

    const seen = new Set();
    for (const topic of record.topics) {
      if (typeof topic !== 'string') {
        errors.push(`topic must be a string (got ${typeof topic}).`);
        continue;
      }
      if (topic.length === 0 || topic.length > MAX_TOPIC_LENGTH) {
        errors.push(`topic "${topic}" must be 1..${MAX_TOPIC_LENGTH} characters long.`);
      }
      if (!TOPIC_PATTERN.test(topic)) {
        errors.push(
          `topic "${topic}" must be lowercase alphanumeric with internal hyphens only (${TOPIC_PATTERN}).`
        );
      }
      if (seen.has(topic)) {
        errors.push(`duplicate topic "${topic}".`);
      }
      seen.add(topic);
    }
  }

  return errors;
}

/**
 * Loads, parses, and validates a repo metadata JSON file.
 *
 * @param {string} filePath
 * @returns {{ description: string; homepage: string; topics: string[] }}
 */
export function loadRepoMetadata(filePath) {
  const rawText = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(rawText);
  const errors = validateRepoMetadata(parsed);
  if (errors.length > 0) {
    throw new Error(`Invalid repository metadata in ${filePath}:\n- ${errors.join('\n- ')}`);
  }
  return /** @type {{ description: string; homepage: string; topics: string[] }} */ (parsed);
}

/**
 * Builds the GitHub REST API request payloads for `PATCH /repos/{owner}/{repo}`
 * and `PUT /repos/{owner}/{repo}/topics`.
 *
 * @param {{ description: string; homepage: string; topics: string[] }} metadata
 * @returns {{ repoPatch: { description: string; homepage: string }; topicsPut: { names: string[] } }}
 */
export function buildGitHubPayloads(metadata) {
  return {
    repoPatch: {
      description: metadata.description,
      homepage: metadata.homepage,
    },
    topicsPut: {
      names: metadata.topics,
    },
  };
}

const isMain =
  process.argv[1] &&
  import.meta.filename.replace(/\\/g, '/') === path.resolve(process.argv[1]).replace(/\\/g, '/');

if (isMain) {
  const args = process.argv.slice(2);
  const repoRoot = path.join(import.meta.dirname, '..', '..');
  const fileFlagIndex = args.indexOf('--file');
  const metadataPath =
    fileFlagIndex !== -1 && args[fileFlagIndex + 1]
      ? path.resolve(args[fileFlagIndex + 1])
      : path.join(repoRoot, '.github', 'repo-metadata.json');

  const outDirFlagIndex = args.indexOf('--write-payloads');
  const outDir = outDirFlagIndex !== -1 ? args[outDirFlagIndex + 1] : null;

  try {
    const metadata = loadRepoMetadata(metadataPath);
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const { repoPatch, topicsPut } = buildGitHubPayloads(metadata);
      fs.writeFileSync(path.join(outDir, 'repo-patch.json'), JSON.stringify(repoPatch) + '\n', 'utf8');
      fs.writeFileSync(path.join(outDir, 'repo-topics.json'), JSON.stringify(topicsPut) + '\n', 'utf8');
    }
    console.log(
      `[repo-metadata] Validated ${metadata.topics.length} topics and ${metadata.description.length}-char description (${metadata.homepage}).`
    );
  } catch (error) {
    console.error(`[repo-metadata] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
