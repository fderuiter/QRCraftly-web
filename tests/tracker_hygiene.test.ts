import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MIN_GOOD_FIRST_ISSUE,
  DEFAULT_MIN_HELP_WANTED,
  TRACKER_HYGIENE_MARKER,
  TRACKER_HYGIENE_TITLE,
  auditTrackerIssues,
  formatHygieneReport,
  isPrivateRepoTitle,
  parseNonNegativeInt,
  runTrackerHygiene,
} from '../scripts/ci/tracker_hygiene.js';

const RUN_URL = 'https://github.com/fderuiter/QRCraftly-web/actions/runs/42';
const quiet = () => {};

interface FakeIssue {
  number: number;
  title: string;
  body?: string;
  url?: string;
  labels?: Array<{ name: string }>;
}

function fakeGh(openIssues: FakeIssue[]) {
  const calls: string[][] = [];
  const gh = (args: string[]): string => {
    calls.push(args);
    if (args[0] === 'issue' && args[1] === 'list') {
      return JSON.stringify(openIssues);
    }
    return '';
  };
  return { gh, calls };
}

describe('scripts/ci/tracker_hygiene.js', () => {
  describe('parseNonNegativeInt', () => {
    it('parses valid non-negative integers and falls back on empty or invalid input', () => {
      expect(parseNonNegativeInt('0', 1)).toBe(0);
      expect(parseNonNegativeInt('3', 1)).toBe(3);
      expect(parseNonNegativeInt('  2  ', 1)).toBe(2);
      expect(parseNonNegativeInt(undefined, 1)).toBe(1);
      expect(parseNonNegativeInt('', 1)).toBe(1);
      expect(parseNonNegativeInt('-1', 1)).toBe(1);
      expect(parseNonNegativeInt('abc', 2)).toBe(2);
    });
  });

  describe('isPrivateRepoTitle', () => {
    it('matches #1431, #1432, and other obsolete private-repository titles', () => {
      expect(isPrivateRepoTitle('Go private: switch the repo to private and finish the switch-day settings')).toBe(
        true
      );
      expect(
        isPrivateRepoTitle('Confirm Dependabot alerts and secret scanning are on (and decide for the private repo)')
      ).toBe(true);
      expect(isPrivateRepoTitle('Prepare for going private next quarter')).toBe(true);
      expect(isPrivateRepoTitle('Checklist for private-repository migration')).toBe(true);
      expect(isPrivateRepoTitle('Make repository private after release')).toBe(true);
    });

    it('ignores unrelated privacy and security issue titles', () => {
      expect(isPrivateRepoTitle('Private file transfers use AES-256-GCM')).toBe(false);
      expect(isPrivateRepoTitle('Improve privacy policy wording on /security')).toBe(false);
      expect(isPrivateRepoTitle('Add keyboard shortcut help dialog')).toBe(false);
      expect(isPrivateRepoTitle('')).toBe(false);
      expect(isPrivateRepoTitle(undefined)).toBe(false);
    });
  });

  describe('auditTrackerIssues', () => {
    it('passes when starter queues meet minimums and no private-repo issues are open', () => {
      const result = auditTrackerIssues([
        {
          number: 2001,
          title: 'Add unit test for Wi-Fi SSID escaping',
          labels: [{ name: 'good first issue' }, { name: 'enhancement' }],
        },
        {
          number: 2002,
          title: 'Support vCard birthday field',
          labels: [{ name: 'help wanted' }, { name: 'enhancement' }],
        },
      ]);

      expect(result.ok).toBe(true);
      expect(result.goodFirstIssueCount).toBe(1);
      expect(result.helpWantedCount).toBe(1);
      expect(result.minGoodFirstIssue).toBe(DEFAULT_MIN_GOOD_FIRST_ISSUE);
      expect(result.minHelpWanted).toBe(DEFAULT_MIN_HELP_WANTED);
      expect(result.privateRepoIssues).toEqual([]);
      expect(result.violations).toEqual([]);
    });

    it('fails when good first issue or help wanted queues fall below configured minimums', () => {
      const emptyQueues = auditTrackerIssues([
        { number: 100, title: 'General bug report', labels: [{ name: 'bug' }] },
      ]);

      expect(emptyQueues.ok).toBe(false);
      expect(emptyQueues.goodFirstIssueCount).toBe(0);
      expect(emptyQueues.helpWantedCount).toBe(0);
      expect(emptyQueues.violations).toHaveLength(2);

      const customThresholds = auditTrackerIssues(
        [
          { number: 101, title: 'Starter 1', labels: [{ name: 'good first issue' }] },
          { number: 102, title: 'Help 1', labels: [{ name: 'help wanted' }] },
        ],
        { minGoodFirstIssue: 2, minHelpWanted: 1 }
      );

      expect(customThresholds.ok).toBe(false);
      expect(customThresholds.violations).toHaveLength(1);
      expect(customThresholds.violations[0]).toContain('good first issue');
    });

    it('flags obsolete private-repo issues and excludes the tracker-hygiene alert issue itself', () => {
      const result = auditTrackerIssues([
        {
          number: 1431,
          title: 'Go private: switch the repo to private and finish the switch-day settings',
          url: 'https://github.com/fderuiter/QRCraftly-web/issues/1431',
          labels: [{ name: 'ci' }],
        },
        {
          number: 1432,
          title: 'Confirm Dependabot alerts and secret scanning are on (and decide for the private repo)',
          url: 'https://github.com/fderuiter/QRCraftly-web/issues/1432',
          labels: [{ name: 'ci' }],
        },
        {
          number: 9999,
          title: 'Issue tracker hygiene check failed (private repo drift)',
          body: `${TRACKER_HYGIENE_MARKER}\nalert body`,
          labels: [{ name: 'good first issue' }, { name: 'help wanted' }],
        },
      ]);

      expect(result.ok).toBe(false);
      expect(result.totalOpenIssues).toBe(2);
      expect(result.goodFirstIssueCount).toBe(0);
      expect(result.helpWantedCount).toBe(0);
      expect(result.privateRepoIssues.map((issue) => issue.number)).toEqual([1431, 1432]);
    });
  });

  describe('runTrackerHygiene alert lifecycle and summary output', () => {
    it('opens one alert issue assigned to fderuiter on failure and writes GITHUB_STEP_SUMMARY', () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-hygiene-'));
      const summaryPath = path.join(tempDir, 'summary.md');

      try {
        const { gh, calls } = fakeGh([
          {
            number: 1431,
            title: 'Go private: switch the repo to private and finish the switch-day settings',
            url: 'https://github.com/fderuiter/QRCraftly-web/issues/1431',
            labels: [{ name: 'ci' }],
          },
        ]);

        const { result, alertAction } = runTrackerHygiene({
          runUrl: RUN_URL,
          gh,
          summaryPath,
          log: quiet,
        });

        expect(result.ok).toBe(false);
        expect(alertAction).toBe('opened');

        const createCall = calls.find((args) => args[0] === 'issue' && args[1] === 'create');
        expect(createCall).toBeDefined();
        const createArgs = createCall ?? [];
        expect(createArgs[createArgs.indexOf('--title') + 1]).toBe(TRACKER_HYGIENE_TITLE);
        expect(createArgs[createArgs.indexOf('--assignee') + 1]).toBe('fderuiter');
        const body = createArgs[createArgs.indexOf('--body') + 1];
        expect(body.startsWith(TRACKER_HYGIENE_MARKER)).toBe(true);
        expect(body).toContain('#1431');
        expect(body).toContain(RUN_URL);

        // Must never close or edit user issues.
        expect(calls.some((args) => args[0] === 'issue' && (args[1] === 'close' || args[1] === 'edit'))).toBe(false);

        const summary = fs.readFileSync(summaryPath, 'utf8');
        expect(summary).toContain('## Issue Tracker Hygiene Report');
        expect(summary).toContain('ACTION NEEDED');
        expect(summary).toContain('#1431');
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it('comments on an existing open alert on repeat failure instead of creating a duplicate', () => {
      const { gh, calls } = fakeGh([
        {
          number: 500,
          title: TRACKER_HYGIENE_TITLE,
          body: `${TRACKER_HYGIENE_MARKER}\nprevious run`,
          labels: [{ name: 'ci' }],
        },
        {
          number: 1432,
          title: 'Confirm Dependabot alerts and secret scanning are on (and decide for the private repo)',
          labels: [{ name: 'ci' }],
        },
      ]);

      const { alertAction } = runTrackerHygiene({
        runUrl: RUN_URL,
        gh,
        summaryPath: undefined,
        log: quiet,
      });

      expect(alertAction).toBe('commented');
      expect(calls.some((args) => args[0] === 'issue' && args[1] === 'create')).toBe(false);
      const commentCall = calls.find((args) => args[0] === 'issue' && args[1] === 'comment');
      expect(commentCall?.slice(0, 3)).toEqual(['issue', 'comment', '500']);
      expect(commentCall?.join(' ')).toContain('#1432');
    });

    it('closes the open alert when checks pass again, and does nothing when already clean', () => {
      const cleanWithAlert = fakeGh([
        {
          number: 500,
          title: TRACKER_HYGIENE_TITLE,
          body: `${TRACKER_HYGIENE_MARKER}\nprevious failure`,
          labels: [{ name: 'ci' }],
        },
        { number: 2010, title: 'Good first task', labels: [{ name: 'good first issue' }] },
        { number: 2011, title: 'Help wanted task', labels: [{ name: 'help wanted' }] },
      ]);

      const closedRun = runTrackerHygiene({
        runUrl: RUN_URL,
        gh: cleanWithAlert.gh,
        summaryPath: undefined,
        log: quiet,
      });
      expect(closedRun.result.ok).toBe(true);
      expect(closedRun.alertAction).toBe('closed');
      expect(cleanWithAlert.calls.at(-1)?.slice(0, 3)).toEqual(['issue', 'close', '500']);

      const cleanNoAlert = fakeGh([
        { number: 2010, title: 'Good first task', labels: [{ name: 'good first issue' }] },
        { number: 2011, title: 'Help wanted task', labels: [{ name: 'help wanted' }] },
      ]);

      const noopRun = runTrackerHygiene({
        runUrl: RUN_URL,
        gh: cleanNoAlert.gh,
        summaryPath: undefined,
        log: quiet,
      });
      expect(noopRun.result.ok).toBe(true);
      expect(noopRun.alertAction).toBe('none');
      expect(cleanNoAlert.calls.every((args) => args[0] === 'issue' && args[1] === 'list')).toBe(true);
    });

    it('formats a clean PASS report without remediation commands', () => {
      const report = formatHygieneReport({
        ok: true,
        totalOpenIssues: 2,
        goodFirstIssueCount: 1,
        helpWantedCount: 1,
        minGoodFirstIssue: 1,
        minHelpWanted: 1,
        privateRepoIssues: [],
        violations: [],
      });

      expect(report).toContain('Status: **PASS**');
      expect(report).not.toContain('Maintainer remediation steps');
    });
  });
});
