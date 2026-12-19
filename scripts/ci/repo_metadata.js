#!/usr/bin/env node
/**
 * scripts/ci/repo_metadata.js
 *
 * Validates `.github/repo-metadata.json` against GitHub repository metadata limits,
 * checks live parity for `.github/workflows/sync-repo-metadata.yml`, applies metadata locally,
 * and optionally dispatches the drift-check workflow for immediate verification.
 *
 * Uses only Node.js built-ins so workflows can run it without installing npm dependencies.
 */

import fs from 'fs';
import path from 'path';
import { execBinary } from '../utils/execHelper.js';

export const DEFAULT_REPO = 'fderuiter/QRCraftly-web';
export const METADATA_WORKFLOW_FILE = 'sync-repo-metadata.yml';
export const MAX_DESCRIPTION_LENGTH = 350;
export const MIN_TOPICS = 15;
export const MAX_TOPICS = 20;
export const MAX_TOPIC_LENGTH = 50;
export const TOPIC_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

const ALLOWED_FIELDS = new Set(['description', 'homepage', 'topics']);
const REPO_SLUG_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GITHUB_API_HEADERS = ['-H', 'Accept: application/vnd.github+json', '-H', 'X-GitHub-Api-Version: 2022-11-28'];
const LIVE_METADATA_QUERY = [
  'query($owner: String!, $name: String!) {',
  '  repository(owner: $owner, name: $name) {',
  '    description',
  '    homepageUrl',
  '    usesCustomOpenGraphImage',
  '    repositoryTopics(first: 100) {',
  '      nodes {',
  '        topic {',
  '          name',
  '        }',
  '      }',
  '    }',
  '  }',
  '}',
].join('\n');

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

/**
 * Runs the `gh` CLI and returns normalized stdout.
 *
 * @param {string[]} args
 * @param {{ input?: string }} [options]
 * @returns {string}
 */
export function runGh(args, options = {}) {
  const hasInput = options.input !== undefined;
  return execBinary('gh', args, {
    stdio: hasInput ? ['pipe', 'pipe', 'inherit'] : ['ignore', 'pipe', 'inherit'],
    ...(hasInput ? { input: options.input } : {}),
  });
}

/**
 * Resolves the `owner/repo` slug from CLI flag, environment, `gh repo view`, or default.
 *
 * @param {{
 *   repoArg?: string | null;
 *   env?: Record<string, string | undefined>;
 *   gh?: (args: string[], options?: { input?: string }) => string;
 * }} [options]
 * @returns {string}
 */
export function resolveRepoSlug({ repoArg = null, env = process.env, gh = runGh } = {}) {
  const candidate = repoArg || env.GITHUB_REPOSITORY || '';
  if (candidate) {
    if (!REPO_SLUG_PATTERN.test(candidate)) {
      throw new Error(`Invalid repository slug "${candidate}". Expected "owner/repo".`);
    }
    return candidate;
  }

  try {
    const detected = gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
    if (REPO_SLUG_PATTERN.test(detected)) {
      return detected;
    }
  } catch {
    // Fall back to the canonical repository slug when `gh repo view` is unavailable.
  }

  return DEFAULT_REPO;
}

/**
 * Queries live repository description, homepage, topics, and `usesCustomOpenGraphImage`
 * via read-only GitHub GraphQL API.
 *
 * @param {{ repo: string; gh?: (args: string[], options?: { input?: string }) => string }} options
 * @returns {{ description: string; homepage: string; topics: string[]; usesCustomOpenGraphImage: boolean }}
 */
