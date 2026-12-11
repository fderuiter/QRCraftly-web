/**
 * Prints why each page that failed the Lighthouse performance minimum scored low, so the
 * cause shows in the job log without downloading the report artifact. For every run of a
 * page under the minimum it prints the five lab metrics, the LCP element, the layout
 * shifts and the longest main-thread tasks.
 *
 * Usage: node scripts/ci/lighthouse_failures.js [reports dir] [config path]
 * Defaults: .lighthouseci and dist/lighthouserc.json. Never fails the job by itself.
 */

import fs from 'node:fs';
import path from 'node:path';

const METRICS = [
  ['first-contentful-paint', 'FCP'],
  ['largest-contentful-paint', 'LCP'],
  ['total-blocking-time', 'TBT'],
  ['cumulative-layout-shift', 'CLS'],
  ['speed-index', 'SI'],
];

/**
 * Reads the performance minimum from the Lighthouse config.
 * @param {string} configPath - Path to the generated lighthouserc.json.
 * @returns {number} The minimum performance score, 0.9 when the config doesn't say.
 */
export function performanceMinimum(configPath) {
  try {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const assertion = config?.ci?.assert?.assertions?.['categories:performance'];
    const min = Array.isArray(assertion) ? assertion[1]?.minScore : undefined;
    return typeof min === 'number' ? min : 0.9;
  } catch {
    return 0.9;
  }
}

/**
 * Describes one Lighthouse result in a few lines.
 * @param {object} lhr - A Lighthouse result.
 * @returns {string[]} The lines to print.
 */
export function describeRun(lhr) {
  const audits = lhr.audits ?? {};
  const lines = [`${lhr.finalDisplayedUrl ?? lhr.requestedUrl}: performance ${lhr.categories?.performance?.score}`];
  lines.push(
    '  ' +
      METRICS.map(([id, label]) => {
        const audit = audits[id];
        return audit ? `${label} ${audit.displayValue ?? audit.numericValue} (score ${audit.score})` : `${label} n/a`;
      }).join(', '),
  );
  const lcpItems = audits['largest-contentful-paint-element']?.details?.items ?? [];
  const lcpNode = lcpItems.flatMap((item) => item.items ?? [item]).find((item) => item.node)?.node;
  if (lcpNode) lines.push(`  LCP element: ${lcpNode.snippet ?? lcpNode.selector}`);
  for (const item of (audits['layout-shifts']?.details?.items ?? []).slice(0, 5)) {
    lines.push(`  Layout shift ${Number(item.score).toFixed(3)}: ${item.node?.snippet ?? item.node?.selector ?? 'unknown node'}`);
  }
  for (const item of (audits['long-tasks']?.details?.items ?? []).slice(0, 5)) {
    lines.push(`  Long task ${Math.round(item.duration)} ms at ${Math.round(item.startTime)} ms: ${item.url}`);
  }
  for (const item of (audits['bootup-time']?.details?.items ?? []).slice(0, 3)) {
    lines.push(`  Script time ${Math.round(item.total)} ms: ${item.url}`);
  }
  return lines;
}

/**
 * Finds the runs under the minimum in a reports directory.
 * @param {string} dir - Directory holding the Lighthouse JSON results.
 * @param {number} minimum - The performance minimum.
 * @returns {object[]} The failing Lighthouse results.
 */
export function failingRuns(dir, minimum) {
  if (!fs.existsSync(dir)) return [];
  const names = fs.readdirSync(dir);
  // `lhci collect` writes lhr-*.json; the CI action's upload step also dumps *.report.json copies.
  const collected = names.filter((name) => /^lhr-.*\.json$/.test(name));
  const files = collected.length > 0 ? collected : names.filter((name) => name.endsWith('.report.json'));
  return files
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')))
    .filter((lhr) => typeof lhr.categories?.performance?.score === 'number' && lhr.categories.performance.score < minimum);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = path.resolve(process.argv[2] || '.lighthouseci');
  const minimum = performanceMinimum(path.resolve(process.argv[3] || 'dist/lighthouserc.json'));
  const runs = failingRuns(dir, minimum);
  if (runs.length === 0) {
    console.log(`No Lighthouse run in ${dir} scored under ${minimum} for performance.`);
  } else {
    console.log(`Lighthouse runs under the ${minimum} performance minimum:`);
    for (const lhr of runs) console.log(describeRun(lhr).join('\n'));
  }
}
