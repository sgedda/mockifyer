#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import open from 'open';
import express from 'express';
import { createServer } from './server';
import { detectMockDataPath, detectProvider } from './utils/path-detector';
import { normalizeExpressMountPath } from './utils/dashboard-base-path';
import path from 'path';
import fs from 'fs';
import {
  resolveRedisDiskMirrorOptions,
  type DashboardContextConfig,
} from './utils/dashboard-context';
import { resolveDashboardSqlitePath } from './utils/create-dashboard-mock-store';

const program = new Command();

program
  .name('mockifyer-dashboard')
  .description('Standalone dashboard for viewing and managing Mockifyer mock data')
  .version('1.0.0')
  .option('-p, --path <path>', 'Path to mock data directory or SQLite database file')
  .option('--port <port>', 'Port to run the dashboard on', '3002')
  .option('--host <host>', 'Host to bind to', 'localhost')
  .option('--no-open', 'Do not open browser automatically')
  .option('--provider <provider>', 'Database provider type (filesystem, sqlite, redis)', 'filesystem')
  .option('--redis-url <url>', 'Redis URL (or use MOCKIFYER_REDIS_URL env var)')
  .option(
    '--redis-cluster',
    'Use Redis Cluster client (or MOCKIFYER_REDIS_CLUSTER=1; otherwise auto-detected)'
  )
  .option(
    '--key-prefix <prefix>',
    'Redis key prefix (or use MOCKIFYER_REDIS_KEY_PREFIX env var; default: mockifyer:v1)'
  )
  .option(
    '--base <path>',
    'URL path to mount the dashboard (must match VITE_MOCKIFYER_DASHBOARD_BASE used at frontend build). Env: MOCKIFYER_DASHBOARD_BASE'
  )
  .option(
    '--redis-mirror-disk',
    'With --provider redis: mirror proxy-recorded mocks to <mock-data>/<scenario>/redis/<hash>.json (env: MOCKIFYER_REDIS_MIRROR_DISK)'
  )
  .option(
    '--redis-disk-fallback',
    'With --provider redis: if Redis has no mock, load from disk before upstream (env: MOCKIFYER_REDIS_DISK_READ_FALLBACK)'
  )
  .option(
    '--redis-disk-dual',
    'With --provider redis: enable both --redis-mirror-disk and --redis-disk-fallback'
  )
  .option(
    '--demo',
    'Hosted demo mode: editable mocks/scenarios; proxy recording off; Reset restores baseline (env: MOCKIFYER_DASHBOARD_DEMO_MODE)'
  )
  .option(
    '--cors-origins <origins>',
    'Comma-separated allowed Origins for browser apps (env: MOCKIFYER_DASHBOARD_CORS_ORIGINS). Default: *'
  )
  .option(
    '--client-lane-ttl <seconds>',
    'TTL for client lane scenario keys in seconds (env: MOCKIFYER_CLIENT_LANE_TTL_SEC). Demo default: 7200'
  )
  .option(
    '--rate-limit-rpm <n>',
    'Max /api requests per IP per minute (env: MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM). Demo default: 120'
  )
  .option(
    '--proxy-allowed-hosts <hosts>',
    'Comma-separated hostnames allowed for /api/proxy upstream fetches; exact or *.suffix (env: MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS). Demo mode with no list refuses all upstreams'
  )
  .parse(process.argv);

const options = program.opts();

