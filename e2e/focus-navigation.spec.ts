/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { installSyntheticCamera, relayFrames } from './utils/opticalLink';

test.describe('Focus Management & Keyboard Navigation', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('main[data-hydrated="true"]');
  });

  test('Tab sequences cycle correctly within the dialog panel (focus trap)', async ({ page }) => {
    // Wait for the lazy-loaded Color controls to be rendered and visible
    const fgTextInput = page.locator('input[aria-label="Foreground Hex Code"]');
    await fgTextInput.waitFor({ state: 'visible' });

    // 1. Trigger the Scan Safety Warning Modal by setting low contrast colors via native input prototype setter
    await page.locator('#fg-color').evaluate((el: any) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(el, '#e0e0e0');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await page.locator('#bg-color').evaluate((el: any) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(el, '#ffffff');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });

    // Wait for the low contrast warning message to be visible
    const warningAlert = page.getByText(/The contrast ratio is low/i).first();
    await expect(warningAlert).toBeVisible();

    // Opening the download options is never gated, even for an unsafe QR.
    await page.getByRole('button', { name: 'Download options' }).click();
    await expect(page.getByRole('group', { name: 'Download options' })).toBeVisible();
    await expect(page.getByText('This Code May Not Scan')).not.toBeVisible();

    // Downloading triggers the safety gate Modal.
    await page.getByRole('button', { name: 'Download PNG' }).click();

    // The modal should appear
    const modalTitle = page.getByText('This Code May Not Scan');
    await expect(modalTitle).toBeVisible();

    // The first focusable element (Close button 'Close modal') should be focused automatically
    const closeBtn = page.getByRole('button', { name: 'Close modal' });
    await expect(closeBtn).toBeFocused();

    // 2. Tab key sequence navigation cycles through the modal elements
    // Tab -> the primary action: the one-tap fix for the top problem, or Go back
    await page.keyboard.press('Tab');
    const primaryBtn = page.getByRole('button', { name: /^(Go back|Use black on white|Use high error correction|Use the standard pattern|Shrink the logo)$/ });
    await expect(primaryBtn).toBeFocused();

    // Tab -> Export Anyway button
    await page.keyboard.press('Tab');
    const exportAnywayBtn = page.getByRole('button', { name: 'Export anyway' });
    await expect(exportAnywayBtn).toBeFocused();

    // Tab again -> Cycles back to Close button
    await page.keyboard.press('Tab');
    await expect(closeBtn).toBeFocused();

    // Shift+Tab -> Cycles backward to Export Anyway button
    // Using down('Shift') + press('Tab') + up('Shift') for flawless cross-browser compatibility
    await page.keyboard.down('Shift');
    await page.keyboard.press('Tab');
    await page.keyboard.up('Shift');
    await expect(exportAnywayBtn).toBeFocused();

    // Close the modal to cleanly exit
    await closeBtn.click();
    await expect(modalTitle).not.toBeVisible();
  });

  test('QR types are links: Tab moves between them and arrow keys are not intercepted', async ({ page }) => {
    const typeNav = page.getByRole('navigation', { name: 'QR code types' });
    const urlLink = typeNav.getByRole('link', { name: 'URL' });
    await expect(urlLink).toHaveAttribute('aria-current', 'page');
    await urlLink.focus();

    // Arrow keys leave focus and the route alone
    await page.keyboard.press('ArrowRight');
    await expect(urlLink).toBeFocused();
    await expect(page).toHaveURL(/\/$/);

    // Tab reaches the next type link in document order
    await page.keyboard.press('Tab');
    await expect(typeNav.getByRole('link', { name: 'Text' })).toBeFocused();
  });

  test('Choosing a QR type navigates to its route and the URL, current link and panel agree', async ({ page }) => {
    await page.getByRole('navigation', { name: 'QR code types' }).getByRole('link', { name: 'WiFi' }).click();
    await expect(page).toHaveURL(/\/wifi-qr-code$/);
    await page.waitForSelector('main[data-hydrated="true"]');
    await expect(page.getByRole('navigation', { name: 'QR code types' }).getByRole('link', { name: 'WiFi' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByLabel('Network Name (SSID)')).toBeVisible();
    await expect(page.locator('[role="status"]').first()).toHaveText('WiFi input loaded');
  });
});

