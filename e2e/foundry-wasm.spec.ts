/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

/**
 * Cross-engine test for our Rust modules (#1182, ADR 0033). Each engine compiles a committed
 * module from the page's own origin, hands the compiled module to a worker the way the scanner
 * does (ADR 0023), runs the module's fixed battery there, and must return exactly the bytes Node
 * returns.
 */
import { createHash } from 'node:crypto';
import { isModemRequired } from '../scripts/utils/rustWorkspace.js';
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { runFountainBcurBattery, FOUNTAIN_BCUR_BATTERY_SHA256 } from '../tests/foundry/fountainBcurBattery';
import { runModemBattery, MODEM_BATTERY_SHA256 } from '../tests/foundry/modemBattery';
import { runOpticalSimBattery, OPTICAL_SIM_BATTERY_SHA256 } from '../tests/foundry/opticalSimBattery';
import { decodePrismFecJob, makePrismFecJob, runPrismFecBattery, PRISM_FEC_BATTERY_SHA256 } from '../tests/foundry/prismFecBattery';
import { runQrDecodeBattery, QR_DECODE_BATTERY_SHA256 } from '../tests/foundry/qrDecodeBattery';
import { runQrEncodeBattery, QR_ENCODE_BATTERY_SHA256 } from '../tests/foundry/qrEncodeBattery';
import { runSelftestBattery, SELFTEST_BATTERY_SHA256 } from '../tests/foundry/selftestBattery';

/**
 * Opens an empty page on the site's origin with no Content Security Policy. The site's own pages
 * require Trusted Types (#1172), which WebKit enforces even when Playwright bypasses the CSP, so a
 * plain `new Worker(url)` from test code would be refused there.
 */
async function openPolicyFreePage(page: Page): Promise<void> {
  await page.context().route('**/__foundry/blank', (route) => route.fulfill({ body: '<!doctype html><title>foundry</title>', contentType: 'text/html' }));
  await page.goto('/__foundry/blank');
}

const BATTERIES = [
  { module: 'selftest', battery: runSelftestBattery, sha256: SELFTEST_BATTERY_SHA256 },
  { module: 'qr-encode', battery: runQrEncodeBattery, sha256: QR_ENCODE_BATTERY_SHA256 },
  { module: 'qr-decode', battery: runQrDecodeBattery, sha256: QR_DECODE_BATTERY_SHA256 },
  { module: 'prism-fec', battery: runPrismFecBattery, sha256: PRISM_FEC_BATTERY_SHA256 },
  { module: 'modem', battery: runModemBattery, sha256: MODEM_BATTERY_SHA256 },
  { module: 'optical-sim', battery: runOpticalSimBattery, sha256: OPTICAL_SIM_BATTERY_SHA256 },
  { module: 'fountain-bcur', battery: runFountainBcurBattery, sha256: FOUNTAIN_BCUR_BATTERY_SHA256 },
];

