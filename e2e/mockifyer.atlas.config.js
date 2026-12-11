/**
 * WanderWeird e2e Atlas options for `@sgedda/mockifyer-core/playwright`.
 * Keeps demo-specific paths out of the package — only this config names WanderWeird.
 */
const path = require('node:path');

const WW_ROOT = path.resolve(__dirname, '../example-projects/wanderweird-travel');

module.exports = {
  title: 'WanderWeird E2E Run',
  dashboardUrl: process.env.MOCKIFYER_DASHBOARD_URL ?? 'http://127.0.0.1:3002',
  scenario: process.env.BASE_SCENARIO ?? 'guide-demo-2',
  outputDir: path.join(__dirname, 'atlas-report'),
  limit: 10_000,
  codeScanDirs: [
    path.join(WW_ROOT, 'apps/mobile/src'),
    path.join(WW_ROOT, 'services'),
  ],
};