test.describe('Keyboard-only create, preview and download (#1354)', () => {
  test('a Wi-Fi code can be filled in and downloaded with Tab, typing and Enter alone', async ({ page }) => {
    // Force the anchor-download fallback so Playwright observes a download event.
    await page.addInitScript(() => Reflect.deleteProperty(window, 'showSaveFilePicker'));
    await page.goto('/wifi-qr-code');
    await page.waitForSelector('main[data-hydrated="true"]');

    const ssid = page.getByLabel('Network Name (SSID)');
    const password = page.getByRole('textbox', { name: 'Password' });
    const download = page.getByRole('button', { name: 'Download PNG' });

    /** Presses Tab until the locator has focus, failing after a fixed number of stops. */
    const tabTo = async (target: typeof ssid): Promise<void> => {
      for (let stop = 0; stop < 40; stop++) {
        await page.keyboard.press('Tab');
        if (await target.evaluate((el) => el === document.activeElement)) return;
      }
      throw new Error('Tab never reached the control');
    };

    await tabTo(ssid);
    await page.keyboard.type('CafeGuest');
    await tabTo(password);
    await page.keyboard.type('hunter22');
    await expect(page.getByTestId('scannability-verdict')).toHaveText('Scans reliably', { timeout: 15000 });

    await tabTo(download);
    const saved = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    expect((await saved).suggestedFilename()).toBe('wifi-CafeGuest.png');
  });
});

