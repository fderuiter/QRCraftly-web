import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describeRun, failingRuns, performanceMinimum } from '../../scripts/ci/lighthouse_failures.js';

const lhr = (url: string, score: number) => ({
  requestedUrl: url,
  finalDisplayedUrl: url,
  categories: { performance: { score } },
  audits: {
    'first-contentful-paint': { displayValue: '1.2 s', score: 0.95 },
    'largest-contentful-paint': { displayValue: '2.9 s', score: 0.8 },
    'total-blocking-time': { displayValue: '640 ms', score: 0.45 },
    'cumulative-layout-shift': { displayValue: '0', score: 1 },
    'speed-index': { displayValue: '1.5 s', score: 0.99 },
    'largest-contentful-paint-element': { details: { items: [{ items: [{ node: { snippet: '<h1 class="title">' } }] }] } },
    'layout-shifts': { details: { items: [{ score: 0.0421, node: { snippet: '<div id="qr-preview">' } }] } },
    'long-tasks': { details: { items: [{ duration: 412.4, startTime: 1503.2, url: 'http://localhost/assets/app.js' }] } },
    'bootup-time': { details: { items: [{ total: 820.6, url: 'http://localhost/assets/app.js' }] } },
  },
});

describe('scripts/ci/lighthouse_failures.js', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lhci-'));
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('reads the performance minimum from the config, defaulting to 0.9', () => {
    const config = path.join(tmp, 'lighthouserc.json');
    fs.writeFileSync(config, JSON.stringify({ ci: { assert: { assertions: { 'categories:performance': ['error', { minScore: 0.85 }] } } } }));
    expect(performanceMinimum(config)).toBe(0.85);
    expect(performanceMinimum(path.join(tmp, 'missing.json'))).toBe(0.9);
  });

  it('keeps only the runs under the minimum', () => {
    fs.writeFileSync(path.join(tmp, 'lhr-1.json'), JSON.stringify(lhr('http://localhost/whatsapp-qr-code/', 0.86)));
    fs.writeFileSync(path.join(tmp, 'lhr-2.json'), JSON.stringify(lhr('http://localhost/about/', 1)));
    fs.writeFileSync(path.join(tmp, 'manifest.json'), '[]');
    const runs = failingRuns(tmp, 0.9);
    expect(runs.map((run) => run.requestedUrl)).toEqual(['http://localhost/whatsapp-qr-code/']);
  });

  it('falls back to the uploaded report copies when no lhr files are left', () => {
    fs.writeFileSync(path.join(tmp, 'localhost-whatsapp.report.json'), JSON.stringify(lhr('http://localhost/whatsapp-qr-code/', 0.86)));
    expect(failingRuns(tmp, 0.9)).toHaveLength(1);
    expect(failingRuns(path.join(tmp, 'missing'), 0.9)).toEqual([]);
  });

  it('names the metrics, the LCP element, the shifts and the long tasks', () => {
    const text = describeRun(lhr('http://localhost/whatsapp-qr-code/', 0.86)).join('\n');
    expect(text).toContain('http://localhost/whatsapp-qr-code/: performance 0.86');
    expect(text).toContain('TBT 640 ms (score 0.45)');
    expect(text).toContain('LCP element: <h1 class="title">');
    expect(text).toContain('Layout shift 0.042: <div id="qr-preview">');
    expect(text).toContain('Long task 412 ms at 1503 ms: http://localhost/assets/app.js');
    expect(text).toContain('Script time 821 ms: http://localhost/assets/app.js');
  });
});
