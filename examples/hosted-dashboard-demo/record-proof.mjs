import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const outDir = '/opt/cursor/artifacts';
const videoDir = path.join(outDir, 'hosted-demo-video-raw');
fs.mkdirSync(videoDir, { recursive: true });

async function setLane(scenario) {
  await fetch('http://127.0.0.1:3022/api/client-lanes/demo-visitor-1/scenario', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  });
}

const browser = await chromium.launch({
  executablePath: '/usr/local/bin/google-chrome',
  headless: true,
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: videoDir, size: { width: 1280, height: 800 } },
});
const page = await context.newPage();
await setLane('default');
await page.goto('http://127.0.0.1:5179/', { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Fetch via dashboard proxy' }).click();
await page.waitForFunction(() => document.getElementById('out')?.textContent?.includes('default scenario'));
await page.waitForTimeout(800);
await page.goto('http://127.0.0.1:3022/settings?clientId=demo-visitor-1#client-lanes', { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
const select = page.locator('select[aria-label="Scenario for demo-visitor-1"]');
if (await select.count()) {
  await select.selectOption('error');
} else {
  await setLane('error');
}
await page.waitForTimeout(800);
await page.goto('http://127.0.0.1:5179/', { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Fetch via dashboard proxy' }).click();
await page.waitForFunction(() => document.getElementById('out')?.textContent?.includes('error scenario'));
await page.waitForTimeout(1000);
await context.close();
await browser.close();
const files = fs.readdirSync(videoDir).filter((f) => f.endsWith('.webm'));
const src = path.join(videoDir, files[0]);
const dest = path.join(outDir, 'hosted-demo-scenario-switch.webm');
fs.copyFileSync(src, dest);
console.log(dest);