test.describe('Focus Not Obscured — sticky headers, docked bars, and overlays (WCAG 2.2 SC 2.4.11)', () => {
  /** Measures the active element and a given overlay element in viewport coordinates. */
  async function measureActiveAgainstOverlay(page: Page, overlaySelector: string) {
    return page.evaluate((selector) => {
      const active = document.activeElement;
      const overlay = document.querySelector(selector);
      if (!active || !overlay) return null;
      const activeRect = active.getBoundingClientRect();
      const overlayRect = overlay.getBoundingClientRect();
      return {
        activeTag: active.tagName.toLowerCase(),
        activeId: active.id,
        activeTop: activeRect.top,
        activeBottom: activeRect.bottom,
        overlayTop: overlayRect.top,
        overlayBottom: overlayRect.bottom,
        overlayHeight: overlayRect.height,
        scrollPaddingTop: getComputedStyle(document.documentElement).scrollPaddingTop,
        scrollPaddingBottom: getComputedStyle(document.documentElement).scrollPaddingBottom,
        stickyHeaderVar: document.documentElement.style.getPropertyValue('--sticky-header-offset').trim(),
      };
    }, overlaySelector);
  }

  test('desktop Shift+Tab keeps focused controls clear of the sticky header on generator and file transfer pages', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    for (const route of ['/', '/file-transfer']) {
      await page.goto(route);
      await page.waitForSelector('main[data-hydrated="true"]');

      const stickyHeader = page.locator('[data-sticky-header]');
      await expect(stickyHeader).toBeVisible();

      // Verify ResizeObserver published header height + 16px breathing room to --sticky-header-offset.
      const headerBox = await stickyHeader.boundingBox();
      expect(headerBox).not.toBeNull();
      const expectedOffset = `${Math.ceil(headerBox!.height) + 16}px`;
      await expect
        .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--sticky-header-offset').trim()))
        .toBe(expectedOffset);

      // Scroll down so the sticky header is pinned at top=0, focus the last control inside <aside>,
      // and Shift+Tab upward through earlier controls (e.g. #url-input).
      const asideControls = page
        .locator('aside button:visible, aside input:visible, aside a:visible')
        .filter({ hasNot: page.locator('[data-sticky-header] *') });
      const lastAsideControl = asideControls.last();
      await lastAsideControl.focus();
      await page.evaluate(() => window.scrollTo(0, 450));

      let checkedControls = 0;
      for (let step = 0; step < 30; step++) {
        await page.keyboard.press('Shift+Tab');
        const info = await measureActiveAgainstOverlay(page, '[data-sticky-header]');
        if (!info) continue;
        // Only check controls inside the scrollable control column (below the sticky header's pinned region).
        const inAside = await page.evaluate(() => {
          const active = document.activeElement;
          const header = document.querySelector('[data-sticky-header]');
          return Boolean(active?.closest('aside') && !header?.contains(active));
        });
        if (!inAside) break;
        expect(info.activeTop, `${route} step ${step} (${info.activeTag}#${info.activeId})`).toBeGreaterThanOrEqual(
          info.overlayBottom - 1,
        );
        checkedControls++;
      }
      expect(checkedControls, `${route} should verify controls in aside`).toBeGreaterThan(0);
    }
  });

  test('desktop ResizeObserver updates --sticky-header-offset when header wraps at 200% text scale', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/file-transfer');
    await page.waitForSelector('main[data-hydrated="true"]');

    const initialOffset = await page.evaluate(() =>
      Number.parseFloat(document.documentElement.style.getPropertyValue('--sticky-header-offset')),
    );
    expect(initialOffset).toBeGreaterThan(100);

    // Simulate 200% text scaling so the sticky header wraps and grows taller.
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });

    await expect
      .poll(() =>
        page.evaluate(() => Number.parseFloat(document.documentElement.style.getPropertyValue('--sticky-header-offset'))),
      )
      .toBeGreaterThan(initialOffset + 20);

    // Scroll down and focus an earlier control; it must remain completely below the taller sticky header.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const firstAsideInput = page.locator('aside input, aside button').filter({ hasNot: page.locator('[data-sticky-header] *') }).first();
    await firstAsideInput.focus();
    const info = await measureActiveAgainstOverlay(page, '[data-sticky-header]');
    expect(info).not.toBeNull();
    expect(info!.activeTop).toBeGreaterThanOrEqual(info!.overlayBottom - 1);
  });

  test('mobile /free-forever footer link scrolls completely above the fixed ExportBar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.waitForSelector('main[data-hydrated="true"]');

    const exportBar = page.getByTestId('export-actions');
    await expect(exportBar).toHaveAttribute('data-docked-bar', 'true');

    const footer = page.getByTestId('app-footer');
    const footerPaddingBottom = await footer.evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingBottom));
    const barBox = await exportBar.boundingBox();
    expect(barBox).not.toBeNull();
    expect(footerPaddingBottom).toBeGreaterThanOrEqual(barBox!.height);

    // Focus the /free-forever link at the bottom of AppFooter and scroll it into view via keyboard/focus.
    const freeForeverLink = footer.locator('a[href="/free-forever"]').last();
    await freeForeverLink.scrollIntoViewIfNeeded();
    await freeForeverLink.focus();

    const info = await measureActiveAgainstOverlay(page, '[data-testid="export-actions"]');
    expect(info).not.toBeNull();
    expect(info!.activeBottom, '/free-forever link must clear ExportBar').toBeLessThanOrEqual(info!.overlayTop + 1);
  });

  test('receiver feedback overlay reserves bottom clearance and collapses via Escape or button without moving focus', async ({ page: receiver, context, browserName }) => {
    // Same limit as the other synthetic-camera tests (file-transfer.spec.ts, scanner.spec.ts).
    test.skip(browserName !== 'chromium', 'synthetic camera relay is Chromium-only');
    await installSyntheticCamera(context);
    const sender = await context.newPage();
    await sender.setViewportSize({ width: 1400, height: 1000 });
    await receiver.setViewportSize({ width: 1280, height: 800 });

    // Start sender with multi-code + receiver steering enabled.
    await sender.goto('/file-transfer');
    await sender.waitForSelector('main[data-hydrated="true"]');
    // Use a multi-frame payload so the transfer stays in progress while checking the
    // feedback overlay, avoiding a race where TransferComplete mounts and focuses its heading.
    await sender.getByLabel('Choose a file to send').setInputFiles({
      name: 'stream.bin',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32 * 1024),
    });
    await sender.getByRole('button', { name: 'Advanced', exact: true }).click();
    await sender.getByText('Several codes per frame (preview)', { exact: true }).click();
    await sender.getByText('Let the receiver steer (preview)', { exact: true }).click();
    await sender.getByRole('button', { name: 'Start transfer' }).click();
    await expect(sender.getByRole('button', { name: 'Stop transfer' })).toBeVisible({ timeout: 20_000 });

    // Open receiver with multi-code + steering enabled and start camera.
    await receiver.goto('/file-transfer/receive');
    await receiver.waitForSelector('main[data-hydrated="true"]');
    await receiver.getByRole('button', { name: 'Advanced', exact: true }).click();
    await receiver.getByText('Read several codes per frame (preview)', { exact: true }).click();
    await receiver.getByText('Help the sender pick its speed (preview)', { exact: true }).click();
    await receiver.getByRole('button', { name: 'Start camera' }).click();
    await expect(receiver.getByRole('button', { name: 'Stop camera' })).toBeVisible();

    // Relay frames until the feedback overlay appears.
    await relayFrames(sender, receiver, {
      until: () => receiver.getByTestId('feedback-overlay').isVisible(),
      timeoutMs: 30_000,
    });

    const overlay = receiver.getByTestId('feedback-overlay');
    const canvas = receiver.getByTestId('feedback-code');
    await expect(overlay).toHaveAttribute('data-bottom-overlay', '');
    await expect(canvas).toBeVisible();

    // Verify 10rem (160px) bottom clearance is applied to html and AppFooter while expanded.
    const clearance = await receiver.evaluate(() => ({
      scrollPaddingBottom: Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
      footerPaddingBottom: Number.parseFloat(
        getComputedStyle(document.querySelector('[data-testid="app-footer"]')!).paddingBottom,
      ),
    }));
    expect(clearance.scrollPaddingBottom).toBeGreaterThanOrEqual(159);
    expect(clearance.footerPaddingBottom).toBeGreaterThanOrEqual(159);

    // Focus the /free-forever link in AppFooter and verify it stays clear above the feedback overlay.
    const freeForeverLink = receiver.getByTestId('app-footer').locator('a[href="/free-forever"]').last();
    await freeForeverLink.scrollIntoViewIfNeeded();
    await freeForeverLink.focus();
    const info = await measureActiveAgainstOverlay(receiver, '[data-testid="feedback-overlay"]');
    expect(info).not.toBeNull();
    expect(info!.activeBottom).toBeLessThanOrEqual(info!.overlayTop + 1);

    // Press Escape: feedback canvas hides without moving keyboard focus from /free-forever.
    await receiver.keyboard.press('Escape');
    await expect(canvas).not.toBeVisible();
    await expect(overlay).not.toHaveAttribute('data-bottom-overlay');
    await expect(freeForeverLink).toBeFocused();

    // Re-expand via button, then collapse via button.
    await receiver.getByRole('button', { name: 'Show feedback code' }).click();
    await expect(canvas).toBeVisible();
    await expect(overlay).toHaveAttribute('data-bottom-overlay', '');

    await receiver.getByRole('button', { name: 'Hide feedback code' }).click();
    await expect(canvas).not.toBeVisible();
    await expect(overlay).not.toHaveAttribute('data-bottom-overlay');

    await sender.close();
  });
});
