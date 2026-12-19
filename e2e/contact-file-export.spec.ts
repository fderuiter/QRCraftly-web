/*
    QRCraftly
    Copyright (C) 2026 fderuiter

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

import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { serveLocalSite } from './utils/localSite';

async function download(page: Page, name: string) {
  const target = page.waitForEvent('download', { timeout: 10_000 });
  await page.getByRole('button', { name, exact: true }).click();
  const file = await target;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

const csv = 'Given Name,Phone,Postal Code\r\nZoë,+0123,00123\r\n,+0555,00001\r\nzoë,+0456,00124\r\n';

async function chooseCsv(page: Page) {
  await page.getByLabel('Contact spreadsheet').setInputFiles({
    name: 'contacts.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
  });
}

test('exports a typed contact and a contact edited after importing a vCard', async ({ page }) => {
  await page.goto('/vcard-qr-code');
  await page.waitForSelector('main[data-hydrated="true"]');
  await page.getByLabel('First Name').fill('Zoë');
  await page.getByLabel('QR contact format').selectOption('mecard');
  const typed = await download(page, 'Download contact file (.vcf)');
  expect(typed.bytes.toString()).toContain('VERSION:3.0\r\nN:;Zoë;;;\r\nFN:Zoë');

  await page.locator('input[type=file][accept*=".vcf"]').setInputFiles({
    name: 'sample.vcf',
    mimeType: 'text/vcard',
    buffer: Buffer.from('BEGIN:VCARD\r\nVERSION:3.0\r\nN:Rivera;Jane;;;\r\nFN:Jane Rivera\r\nEND:VCARD\r\n'),
  });
  await expect(page.getByLabel('Last Name')).toHaveValue('Rivera');
  await page.getByLabel('First Name').fill('Jo');
  const edited = await download(page, 'Download contact file (.vcf)');
  expect(edited.name).toBe('Jo Rivera.vcf');
  expect(edited.bytes.toString()).toContain('FN:Jo Rivera\r\nEND:VCARD\r\n');
});

test('downloads the Excel template and exports only reviewed contacts from a CSV', async ({ page }) => {
  await page.goto('/spreadsheet-to-vcf');
  await page.waitForSelector('main[data-hydrated="true"]');
  const template = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download Excel template' }).click();
  expect((await template).suggestedFilename()).toBe('contact-import.xlsx');

  await chooseCsv(page);
  await expect(page.getByText('2 valid · 1 excluded')).toBeVisible();
  await page.getByText('See excluded rows and how to fix them').click();
  await expect(page.getByText('Data row 2.', { exact: true })).toBeVisible();
  const vcf = await download(page, 'Download 2 valid contacts (.vcf)');
  expect(vcf.bytes.toString().match(/BEGIN:VCARD/g)).toHaveLength(2);
  expect(vcf.bytes.toString()).toContain('TEL;TYPE=CELL:+0123\r\nADR:;;;;;00123;');
  expect(vcf.bytes.toString()).not.toContain('+0555');
  const zip = await download(page, 'Download individual contact files (.zip)');
  expect(zip.bytes.toString()).toContain('Zoë.vcf');
  expect(zip.bytes.toString()).toContain('zoë-2.vcf');
  await page.getByLabel('First Name', { exact: true }).selectOption('');
  await expect(page.getByText('0 valid · 3 excluded')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download 0 valid contacts (.vcf)' })).toBeDisabled();
  await page.getByRole('button', { name: 'Clear spreadsheet' }).click();
  await expect(page.getByRole('button', { name: 'Choose spreadsheet' })).toBeFocused();
});

test('an unreadable replacement retires a pending spreadsheet and its old downloads', async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.csv') {
        await new Promise<void>((resolve) => window.addEventListener('release-test-file', () => resolve(), { once: true }));
      }
      return read.call(this);
    };
  });
  await page.goto('/spreadsheet-to-vcf');
  await page.waitForSelector('main[data-hydrated="true"]');
  await chooseCsv(page);
  await expect(page.getByText('2 valid · 1 excluded')).toBeVisible();
  const picker = page.getByLabel('Contact spreadsheet');
  await picker.setInputFiles({ name: 'slow.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByText('Reading slow.csv…')).toBeVisible();
  await picker.setInputFiles({ name: 'corrupt.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from([1, 2, 3]) });
  await expect(page.getByRole('alert')).toContainText('Could not read this workbook');
  await page.evaluate(() => window.dispatchEvent(new Event('release-test-file')));
  await expect(page.getByRole('alert')).toContainText('Could not read this workbook');
  await expect(page.getByRole('button', { name: /Download .*valid contacts/ })).toHaveCount(0);
});

test('reviews contact files at a narrow viewport with no axe violations', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/spreadsheet-to-vcf');
  await page.waitForSelector('main[data-hydrated="true"]');
  await chooseCsv(page);
  await expect(page.getByText('2 valid · 1 excluded')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include('main').analyze();
  expect(violations).toEqual([]);
});

test('can revisit the tool and export offline after using it once', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium' || Boolean(process.env.PLAYWRIGHT_TEST_BASE_URL), 'Needs a Chromium service worker and a stoppable local server');
  const site = await serveLocalSite();
  try {
    await page.goto(site.origin + '/spreadsheet-to-vcf');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForSelector('main[data-hydrated="true"]');
    await chooseCsv(page);
    await expect(page.getByText('2 valid · 1 excluded')).toBeVisible();
    await site.stop();
    await page.reload();
    await page.waitForSelector('main[data-hydrated="true"]');
    await chooseCsv(page);
    const file = await download(page, 'Download 2 valid contacts (.vcf)');
    expect(file.bytes.toString()).toContain('FN:Zoë');
  } finally {
    await site.dispose();
  }
});