export function fetchLiveRepoMetadata({ repo, gh = runGh }) {
  if (!REPO_SLUG_PATTERN.test(repo)) {
    throw new Error(`Invalid repository slug "${repo}". Expected "owner/repo".`);
  }
  const [owner, name] = repo.split('/');
  const raw = gh([
    'api',
    'graphql',
    '-f',
    `query=${LIVE_METADATA_QUERY}`,
    '-F',
    `owner=${owner}`,
    '-F',
    `name=${name}`,
  ]);

  /** @type {{ data?: { repository?: { description?: string | null; homepageUrl?: string | null; usesCustomOpenGraphImage?: boolean; repositoryTopics?: { nodes?: Array<{ topic?: { name?: string } | null } | null> } } | null }; errors?: Array<{ message?: string }> }} */
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Failed to parse GitHub GraphQL response for ${repo}.`);
  }

  if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    const messages = parsed.errors.map((e) => e?.message || 'Unknown GraphQL error').join('; ');
    throw new Error(`GitHub GraphQL query failed for ${repo}: ${messages}`);
  }

  const repository = parsed.data?.repository;
  if (!repository) {
    throw new Error(`GitHub GraphQL response did not include repository "${repo}".`);
  }

  const nodes = Array.isArray(repository.repositoryTopics?.nodes) ? repository.repositoryTopics.nodes : [];
  const topics = nodes
    .map((node) => node?.topic?.name)
    .filter((topicName) => typeof topicName === 'string' && topicName.length > 0);

  return {
    description: typeof repository.description === 'string' ? repository.description : '',
    homepage: typeof repository.homepageUrl === 'string' ? repository.homepageUrl : '',
    topics: /** @type {string[]} */ (topics),
    usesCustomOpenGraphImage: repository.usesCustomOpenGraphImage === true,
  };
}

/**
 * Compares committed `.github/repo-metadata.json` values against live GitHub repository state.
 *
 * @param {{ description: string; homepage: string; topics: string[] }} expected
 * @param {{ description: string | null; homepage: string | null; topics: string[]; usesCustomOpenGraphImage: boolean }} live
 * @returns {{
 *   inSync: boolean;
 *   description: { expected: string; actual: string } | null;
 *   homepage: { expected: string; actual: string } | null;
 *   topics: { missing: string[]; extra: string[] };
 *   socialPreviewMissing: boolean;
 * }}
 */
export function diffRepoMetadata(expected, live) {
  const actualDescription = typeof live.description === 'string' ? live.description : '';
  const actualHomepage = typeof live.homepage === 'string' ? live.homepage : '';
  const actualTopics = Array.isArray(live.topics) ? live.topics : [];

  const expectedTopicSet = new Set(expected.topics);
  const liveTopicSet = new Set(actualTopics);

  const missing = expected.topics.filter((topic) => !liveTopicSet.has(topic));
  const extra = actualTopics.filter((topic) => !expectedTopicSet.has(topic));

  const description =
    actualDescription !== expected.description ? { expected: expected.description, actual: actualDescription } : null;
  const homepage =
    actualHomepage !== expected.homepage ? { expected: expected.homepage, actual: actualHomepage } : null;
  const socialPreviewMissing = live.usesCustomOpenGraphImage !== true;

  return {
    inSync:
      description === null &&
      homepage === null &&
      missing.length === 0 &&
      extra.length === 0 &&
      !socialPreviewMissing,
    description,
    homepage,
    topics: { missing, extra },
    socialPreviewMissing,
  };
}

/**
 * Formats a metadata parity diff as a human-readable Markdown report.
 *
 * @param {{
 *   inSync: boolean;
 *   description: { expected: string; actual: string } | null;
 *   homepage: { expected: string; actual: string } | null;
 *   topics: { missing: string[]; extra: string[] };
 *   socialPreviewMissing: boolean;
 * }} diff
 * @param {string} [repo]
 * @returns {string}
 */
export function formatMetadataDrift(diff, repo = DEFAULT_REPO) {
  if (diff.inSync) {
    return `Live metadata and custom Social preview for \`${repo}\` match \`.github/repo-metadata.json\`.`;
  }

  const lines = [`### Metadata drift for \`${repo}\``, ''];

  if (diff.description) {
    lines.push(
      `- **Description mismatch** (live: ${diff.description.actual.length} chars, expected: ${diff.description.expected.length} chars):`,
      `  - Live: \`${diff.description.actual || '(empty)'}\``,
      `  - Expected: \`${diff.description.expected}\``
    );
  }

  if (diff.homepage) {
    lines.push(
      '- **Homepage mismatch**:',
      `  - Live: \`${diff.homepage.actual || '(empty)'}\``,
      `  - Expected: \`${diff.homepage.expected}\``
    );
  }

  if (diff.topics.missing.length > 0) {
    lines.push(
      `- **Missing topics (${diff.topics.missing.length})**: ${diff.topics.missing.map((t) => `\`${t}\``).join(', ')}`
    );
  }

  if (diff.topics.extra.length > 0) {
    lines.push(
      `- **Extra topics (${diff.topics.extra.length})**: ${diff.topics.extra.map((t) => `\`${t}\``).join(', ')}`
    );
  }

  if (diff.socialPreviewMissing) {
    lines.push(
      `- **Social preview image**: GitHub is serving the default Open Graph card (\`usesCustomOpenGraphImage: false\`). Upload \`docs/assets/social-preview.png\` at https://github.com/${repo}/settings (**Settings -> General -> Social preview -> Edit -> Upload an image**).`
    );
  }

  return lines.join('\n');
}

