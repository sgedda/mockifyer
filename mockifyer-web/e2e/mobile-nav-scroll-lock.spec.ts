import { test, expect, type Page } from '@playwright/test';
import path from 'path';
import fs from 'fs';

const ARTIFACTS_DIR = path.join(
  process.env.CURSOR_ARTIFACTS_DIR || '/opt/cursor/artifacts',
  'mobile-nav-scroll-lock'
);

const VIEWPORTS = [
  { name: 'iPhone', width: 390, height: 844 },
  { name: 'Pixel', width: 412, height: 915 },
] as const;

async function openMobileMenu(page: Page): Promise<void> {
  const menuButton = page.getByRole('button', { name: /menu/i });
  await expect(menuButton).toBeVisible();
  await menuButton.click();
  await expect(page.getByTestId('mobile-nav-menu')).toBeVisible();
}

async function measureScrollLock(page: Page): Promise<{
  beforeOpen: number;
  whileOpen: number;
  afterAttempt: number;
  afterClose: number;
}> {
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.waitForTimeout(100);

  const beforeOpen = await page.evaluate(() => window.scrollY);
  await openMobileMenu(page);

  const whileOpen = await page.evaluate(() => window.scrollY);

  // User scroll attempts must not move the document behind the menu.
  await page.mouse.wheel(0, 800);
  await page.evaluate(() => {
    window.scrollBy(0, 500);
    document.documentElement.scrollTop += 500;
    document.body.scrollTop += 500;
  });
  await page.waitForTimeout(150);

  const afterAttempt = await page.evaluate(() => window.scrollY);

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('mobile-nav-menu')).toHaveCount(0);
  await page.waitForTimeout(100);

  const afterClose = await page.evaluate(() => window.scrollY);

  return { beforeOpen, whileOpen, afterAttempt, afterClose };
}

test.describe('Mobile nav scroll lock', () => {
  test.beforeAll(() => {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  });

  for (const viewport of VIEWPORTS) {
    test(`${viewport.name}: locks background scroll and restores scrollY`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/features');
      await page.waitForLoadState('networkidle');

      await page.evaluate(() => window.scrollTo(0, 400));
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, `${viewport.name.toLowerCase()}-before-menu.png`),
        fullPage: false,
      });

      const measured = await measureScrollLock(page);

      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, `${viewport.name.toLowerCase()}-after-close.png`),
        fullPage: false,
      });

      // Re-open briefly for an "menu open / locked" screenshot after restore checks.
      await openMobileMenu(page);
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, `${viewport.name.toLowerCase()}-menu-open.png`),
        fullPage: false,
      });
      await page.keyboard.press('Escape');

      const notePath = path.join(ARTIFACTS_DIR, `${viewport.name.toLowerCase()}-scrollY.json`);
      fs.writeFileSync(notePath, JSON.stringify({ viewport, ...measured }, null, 2));

      expect(measured.beforeOpen).toBeGreaterThan(100);
      // position:fixed lock reports ~0 while open; it must not change on scroll attempts.
      expect(measured.afterAttempt).toBe(measured.whileOpen);
      expect(measured.afterClose).toBe(measured.beforeOpen);
    });
  }

  test('closes on Escape and restores scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/features');
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => window.scrollTo(0, 350));
    const before = await page.evaluate(() => window.scrollY);

    await openMobileMenu(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('mobile-nav-menu')).toHaveCount(0);

    const after = await page.evaluate(() => window.scrollY);
    expect(after).toBe(before);
  });

  test('closes on backdrop tap below the menu panel', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/features');
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => window.scrollTo(0, 280));
    const before = await page.evaluate(() => window.scrollY);

    await openMobileMenu(page);
    const menuBox = await page.getByTestId('mobile-nav-menu').boundingBox();
    const backdropBox = await page.getByTestId('mobile-nav-backdrop').boundingBox();
    expect(menuBox).not.toBeNull();
    expect(backdropBox).not.toBeNull();

    const tapY = menuBox!.y + menuBox!.height + 24;
    expect(tapY).toBeLessThan(backdropBox!.y + backdropBox!.height);
    await page.mouse.click(backdropBox!.x + backdropBox!.width / 2, tapY);
    await expect(page.getByTestId('mobile-nav-menu')).toHaveCount(0);

    const after = await page.evaluate(() => window.scrollY);
    expect(after).toBe(before);
  });

  test('closes on navigation without leaving the menu open', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/features');
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => window.scrollTo(0, 300));

    await openMobileMenu(page);
    await page.getByTestId('mobile-nav-menu').getByRole('link', { name: 'FAQ', exact: true }).click();
    await expect(page).toHaveURL(/\/faq/);
    await expect(page.getByTestId('mobile-nav-menu')).toHaveCount(0);
  });

  for (const viewport of VIEWPORTS) {
    test(`${viewport.name}: menu panel scrolls while page scroll stays locked`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/features');
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => window.scrollTo(0, 320));
      const beforeOpen = await page.evaluate(() => window.scrollY);

      await openMobileMenu(page);
      const menu = page.getByTestId('mobile-nav-menu');

      const metrics = await menu.evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        scrollTopBefore: el.scrollTop,
      }));
      expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);

      await menu.evaluate((el) => {
        el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, 180);
      });
      await page.waitForTimeout(50);

      const afterMenuScroll = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="mobile-nav-menu"]');
        return {
          menuScrollTop: el instanceof HTMLElement ? el.scrollTop : -1,
          pageScrollY: window.scrollY,
        };
      });

      expect(afterMenuScroll.menuScrollTop).toBeGreaterThan(0);
      expect(afterMenuScroll.pageScrollY).toBe(0);

      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      const afterClose = await page.evaluate(() => window.scrollY);
      expect(afterClose).toBe(beforeOpen);
    });
  }
});
