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

import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

// python's static server (used locally) adds a trailing slash to directory routes, so both forms are accepted.
const arcadeUrl = (mode?: string) => new RegExp(`/arcade/?${mode ? `\\?mode=${mode}` : ''}$`);

test.describe('QR Arcade', () => {
  test('switches between the two modes and keeps the mode in the URL', async ({ page }) => {
    await page.goto('/arcade');
    await page.waitForSelector('main[data-hydrated="true"]');
    await expect(page.getByRole('heading', { level: 1, name: 'QR Arcade & Durability Lab' })).toBeVisible();

    const tabs = page.getByRole('tablist', { name: 'Arcade mode' });
    const blaster = tabs.getByRole('tab', { name: 'Arcade Blaster' });
    const simulator = tabs.getByRole('tab', { name: 'Damage Simulator' });
    await expect(blaster).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('arcade-blaster-canvas')).toBeVisible();

    await simulator.click();
    await expect(simulator).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(arcadeUrl('simulator'));
    await expect(page.getByRole('button', { name: 'Reset Grid' }).first()).toBeAttached();

    // Arrow keys move between tabs (roving tabindex).
    await simulator.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(blaster).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(arcadeUrl('blaster'));

    await page.goto('/arcade?mode=simulator');
    await page.waitForSelector('main[data-hydrated="true"]');
    await expect(simulator).toHaveAttribute('aria-selected', 'true');
  });

  for (const [legacy, mode] of [
    ['/game', 'simulator'],
    ['/destroy-the-qr', 'blaster'],
  ] as const) {
    test(`redirects ${legacy} to the ${mode} mode`, async ({ page }) => {
      await page.goto(legacy);
      await expect(page).toHaveURL(arcadeUrl(mode));
      await page.waitForSelector('main[data-hydrated="true"]');
      await expect(page.getByRole('tab', { name: mode === 'simulator' ? 'Damage Simulator' : 'Arcade Blaster' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
    });
  }

  test('Stress Test in Arcade carries the design in memory, never in the URL', async ({ page }) => {
    const payload = 'https://example.com/arcade-e2e-handoff';
    await page.goto('/');
    await page.waitForSelector('main[data-hydrated="true"]');
    await page.locator('#url-input').fill(payload);

    await page.getByRole('button', { name: 'Stress Test in Arcade' }).click();
    await expect(page).toHaveURL(arcadeUrl());
    expect(page.url()).not.toContain('example.com');

    await expect(page.getByRole('textbox', { name: 'Target QR content' })).toHaveValue(payload);
    await expect(page.getByRole('button', { name: 'Use my generator design' })).toBeVisible();
  });

  test('Space toggles the damage explanation disclosure and Blaster keys require arena focus', async ({ page }) => {
    await page.goto('/arcade');
    await page.waitForSelector('main[data-hydrated="true"]');

    const summary = page.locator('summary', { hasText: 'What is this?' });
    const details = summary.locator('..');
    await expect(details).not.toHaveAttribute('open', '');

    await summary.focus();
    await page.keyboard.press('Space');
    await expect(details).toHaveAttribute('open', '');
    await page.keyboard.press('2');
    await expect(page.getByRole('radiogroup', { name: 'Blaster weapons' }).getByRole('radio', { name: '1 Plasma Blaster' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
    await expect(page.getByTestId('arcade-blasted')).toHaveText('0');

    await page.keyboard.press('Space');
    await expect(details).not.toHaveAttribute('open', '');

    const canvas = page.getByTestId('arcade-blaster-canvas');
    await canvas.focus();
    await page.keyboard.press('2');
    await expect(page.getByRole('radiogroup', { name: 'Blaster weapons' }).getByRole('radio', { name: '2 Thermal Laser' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
  });
});

test.describe('QR Arcade arena across the 1024px layout switch', () => {
  // A high-DPI screen, so a board left at its 1x logical size is measurably soft.
  test.use({ deviceScaleFactor: 2 });

  /** Reads whether the canvas's backing store matches its displayed size, and whether anything is painted. */
  const readBoard = (page: Page, testId: string) =>
    page.getByTestId(testId).evaluate((node) => {
      const canvas = node as HTMLCanvasElement;
      const rect = canvas.getBoundingClientRect();
      const sharp =
        canvas.width === Math.round(rect.width * window.devicePixelRatio) &&
        canvas.height === Math.round(rect.height * window.devicePixelRatio);
      const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data ?? new Uint8ClampedArray();
      let painted = false;
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] !== 0) {
          painted = true;
          break;
        }
      }
      return { sharp, painted, focused: document.activeElement === canvas };
    });

  for (const [mode, testId] of [
    ['simulator', 'arcade-simulator-canvas'],
    ['blaster', 'arcade-blaster-canvas'],
  ] as const) {
    test(`keeps the ${mode} board painted, sharp and focused when the window crosses 1024px`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/arcade?mode=${mode}`);
      await page.waitForSelector('main[data-hydrated="true"]');
      await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'cockpit');
      await expect.poll(() => readBoard(page, testId)).toEqual({ sharp: true, painted: true, focused: false });
      await page.getByTestId(testId).focus();

      for (const [width, layout] of [
        [800, 'stacked'],
        [1280, 'cockpit'],
      ] as const) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', layout);
        await expect.poll(() => readBoard(page, testId)).toEqual({ sharp: true, painted: true, focused: true });
      }
    });
  }
});