for (const { module: name, battery, sha256 } of BATTERIES) {
  const moduleUrl = new URL(`../src/wasm/${name}.wasm`, import.meta.url);
  const modulePath = `/__foundry/${name}.wasm`;
  const workerPath = `/__foundry/${name}-worker.js`;
  // Read inside the test, not while Playwright collects the file: `modem.wasm` is built, not
  // committed, and the `@prod` smoke run collects every spec without building it.
  const readModule = (): Buffer => fs.readFileSync(moduleUrl);

  /** The worker: instantiates the module it is sent and runs the battery on it. */
  const workerSource = `const runBattery = ${battery.toString()};
onmessage = async (event) => {
  try {
    const { exports } = await WebAssembly.instantiate(event.data, {});
    const bytes = runBattery(exports);
    postMessage({ hex: Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('') });
  } catch (error) {
    postMessage({ error: String(error) });
  }
};`;

  test(`the ${name} module gives the same output in a worker as in Node`, async ({ page }) => {
    test.skip(
      name === 'modem' && !isModemRequired() && !fs.existsSync(moduleUrl),
      'src/wasm/modem.wasm is not built locally unless VITE_OPTICAL_MODEM=true or CI is set',
    );
    // Both files are served from the page's own origin, as the site serves its modules. A blob:
    // worker would not do: WebKit does not load one through Playwright's request interception.
    const moduleBytes = readModule();
    await page.context().route(`**${modulePath}`, (route) => route.fulfill({ body: moduleBytes, contentType: 'application/wasm' }));
    await page.context().route(`**${workerPath}`, (route) => route.fulfill({ body: workerSource, contentType: 'text/javascript' }));
    await openPolicyFreePage(page);

    const result = await page.evaluate(
      async ({ modulePath, workerPath }) => {
        const module = await WebAssembly.compileStreaming(fetch(new URL(modulePath, location.href)));
        const worker = new Worker(new URL(workerPath, location.href));
        try {
          return await new Promise<{ hex?: string; error?: string }>((resolve) => {
            worker.onmessage = (event) => resolve(event.data);
            worker.onmessageerror = () => resolve({ error: 'the compiled module could not be sent to the worker' });
            worker.onerror = (event) => resolve({ error: `worker failed: ${event.message || 'no message'}` });
            worker.postMessage(module);
          });
        } finally {
          worker.terminate();
        }
      },
      { modulePath, workerPath }
    );

    expect(result.error).toBeUndefined();
    expect(result.hex?.length ?? 0).toBeGreaterThan(0);
    const digest = createHash('sha256').update(Buffer.from(result.hex ?? '', 'hex')).digest('hex');
    expect(digest).toBe(sha256);
  });
}

/**
 * Prism's outer code across engines (#1141): Node encodes and drops a third of the symbols, and
 * each browser engine decodes what is left in a worker, as a receiver would, back to Node's bytes.
 */
test('the prism-fec module decodes in a worker what Node encoded', async ({ page }) => {
  const moduleBytes = fs.readFileSync(new URL('../src/wasm/prism-fec.wasm', import.meta.url));
  const { instance } = await WebAssembly.instantiate(moduleBytes, {});
  const { job, sources } = makePrismFecJob(instance.exports);
  const expected = createHash('sha256');
  for (const source of sources) expected.update(source);

  const modulePath = '/__foundry/prism-fec.wasm';
  const workerPath = '/__foundry/prism-fec-decode-worker.js';
  const workerSource = `const decode = ${decodePrismFecJob.toString()};
const fromHex = (hex) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
onmessage = async (event) => {
  try {
    const { module, blocks } = event.data;
    const { exports } = await WebAssembly.instantiate(module, {});
    const bytes = decode(exports, { blocks: blocks.map((block) => ({ ...block, symbols: fromHex(block.symbols) })) });
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    postMessage({ sha256: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('') });
  } catch (error) {
    postMessage({ error: String(error) });
  }
};`;
  await page.context().route(`**${modulePath}`, (route) => route.fulfill({ body: moduleBytes, contentType: 'application/wasm' }));
  await page.context().route(`**${workerPath}`, (route) => route.fulfill({ body: workerSource, contentType: 'text/javascript' }));
  await openPolicyFreePage(page);

  const blocks = job.blocks.map((block) => ({ ...block, symbols: Buffer.from(block.symbols).toString('hex') }));
  const result = await page.evaluate(
    async ({ modulePath, workerPath, blocks }) => {
      const module = await WebAssembly.compileStreaming(fetch(new URL(modulePath, location.href)));
      const worker = new Worker(new URL(workerPath, location.href));
      try {
        return await new Promise<{ sha256?: string; error?: string }>((resolve) => {
          worker.onmessage = (event) => resolve(event.data);
          worker.onerror = (event) => resolve({ error: `worker failed: ${event.message || 'no message'}` });
          worker.postMessage({ module, blocks });
        });
      } finally {
        worker.terminate();
      }
    },
    { modulePath, workerPath, blocks }
  );

  expect(result.error).toBeUndefined();
  expect(result.sha256).toBe(expected.digest('hex'));
});
