import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ROUTES, gotoHydrated } from './utils/routes';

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
 * Audits visible interactive controls against WCAG 2.2 SC 2.5.8 (Target Size Minimum).
 * Flags any visible interactive control smaller than 24x24px unless it satisfies either:
 * - the inline-text-link exception (`<a>` with `display: inline`), or
 * - the 24px spacing exception (a 24px-diameter circle centered on the undersized target
 *   does not intersect any other interactive target or the 24px circle of another undersized target).
 */
async function findSc258TargetSizeViolations(page: Page, minPx = MIN_TARGET_PX): Promise<string[]> {
  return page.evaluate((threshold) => {
    const selector = [
      'a[href]',
      'button',
      'summary',
      'select',
      'textarea',
      'input:not([type="hidden"])',
      '[role="button"]',
      '[role="link"]',
      '[role="radio"]',
      '[role="tab"]',
      '[role="switch"]',
      '[role="menuitem"]',
      '[role="checkbox"]',
      '[role="slider"]',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', ');

    interface MeasuredTarget {
      el: HTMLElement;
      box: DOMRect;
      cx: number;
      cy: number;
      isUndersized: boolean;
      isInlineLink: boolean;
    }

    const targets: MeasuredTarget[] = [];

    for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      const style = getComputedStyle(el);
      if (style.visibility !== 'visible' || style.display === 'none' || style.opacity === '0') continue;
      if (el.closest('[inert], [hidden]')) continue;
      const enclosingDetails = el.closest('details');
      if (enclosingDetails && !enclosingDetails.open && !el.closest('summary')) continue;

      let box = el.getBoundingClientRect();
      // For checkboxes and radios wrapped in a <label>, the label itself is the interactive target.
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        const label = el.closest('label');
        if (label) box = label.getBoundingClientRect();
      }
      if (box.width <= 1 || box.height <= 1) continue; // visually hidden (sr-only) control

      const isInlineLink = (el.tagName === 'A' || el.getAttribute('role') === 'link') && style.display === 'inline';
      const isUndersized = box.width < threshold - 0.5 || box.height < threshold - 0.5;
      targets.push({
        el,
        box,
        cx: box.left + box.width / 2,
        cy: box.top + box.height / 2,
        isUndersized,
        isInlineLink,
      });
    }

    const radius = (threshold - 0.5) / 2;
    const radiusSq = radius * radius;
    const diameter = threshold - 0.5;
    const violations: string[] = [];

    for (const target of targets) {
      if (!target.isUndersized || target.isInlineLink) continue;

      let intersectsOther = false;
      for (const other of targets) {
        if (other === target || target.el.contains(other.el) || other.el.contains(target.el)) continue;

        // Check if target's 24px circle intersects `other`'s bounding box.
        const dx = Math.max(other.box.left - target.cx, 0, target.cx - other.box.right);
        const dy = Math.max(other.box.top - target.cy, 0, target.cy - other.box.bottom);
        if (dx * dx + dy * dy < radiusSq) {
          intersectsOther = true;
          break;
        }

        // Check if target's 24px circle intersects another undersized target's 24px circle.
        if (other.isUndersized && !other.isInlineLink) {
          if (Math.hypot(target.cx - other.cx, target.cy - other.cy) < diameter) {
            intersectsOther = true;
            break;
          }
        }
      }

      if (intersectsOther) {
        const name = target.el.getAttribute('aria-label') || target.el.textContent?.trim().slice(0, 30) || target.el.tagName;
        violations.push(
          `${target.el.tagName.toLowerCase()} "${name}" ${Math.round(target.box.width)}x${Math.round(target.box.height)} (< ${threshold}x${threshold}px)`
        );
      }
    }

    return violations;
  }, minPx);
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
  });
}
