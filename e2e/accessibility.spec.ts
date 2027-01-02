import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ROUTES, gotoHydrated } from './utils/routes';
import { findUndersizedTargets } from './utils/targetSize';

/**
 * Custom auditing helper that filters out native browser color input artifacts.
 * This prevents false-positive WCAG failures from empty or default color picker frames.
 */
async function runAccessibilityScan(page: Page) {
  // Let enter animations (the dialog fade and pop-in) finish, so axe measures final colours.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)))
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  const accessibilityScanResults = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .options({ rules: { 'label-content-name-mismatch': { enabled: true } } })
    .exclude('input[type="color"]') // Filter out native browser color pickers
    .analyze();

  return accessibilityScanResults;
}

/** Minimum target size in CSS pixels for WCAG 2.2 SC 2.5.8 (Target Size Minimum). */
const MIN_TARGET_PX = 24;

/**
 * Audits visible interactive controls against WCAG 2.2 SC 2.5.8 (Target Size Minimum),
 * auditing standalone links inside navigation, headings, list items, and table cells.
 */
async function findSc258TargetSizeViolations(page: Page, minPx = MIN_TARGET_PX): Promise<string[]> {
  return findUndersizedTargets(page, minPx, { allowSpacingException: true });
}

test.describe('Accessibility Suite', () => {
  test('dynamic UI patterns and accordions pass WCAG audits', async ({ page }) => {
    await page.goto('/');
    
    // Wait for the app to hydrate
    await page.waitForSelector('main[data-hydrated="true"]');

    // Expand accordion panels if any are present
    const accordions = await page.locator('button[aria-expanded="false"]').all();
    for (const accordion of accordions) {
      if (await accordion.isVisible()) {
        await accordion.click();
      }
    }

    // Wait for lazy-loaded accordion panels (such as AdvancedControls) to mount before scanning.
    await expect(page.getByText('Error Correction Level')).toBeVisible();
    
    // Run scan on expanded state
    const expandedScan = await runAccessibilityScan(page);
    expect(expandedScan.violations).toEqual([]);
    expect(await findSc258TargetSizeViolations(page)).toEqual([]);
    
    // Create custom-colored layouts and trigger a warning
    const fgColorInput = page.locator('input#fg-color');
    await fgColorInput.fill('#ffffff');

    const bgColorInput = page.locator('input#bg-color');
    await bgColorInput.fill('#ffffff');

    await page.getByText('Custom Eye Colors', { exact: true }).click();
    const eyeColorInput = page.locator('input#eye-frame-color');
    await eyeColorInput.fill('#ff0000');

    // Wait for contrast warning text
    await page.waitForSelector('text=Warning: The contrast ratio is low', { timeout: 5000 });

    // Trigger the warning modal by downloading
    await page.getByRole('button', { name: 'Download PNG' }).click();
    await page.waitForSelector('text=This Code May Not Scan', { timeout: 5000 });

    // Run scan on warning state
    const warningScan = await runAccessibilityScan(page);
    expect(warningScan.violations).toEqual([]);
  });
});

/*
 * Every route in both colour themes (#1057). The theme follows the system preference by
 * default, so emulating `prefers-color-scheme` switches it before the first paint.
 */
for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`Axe audit of every route (${colorScheme} theme)`, () => {
    test.use({ colorScheme });

    for (const route of ROUTES) {
      test(`${route} has no WCAG A/AA violations`, async ({ page }) => {
        await gotoHydrated(page, route);
        await page.waitForLoadState('networkidle');
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        const results = await runAccessibilityScan(page);
        expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
        expect(await findSc258TargetSizeViolations(page)).toEqual([]);
      });
    }

    test('/file-transfer with multi-file list and expanded settings has no WCAG A/AA or SC 2.5.8 violations', async ({ page }) => {
      await gotoHydrated(page, '/file-transfer');
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await page.getByLabel('Choose a file to send').setInputFiles([
        { name: 'alpha.txt', mimeType: 'text/plain', buffer: Buffer.from('a'.repeat(2200)) },
        { name: 'beta.txt', mimeType: 'text/plain', buffer: Buffer.from('b'.repeat(4700)) },
        { name: 'gamma.txt', mimeType: 'text/plain', buffer: Buffer.from('c'.repeat(7100)) },
      ]);
      await page.getByRole('button', { name: 'Advanced' }).click();
      await expect(page.getByRole('list', { name: 'Selected files' })).toBeVisible();
      const results = await runAccessibilityScan(page);
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
      expect(await findSc258TargetSizeViolations(page)).toEqual([]);
    });
  });
}
