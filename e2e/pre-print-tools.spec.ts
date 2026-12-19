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

import { test, expect } from './fixtures';
import { renderPhoto } from '../tests/utils/photoFixture';
import { loadQrEncoder } from '../src/packages/qr-matrix/encoder';
import { QRErrorCorrectionLevel } from '../src/packages/core/types';

/** Builds a clean black-on-white SVG QR code with a 4-module quiet zone. */
async function buildSvgQr(payload: string): Promise<Buffer> {
  const encoder = await loadQrEncoder();
  const symbol = encoder.create(payload, { errorCorrectionLevel: QRErrorCorrectionLevel.M });
  const size = symbol.modules.size;
  const margin = 4;
  const total = size + margin * 2;
  const segments: string[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (symbol.modules.get(row, col)) {
        segments.push(`M${col + margin} ${row + margin}h1v1h-1z`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="400" height="400" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${segments.join('')}" fill="#000000"/></svg>`;
  return Buffer.from(svg, 'utf-8');
}

test.describe('Pre-print diagnostics, bidirectional sizing, and volatile handoff', () => {
  test('checks an SVG QR code with print simulation, shows preview/diagnostics, and accepts a result-state drop', async ({ page }) => {
    const svgBuffer = await buildSvgQr('https://qrcraftly.com/svg-print-check');
    await page.goto('/qr-code-checker');
    await page.waitForSelector('main[data-hydrated="true"]');

    await page.getByLabel('Choose a picture of a QR code').setInputFiles({
      name: 'print-proof.svg',
      mimeType: 'image/svg+xml',
      buffer: svgBuffer,
    });

    await expect(page.getByTestId('scan-result-host')).toHaveText('qrcraftly.com', { timeout: 20_000 });
    await expect(page.getByTestId('scannability-verdict')).toHaveText('Scans reliably');
    await expect(page.getByTestId('checker-preview')).toBeVisible();
    await expect(page.getByTestId('checker-corner-overlay')).toBeVisible();
    const diagnostics = page.getByTestId('checker-diagnostics');
    await expect(diagnostics).toBeVisible();
    await expect(diagnostics).toContainText(':1');
    await expect(diagnostics).toContainText('Clear margin');
    await expect(diagnostics).toContainText('cm');

    // Drop a replacement JPEG directly onto the result state without clicking "Scan another".
    const replacementJpeg = await renderPhoto(page, 'https://example.org/dropped-replacement', { width: 640, height: 640, modulePx: 8 });
    await page.evaluate(async (base64) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const file = new File([bytes], 'replacement.jpg', { type: 'image/jpeg' });
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      const target = document.querySelector('[data-testid="qr-checker"]');
      if (!target) throw new Error('qr-checker container missing');
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    }, replacementJpeg.toString('base64'));

    await expect(page.getByTestId('scan-result-host')).toHaveText('example.org', { timeout: 20_000 });
  });

  test('supports forward/reverse sizing, exact numeric input, unit toggle, and volatile-memory generator handoff', async ({ page }) => {
    await page.goto('/qr-code-size-calculator');
    await page.waitForSelector('main[data-hydrated="true"]');

    await expect(page.getByTestId('recommended-width')).toBeVisible({ timeout: 15_000 });

    // Switch to Imperial units and verify exact numeric input sync.
    await page.getByRole('radio', { name: 'Imperial (in / ft)' }).click();
    await expect(page.getByTestId('recommended-width')).toContainText('in (');

    // Switch to reverse sizing mode and enter exact available width.
    await page.getByRole('radio', { name: 'From available width' }).click();
    const exactWidth = page.getByTestId('exact-width-input');
    await exactWidth.fill('4');
    await expect(page.getByTestId('max-scan-distance')).toContainText('ft (');

    // Set custom content + High error correction and hand off to generator in volatile memory only.
    const handoffUrl = 'https://qrcraftly.com/volatile-size-handoff';
    await page.getByLabel('What the code will hold').fill(handoffUrl);
    await page.getByRole('radio', { name: 'High (H)' }).click();
    await page.getByRole('button', { name: /Open in generator/i }).click();

    await expect(page).toHaveURL(/\/$/);
    expect(page.url()).not.toContain('volatile-size-handoff');
    expect(page.url()).not.toContain('?');
    expect(page.url()).not.toContain('#');
    await expect(page.locator('#url-input')).toHaveValue(handoffUrl);
  });
});