/**
 * Checks live GitHub metadata parity against committed metadata and optionally writes a Markdown drift report.
 *
 * @param {{
 *   metadata: { description: string; homepage: string; topics: string[] };
 *   repo: string;
 *   gh?: (args: string[], options?: { input?: string }) => string;
 *   reportPath?: string | null;
 *   log?: (message: string) => void;
 *   errorLog?: (message: string) => void;
 * }} options
 * @returns {{
 *   live: { description: string; homepage: string; topics: string[]; usesCustomOpenGraphImage: boolean };
 *   diff: ReturnType<typeof diffRepoMetadata>;
 *   report: string | null;
 * }}
 */
export function checkLiveRepoMetadata({
  metadata,
  repo,
  gh = runGh,
  reportPath = null,
  log = console.log,
  errorLog = console.error,
}) {
  const live = fetchLiveRepoMetadata({ repo, gh });
  const diff = diffRepoMetadata(metadata, live);

  if (diff.inSync) {
    if (reportPath && fs.existsSync(reportPath)) {
      fs.unlinkSync(reportPath);
    }
    log(`[repo-metadata] Live metadata and custom Social preview for ${repo} match .github/repo-metadata.json.`);
    return { live, diff, report: null };
  }

  const report = formatMetadataDrift(diff, repo);
  if (reportPath) {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${report}\n`, 'utf8');
  }
  errorLog(`[repo-metadata] Live metadata drift detected for ${repo}:\n${report}`);
  return { live, diff, report };
}

/**
 * Dispatches `.github/workflows/sync-repo-metadata.yml` on `main` via `gh workflow run`
 * so live parity verification runs immediately and closes any open drift alert issue.
 *
 * @param {{
 *   repo: string;
 *   ref?: string;
 *   gh?: (args: string[], options?: { input?: string }) => string;
 *   log?: (message: string) => void;
 * }} options
 * @returns {{ dispatched: true; workflow: string; ref: string }}
 */
export function dispatchMetadataDriftCheck({ repo, ref = 'main', gh = runGh, log = console.log }) {
  if (!REPO_SLUG_PATTERN.test(repo)) {
    throw new Error(`Invalid repository slug "${repo}". Expected "owner/repo".`);
  }

  gh(['workflow', 'run', METADATA_WORKFLOW_FILE, '--repo', repo, '--ref', ref]);
  log(
    `[repo-metadata] Dispatched ${METADATA_WORKFLOW_FILE} on ${repo} (ref: ${ref}) to verify live parity and close any open drift alert issue.`
  );

  return { dispatched: true, workflow: METADATA_WORKFLOW_FILE, ref };
}

/**
 * Applies committed metadata (`description`, `homepage`, `topics`) to GitHub via REST API,
 * checks live parity, prints the Social preview upload URL when needed, and optionally
 * dispatches `.github/workflows/sync-repo-metadata.yml` for immediate verification.
 *
 * @param {{
 *   metadata: { description: string; homepage: string; topics: string[] };
 *   repo: string;
 *   gh?: (args: string[], options?: { input?: string }) => string;
 *   log?: (message: string) => void;
 *   dispatchCheck?: boolean;
 * }} options
 * @returns {{
 *   live: { description: string; homepage: string; topics: string[]; usesCustomOpenGraphImage: boolean };
 *   diff: ReturnType<typeof diffRepoMetadata>;
 *   settingsUrl: string;
 *   dispatched: boolean;
 * }}
 */
export function applyRepoMetadata({ metadata, repo, gh = runGh, log = console.log, dispatchCheck = false }) {
  if (!REPO_SLUG_PATTERN.test(repo)) {
    throw new Error(`Invalid repository slug "${repo}". Expected "owner/repo".`);
  }

  const { repoPatch, topicsPut } = buildGitHubPayloads(metadata);

  gh(['api', '--method', 'PATCH', `repos/${repo}`, ...GITHUB_API_HEADERS, '--input', '-', '--silent'], {
    input: JSON.stringify(repoPatch),
  });

  gh(['api', '--method', 'PUT', `repos/${repo}/topics`, ...GITHUB_API_HEADERS, '--input', '-', '--silent'], {
    input: JSON.stringify(topicsPut),
  });

  log(
    `[repo-metadata] Applied description, homepage (${metadata.homepage}), and ${metadata.topics.length} topics to ${repo}.`
  );

  const live = fetchLiveRepoMetadata({ repo, gh });
  const diff = diffRepoMetadata(metadata, live);
  const settingsUrl = `https://github.com/${repo}/settings`;

  if (!live.usesCustomOpenGraphImage) {
    log('[repo-metadata] Custom Social preview image is not set (usesCustomOpenGraphImage=false).');
    log(
      `[repo-metadata] Upload docs/assets/social-preview.png manually at: ${settingsUrl} (Settings -> General -> Social preview -> Edit -> Upload an image)`
    );
  } else {
    log('[repo-metadata] Custom Social preview image is configured (usesCustomOpenGraphImage=true).');
  }

  let dispatched = false;
  if (dispatchCheck) {
    dispatchMetadataDriftCheck({ repo, gh, log });
    dispatched = true;
  } else {
    log(
      `[repo-metadata] To run the CI parity check immediately (and close any open drift issue), run: gh workflow run ${METADATA_WORKFLOW_FILE} --repo ${repo} --ref main`
    );
  }

  return { live, diff, settingsUrl, dispatched };
}

/**
 * Reads a CLI option value (`--flag value`) or returns null.
 *
 * @param {string[]} args
 * @param {string} flag
 * @returns {string | null}
 */
function readFlagValue(args, flag) {
  const index = args.indexOf(flag);
  if (index === -1) return null;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return value;
}

const isMain =
  process.argv[1] &&
  import.meta.filename.replace(/\\/g, '/') === path.resolve(process.argv[1]).replace(/\\/g, '/');

if (isMain) {
  const args = process.argv.slice(2);
  const repoRoot = path.join(import.meta.dirname, '..', '..');

  try {
    const fileFlag = readFlagValue(args, '--file');
    const metadataPath = fileFlag ? path.resolve(fileFlag) : path.join(repoRoot, '.github', 'repo-metadata.json');
    const outDir = readFlagValue(args, '--write-payloads');
    const repoArg = readFlagValue(args, '--repo');
    const reportPath = readFlagValue(args, '--report');
    const checkLive = args.includes('--check-live');
    const apply = args.includes('--apply');
    const dispatchCheck = args.includes('--dispatch-check');

    if (checkLive && apply) {
      throw new Error('Cannot combine --check-live and --apply in the same invocation.');
    }
    if (dispatchCheck && !apply) {
      throw new Error('--dispatch-check requires --apply.');
    }

    const metadata = loadRepoMetadata(metadataPath);

    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const { repoPatch, topicsPut } = buildGitHubPayloads(metadata);
      fs.writeFileSync(path.join(outDir, 'repo-patch.json'), JSON.stringify(repoPatch) + '\n', 'utf8');
      fs.writeFileSync(path.join(outDir, 'repo-topics.json'), JSON.stringify(topicsPut) + '\n', 'utf8');
    }

    if (checkLive) {
      const repo = resolveRepoSlug({ repoArg });
      const { diff } = checkLiveRepoMetadata({ metadata, repo, reportPath });
      if (!diff.inSync) {
        process.exit(1);
      }
    } else if (apply) {
      const repo = resolveRepoSlug({ repoArg });
      applyRepoMetadata({ metadata, repo, dispatchCheck });
    } else {
      console.log(
        `[repo-metadata] Validated ${metadata.topics.length} topics and ${metadata.description.length}-char description (${metadata.homepage}).`
      );
    }
  } catch (error) {
    console.error(`[repo-metadata] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
