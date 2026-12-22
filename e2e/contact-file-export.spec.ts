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
import { createZip } from '../src/packages/core/zip';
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
  const errorLog = await download(page, 'Export Error Log (CSV)');
  expect(errorLog.name).toBe('contacts-error-log.csv');
  expect(errorLog.bytes.toString()).toContain('Row Number,Category,Reason,Payload\r\n');
  expect(errorLog.bytes.toString()).toContain('2,excluded,');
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

test('switches contact file formats while leaving the QR setting alone', async ({ page }) => {
  await page.goto('/vcard-qr-code');
  await page.waitForSelector('main[data-hydrated="true"]');
  await page.getByLabel('First Name').fill('Zoë');
  const selector = page.getByLabel('Contact file format');
  const qr = page.getByLabel('QR contact format');
  const original = await qr.inputValue();
  for (const version of ['4.0', '2.1', 'mecard', '3.0']) {
    await selector.selectOption(version);
    const text = version === 'mecard';
    const file = await download(page, text ? 'Download MECard text (.txt)' : 'Download contact file (.vcf)');
    expect(file.name.normalize('NFC')).toBe('Zoë' + (text ? '.txt' : '.vcf'));
    expect(file.bytes.toString()).toContain(text ? 'MECARD:N:,Zoë;;' : 'VERSION:' + version + '\r\n');
    await expect(qr).toHaveValue(original);
  }
});

test('keeps each ZIP in review order and offers combined downloads only for vCards', async ({ page }) => {
  await page.goto('/spreadsheet-to-vcf');
  await page.waitForSelector('main[data-hydrated="true"]');
  await chooseCsv(page);
  for (const version of ['mecard', '4.0', '2.1']) {
    await page.getByLabel('Contact file format').selectOption(version);
    const text = version === 'mecard';
    const combined = 'Download 2 valid contacts (.vcf)';
    const zip = await download(page, text ? 'Download MECard text files (.zip)' : 'Download individual contact files (.zip)');
    const entries = zip.bytes.toString();
    const extension = text ? '.txt' : '.vcf';
    expect(entries).toContain('Zoë' + extension);
    expect(entries.indexOf('zoë-2' + extension)).toBeGreaterThan(entries.indexOf('Zoë' + extension));
    expect(entries).not.toContain('+0555');
    if (text) {
      expect(entries).toContain('MECARD:N:,Zoë;TEL:+0123;ADR:00123;;');
      await expect(page.getByRole('button', { name: combined })).toHaveCount(0);
    } else {
      const contents = (await download(page, combined)).bytes.toString();
      const cards = contents.split('END:VCARD\r\n');
      expect(cards).toHaveLength(3);
      for (const card of cards.slice(0, 2)) {
        expect(card).toContain('VERSION:' + version);
        expect(entries).toContain(card + 'END:VCARD\r\n');
      }
    }
  }
});

test('reviews a workbook locally and requires a choice for repeated phones', async ({ page }) => {
  await page.goto('/spreadsheet-to-vcf');
  await page.waitForSelector('main[data-hydrated="true"]');
  const leaks: string[] = [];
  page.on('request', request => {
    if ((request.url() + request.postData()).includes('SampleLocalContact')) leaks.push(request.method());
  });
  const rows = [['first_name', 'phone', 'phone'], ['SampleLocalContact', '0123', '0456']];
  const sheet = rows.map((row, i) => '<row r="' + (i + 1) + '">' + row.map((value, j) =>
    '<c r="' + 'ABC'[j] + (i + 1) + '" t="inlineStr"><is><t>' + value + '</t></is></c>').join('') + '</row>').join('');
  const workbook = createZip([
    { name: 'xl/workbook.xml', data: '<workbook/>' },
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData>' + sheet + '</sheetData></worksheet>' },
  ]);
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose spreadsheet' }).press('Enter');
  await (await picker).setFiles({ name: 'sample.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(workbook) });
  await expect(page.getByText(/1 field has multiple matching columns/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Phone', exact: true })).toHaveAttribute('href', '#contact-column-phone');
  await expect(page.getByLabel('Phone', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('1 valid · 0 excluded')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download 1 valid contact (.vcf)' })).toBeDisabled();
  await expect(page.getByText('Resolve 1 column conflict above before downloading.')).toBeVisible();
  await page.getByLabel('Phone', { exact: true }).selectOption({ label: '3 · phone' });
  await expect(page.getByLabel('Phone', { exact: true })).toHaveAttribute('aria-invalid', 'false');
  const contact = await download(page, 'Download 1 valid contact (.vcf)');
  expect(contact.bytes.toString()).toContain('TEL;TYPE=CELL:0456');
  expect(contact.bytes.toString()).not.toContain('0123');
  expect(leaks).toEqual([]);
});

test('imports a tab-delimited .txt contact file and links to /bulk-csv-qr-code', async ({ page }) => {
  await page.goto('/spreadsheet-to-vcf');
  await page.waitForSelector('main[data-hydrated="true"]');
  await expect(page.getByRole('link', { name: 'Open Bulk QR Code Generator' })).toHaveAttribute('href', '/bulk-csv-qr-code');
  await page.getByLabel('Contact spreadsheet').setInputFiles({
    name: 'team-contacts.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('first_name\tphone\r\nAda\t+15550001\r\n'),
  });
  await expect(page.getByText('Loaded team-contacts.txt.')).toBeVisible();
  await expect(page.getByText('1 valid · 0 excluded')).toBeVisible();
  const vcf = await download(page, 'Download 1 valid contact (.vcf)');
  expect(vcf.bytes.toString()).toContain('FN:Ada');
  expect(vcf.bytes.toString()).toContain('TEL;TYPE=CELL:+15550001');
});
