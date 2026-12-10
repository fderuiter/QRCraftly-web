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

/**
 * Captures the README screenshots from the built site, in light and dark, as WebP files in
 * `docs/assets/screenshots/`. Run `pnpm build` first, then `pnpm run readme:capture`.
 *
 * The script serves `dist/` with Vite's own preview server on a free port, drives the real app
 * with Playwright's Chromium and fixed demo content (no network, no seeded storage), and encodes
 * WebP inside the browser with `canvas.toBlob`, so it needs no image tool. The README Assets
 * workflow runs it on a CI runner and commits what changed.
 */

import fs from 'fs';
import path from 'path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { preview } from 'vite';

const repoRoot = path.join(import.meta.dirname, '..');
export const OUTPUT_DIR = path.join(repoRoot, 'docs', 'assets', 'screenshots');
export const VIEWPORT = { width: 1280, height: 800 } as const;
export const THEMES = ['light', 'dark'] as const;
export const WEBP_QUALITY = 0.82;
/** The demo link every capture encodes. It is the site's own address, so nothing personal shows. */
export const DEMO_URL = 'https://qrcraftly.com';

type Theme = (typeof THEMES)[number];

interface Shot {
  /** File name stem: `<name>-<theme>.webp`. */
  name: string;
  /** Drives the page into the state to capture, then returns the PNG. */
  capture: (page: Page, base: string) => Promise<Buffer>;
}

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: 'load' });
  await page.locator('main[data-hydrated="true"]').waitFor({ timeout: 30_000 });
}

/** Scrolls the window and every scrolled panel back to the top and drops focus rings. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    for (const element of document.querySelectorAll('*')) {
      if (element.scrollTop > 0) element.scrollTop = 0;
    }
    window.scrollTo(0, 0);
  });
}

async function makeStyledCode(page: Page, base: string): Promise<void> {
  await open(page, `${base}/`);
  await page.getByLabel('Website URL').fill(DEMO_URL);
  // A click that lands while the URL edit is still settling can be undone by it, so retry
  // until the preset reads as selected.
  const teal = page.getByRole('radio', { name: 'Select Teal Brand theme' });
  for (let attempt = 0; attempt < 5 && (await teal.getAttribute('aria-checked')) !== 'true'; attempt += 1) {
    await teal.click();
    await page.waitForTimeout(500);
  }
  if ((await teal.getAttribute('aria-checked')) !== 'true') throw new Error('The Teal Brand colour preset did not apply.');
  await settle(page);
  await page.getByTestId('scannability-verdict').getByText('Scans reliably').waitFor({ timeout: 30_000 });
}

export const SHOTS: Shot[] = [
  {
    name: 'generator',
    capture: async (page, base) => {
      await makeStyledCode(page, base);
      return page.screenshot();
    },
  },
  {
    name: 'checker',
    capture: async (page, base) => {
      await makeStyledCode(page, base);
      const code = await page.getByTestId('qr-stage').screenshot();
      await open(page, `${base}/qr-code-checker`);
      await page.getByLabel('Choose a picture of a QR code').setInputFiles({ name: 'qrcraftly.png', mimeType: 'image/png', buffer: code });
      await page.getByTestId('scan-result-host').getByText('qrcraftly.com').waitFor({ timeout: 30_000 });
      await settle(page);
      return page.screenshot();
    },
  },
  {
    name: 'transfer',
    capture: async (page, base) => {
      await open(page, `${base}/file-transfer`);
      const notes = 'QRCraftly file transfer demo.\n'.repeat(400);
      await page.locator('input[type="file"]').first().setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(notes) });
      await page.getByText('Start transfer').first().waitFor({ timeout: 30_000 });
      await settle(page);
      return page.screenshot();
    },
  },
  {
    name: 'arcade',
    capture: async (page, base) => {
      await open(page, `${base}/arcade`);
      await page.getByText('Still scans').first().waitFor({ timeout: 30_000 });
      await settle(page);
      return page.screenshot();
    },
  },
];

/** Re-encodes a PNG as WebP in the page, so the script needs no image library. */
async function toWebp(page: Page, png: Buffer): Promise<Buffer> {
  const encoded = await page.evaluate(
    async ({ data, quality }) => {
      // The site's CSP blocks fetch() of data: URLs, so the PNG is decoded from bytes.
      const raw = atob(data);
      const pngBytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) pngBytes[i] = raw.charCodeAt(i);
      const bitmap = await createImageBitmap(new Blob([pngBytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No 2D canvas context');
      context.drawImage(bitmap, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    { data: png.toString('base64'), quality: WEBP_QUALITY },
  );
  return Buffer.from(encoded, 'base64');
}

async function captureTheme(browser: Browser, base: string, theme: Theme, only: Set<string>): Promise<string[]> {
  const written: string[] = [];
  for (const shot of SHOTS) {
    if (only.size > 0 && !only.has(shot.name)) continue;
    const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: theme, reducedMotion: 'reduce', deviceScaleFactor: 1 });
    const page = await context.newPage();
    try {
      const png = await shot.capture(page, base);
      const webp = await toWebp(page, png);
      const file = path.join(OUTPUT_DIR, `${shot.name}-${theme}.webp`);
      fs.writeFileSync(file, webp);
      written.push(`${path.relative(repoRoot, file).split(path.sep).join('/')} (${(webp.length / 1024).toFixed(1)} KB)`);
    } finally {
      await context.close();
    }
  }
  return written;
}

/**
 * Renders `docs/assets/social-preview.svg` to the 1280x640 PNG that GitHub's Social preview
 * setting takes (it does not accept SVG). The light palette is used, as on most link cards.
 */
async function renderSocialPreview(browser: Browser): Promise<string> {
  const source = path.join(repoRoot, 'docs', 'assets', 'social-preview.svg');
  const target = path.join(repoRoot, 'docs', 'assets', 'social-preview.png');
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, colorScheme: 'light', deviceScaleFactor: 1 });
  try {
    await page.setContent(`<style>html,body{margin:0}</style>${fs.readFileSync(source, 'utf8')}`);
    fs.writeFileSync(target, await page.screenshot({ type: 'png' }));
  } finally {
    await page.close();
  }
  return `docs/assets/social-preview.png (${(fs.statSync(target).size / 1024).toFixed(1)} KB)`;
}

async function main(): Promise<void> {
  if (!fs.existsSync(path.join(repoRoot, 'dist', 'client', 'index.html')) && !fs.existsSync(path.join(repoRoot, 'dist', 'index.html'))) {
    throw new Error('No build found in dist/. Run `pnpm build` first.');
  }
  const only = new Set(process.argv.slice(2));
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const server = await preview({ root: repoRoot, logLevel: 'warn', preview: { port: 4317, strictPort: false, host: '127.0.0.1' } });
  const base = (server.resolvedUrls?.local[0] ?? '').replace(/\/$/, '');
  if (!base) throw new Error('The preview server did not report a URL.');
  const browser = await chromium.launch();
  try {
    if (only.size === 0 || only.has('social-preview')) console.log(`[readme:capture] ${await renderSocialPreview(browser)}`);
    for (const theme of THEMES) {
      for (const line of await captureTheme(browser, base, theme, only)) console.log(`[readme:capture] ${line}`);
    }
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.httpServer.close(() => resolve()));
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('capture_readme_assets.ts')) {
  main().catch((error: unknown) => {
    console.error('[readme:capture]', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
