#!/usr/bin/env node
/**
 * Playwright screenshots for the local two-origin proof (servers must already be running).
 */
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.env.PROOF_OUT || '/opt/cursor/artifacts';
fs.mkdirSync(outDir, { recursive: true });

const APP = process.env.PROOF_APP_URL || 'http://127.0.0.1:5179/';
const DASH =
  process.env.PROOF_DASH_URL ||
  'http://127.0.0.1:3022/settings?clientId=demo-visitor-1#client-lanes';
const API = 'http://127.0.0.1:3022';

async function setLane(scenario) {
  const res = await fetch(`${API}/api/client-lanes/demo-visitor-1/scenario`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenario }),
  });
  if (!res.ok) throw new Error(`setLane ${scenario}: ${res.status}`);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
  headless: true,
});
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const appPage = await context.newPage();
const dashPage = await context.newPage();

await setLane('default');

await appPage.goto(APP, { waitUntil: 'networkidle' });
await appPage.getByRole('button', { name: 'Fetch via dashboard proxy' }).click();
await appPage.waitForFunction(() => document.getElementById('out')?.textContent?.includes('default scenario'));
await appPage.screenshot({
  path: path.join(outDir, 'hosted-demo-app-default.png'),
  fullPage: true,
});

await dashPage.goto(DASH, { waitUntil: 'networkidle' });
await dashPage.waitForTimeout(1500);
await dashPage.screenshot({
  path: path.join(outDir, 'hosted-demo-dashboard-scoped.png'),
  fullPage: true,
});

// Prefer UI switch if the lane row exists
const select = dashPage.locator('select[aria-label="Scenario for demo-visitor-1"]');
if (await select.count()) {
  await select.selectOption('error');
  await dashPage.waitForTimeout(500);
} else {
  await setLane('error');
}

await dashPage.screenshot({
  path: path.join(outDir, 'hosted-demo-dashboard-error-lane.png'),
  fullPage: true,
});

await appPage.bringToFront();
await appPage.getByRole('button', { name: 'Fetch via dashboard proxy' }).click();
await appPage.waitForFunction(() => document.getElementById('out')?.textContent?.includes('error scenario'));
await appPage.screenshot({
  path: path.join(outDir, 'hosted-demo-app-error.png'),
  fullPage: true,
});

await browser.close();
console.log(
  JSON.stringify(
    {
      screenshots: [
        path.join(outDir, 'hosted-demo-app-default.png'),
        path.join(outDir, 'hosted-demo-dashboard-scoped.png'),
        path.join(outDir, 'hosted-demo-dashboard-error-lane.png'),
        path.join(outDir, 'hosted-demo-app-error.png'),
      ],
    },
    null,
    2
  )
);