async function main() {
  try {
    // Detect mock data path
    const mockDataPath = detectMockDataPath(options.path);
    const provider = options.provider || detectProvider(mockDataPath);
    const redisUrl = options.redisUrl || process.env.MOCKIFYER_REDIS_URL;
    const keyPrefix = options.keyPrefix || process.env.MOCKIFYER_REDIS_KEY_PREFIX;
    
    // Debug: Log detected path
    if (process.env.DEBUG) {
      console.log(chalk.gray(`\n🔍 Debug: Detected mock data path: ${mockDataPath}`));
      console.log(chalk.gray(`🔍 Debug: Current working directory: ${process.cwd()}`));
      console.log(chalk.gray(`🔍 Debug: Path exists: ${fs.existsSync(mockDataPath)}\n`));
    }

    const validProviders = new Set(['filesystem', 'sqlite', 'redis']);
    if (!validProviders.has(provider)) {
      console.error(chalk.red(`\n❌ Error: Unsupported database provider '${provider}'.`));
      console.error(chalk.yellow("Supported providers: filesystem, sqlite, redis.\n"));
      process.exit(1);
    }

    // Check if path exists (or create default directory)
    if (provider === 'filesystem' && !fs.existsSync(mockDataPath)) {
      console.log(chalk.yellow(`\n⚠️  Mock data path does not exist: ${mockDataPath}`));
      console.log(chalk.cyan('Creating directory...'));
      fs.mkdirSync(mockDataPath, { recursive: true });
      console.log(chalk.green('✓ Directory created\n'));
    }

    // Get public directory (where frontend files are)
    // When running with ts-node, __dirname points to src/, when compiled it points to dist/
    const publicDir = path.join(__dirname, '..', 'public');
    
    if (!fs.existsSync(publicDir)) {
      console.error(chalk.red(`\n❌ Error: Public directory not found: ${publicDir}`));
      console.error(chalk.yellow('Please ensure the package is built correctly.\n'));
      process.exit(1);
    }

    const mountPath = normalizeExpressMountPath(options.base ?? process.env.MOCKIFYER_DASHBOARD_BASE);

    let redisDiskMirror: DashboardContextConfig['redisDiskMirror'] = undefined;
    if (provider === 'redis' || provider === 'sqlite') {
      const dual = Boolean(options.redisDiskDual);
      const mirror = Boolean(options.redisMirrorDisk);
      const fallback = Boolean(options.redisDiskFallback);
      if (dual || mirror || fallback) {
        redisDiskMirror = {
          mirrorWrites: dual || mirror,
          readFallback: dual || fallback,
        };
      }
    }

    const clientLaneTtlSec =
      options.clientLaneTtl != null && String(options.clientLaneTtl).trim() !== ''
        ? Number.parseInt(String(options.clientLaneTtl), 10)
        : undefined;
    const rateLimitRpm =
      options.rateLimitRpm != null && String(options.rateLimitRpm).trim() !== ''
        ? Number.parseInt(String(options.rateLimitRpm), 10)
        : undefined;

    const innerApp = createServer(publicDir, mockDataPath, {
      provider,
      redisUrl,
      keyPrefix,
      ...(options.redisCluster ? { redisCluster: true } : {}),
      ...(redisDiskMirror !== undefined ? { redisDiskMirror } : {}),
      ...(options.demo ? { demoMode: true } : {}),
      ...(options.corsOrigins ? { corsOrigins: String(options.corsOrigins) } : {}),
      ...(options.proxyAllowedHosts
        ? { proxyAllowedHosts: String(options.proxyAllowedHosts) }
        : {}),
      ...(typeof clientLaneTtlSec === 'number' && Number.isFinite(clientLaneTtlSec)
        ? { clientLaneTtlSec }
        : {}),
      ...(typeof rateLimitRpm === 'number' && Number.isFinite(rateLimitRpm)
        ? { rateLimitRpm }
        : {}),
    });

    const app =
      mountPath === '/'
        ? innerApp
        : (() => {
            const root = express();
            root.get('/', (_req, res) => res.redirect(302, `${mountPath}/`));
            root.use(mountPath, innerApp);
            return root;
          })();

    const port = parseInt(options.port, 10);
    const host = options.host;
    const pathSuffix = mountPath === '/' ? '' : mountPath;

    const server = app.listen(port, host, () => {
      const url = `http://${host}:${port}${pathSuffix}/`;
      
      console.log(chalk.green('\n✨ Mockifyer Dashboard is running!\n'));
      console.log(chalk.cyan(`   📊 Dashboard: ${chalk.bold(url)}`));
      if (mountPath !== '/') {
        console.log(
          chalk.gray(
            `   ℹ️  Mounted at ${chalk.bold(mountPath)} — default portable UI works here; only rebuild with VITE_MOCKIFYER_DASHBOARD_BASE if you use a fixed absolute base.`
          )
        );
      }
      console.log(chalk.cyan(`   📁 Mock Data: ${chalk.bold(mockDataPath)}`));
      console.log(chalk.cyan(`   🔧 Provider: ${chalk.bold(provider)}\n`));
      if (provider === 'redis' || provider === 'sqlite') {
        if (provider === 'redis') {
          console.log(
            chalk.cyan(`   🧠 Redis URL: ${chalk.bold(redisUrl || 'redis://127.0.0.1:6379 (default)')}`)
          );
        } else {
          const dbPath = resolveDashboardSqlitePath(mockDataPath, { provider, redisUrl, keyPrefix });
          console.log(chalk.cyan(`   🗄️  SQLite DB: ${chalk.bold(dbPath)}`));
        }
        console.log(
          chalk.cyan(`   🏷️  Key Prefix: ${chalk.bold(keyPrefix || 'mockifyer:v1 (default)')}`)
        );
        const dm = resolveRedisDiskMirrorOptions({
          provider,
          redisUrl,
          keyPrefix,
          redisDiskMirror,
        });
        if (dm.mirrorWrites || dm.readFallback) {
          const parts: string[] = [];
          if (dm.mirrorWrites) parts.push('mirror recorded mocks → disk');
          if (dm.readFallback) parts.push('read disk if store misses');
          console.log(chalk.cyan(`   💾 Store + disk: ${chalk.bold(parts.join(' · '))}`));
        }
        console.log('');
      }
      
      if (!options.noOpen) {
        open(url).catch(() => {
          console.log(chalk.yellow(`   ⚠️  Could not open browser automatically. Please visit ${url}`));
        });
      }
      
      console.log(chalk.gray('   Press Ctrl+C to stop\n'));
    });

    // Graceful shutdown
    process.on('SIGINT', () => {
      console.log(chalk.yellow('\n\n👋 Shutting down dashboard...'));
      server.close(() => {
        console.log(chalk.green('✓ Dashboard stopped\n'));
        process.exit(0);
      });
    });

    process.on('SIGTERM', () => {
      server.close(() => {
        process.exit(0);
      });
    });

  } catch (error: any) {
    console.error(chalk.red(`\n❌ Error: ${error.message}\n`));
    process.exit(1);
  }
}

main();

