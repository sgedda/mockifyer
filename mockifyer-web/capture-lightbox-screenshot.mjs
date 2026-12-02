import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  
  await page.goto('http://localhost:3000/dashboard#mcp-demo');
  await page.waitForLoadState('networkidle');
  
  const thumbnails = page.locator('figure img[src*="mcp-demo"]');
  const firstThumbnail = thumbnails.first();
  await firstThumbnail.click();
  
  const dialog = page.locator('[role="dialog"][aria-modal="true"]');
  await dialog.waitFor({ state: 'visible' });
  
  await page.waitForTimeout(500);
  
  await page.screenshot({ 
    path: 'lightbox-screenshot.png',
    fullPage: false
  });
  
  console.log('Screenshot saved to lightbox-screenshot.png');
  
  await browser.close();
})();
