import { test, expect } from '@playwright/test';

test.describe('Scroll on route navigation', () => {
  test('client-side navigation scrolls to the top of the new page', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Scroll down on the home page so a bug would leave us mid-page after nav.
    await page.evaluate(() => window.scrollTo(0, 900));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);

    await page.getByRole('navigation').getByRole('link', { name: 'Features', exact: true }).click();
    await expect(page).toHaveURL(/\/features$/);
    await expect(page.getByRole('heading', { name: /All Features/i })).toBeVisible();

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('hash navigation scrolls to the matching element', async ({ page }) => {
    // Full load with hash (covers lazy Dashboard mount + hash scroll retries).
    await page.goto('/dashboard#network');
    await expect(page.locator('#network')).toBeVisible({ timeout: 10000 });

    const position = await page.evaluate(() => {
      const el = document.getElementById('network');
      if (!el) {
        return null;
      }
      const rect = el.getBoundingClientRect();
      return { top: rect.top, scrollY: window.scrollY };
    });

    expect(position).not.toBeNull();
    expect(position!.scrollY).toBeGreaterThan(0);
    // Sticky header (~64px); allow a little slack for layout.
    expect(position!.top).toBeGreaterThanOrEqual(0);
    expect(position!.top).toBeLessThan(160);
  });

  test('client-side redirect to a hash target scrolls to the section', async ({ page }) => {
    await page.goto('/features');
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

    // /timeline redirects to /dashboard#network (lazy page + hash).
    await page.goto('/timeline');
    await expect(page).toHaveURL(/\/dashboard#network/);
    await expect(page.locator('#network')).toBeVisible({ timeout: 10000 });

    const top = await page.evaluate(() => {
      const el = document.getElementById('network');
      return el ? el.getBoundingClientRect().top : null;
    });

    expect(top).not.toBeNull();
    expect(top!).toBeGreaterThanOrEqual(0);
    expect(top!).toBeLessThan(160);
  });

  test('in-app link click to another route resets scroll', async ({ page }) => {
    await page.goto('/features');
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => window.scrollTo(0, 700));

    await page.getByRole('navigation').getByRole('link', { name: 'FAQ', exact: true }).click();
    await expect(page).toHaveURL(/\/faq$/);
    await expect(
      page.getByRole('heading', { name: /Frequently Asked Questions/i }).first()
    ).toBeVisible();

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });
});
