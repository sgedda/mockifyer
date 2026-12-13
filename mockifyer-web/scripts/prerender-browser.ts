#!/usr/bin/env tsx
/**
 * Full React prerender via Playwright.
 * Serves the Vite SPA shell, visits each public PAGE_SEO route, waits for React
 * to paint, then writes directory-style HTML (route/index.html) with the real DOM.
 *
 * Atlas static packages under /atlas/* are left untouched.
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { chromium, type Browser, type Page } from 'playwright';
import {
  PAGE_SEO,
  SITE_URL,
  SITE_NAME,
  formatPageTitle,
  type PageSeoConfig,
} from '../frontend/src/lib/seo-config';
import { getRouteJsonLd } from '../frontend/src/lib/prerender-content';
import {
  absoluteHtmlPathForRoute,
  relativeHtmlPathForRoute,
  removeLegacyFlatHtml,
  writePrerenderMode,
} from './lib/prerender-paths';
import { NOT_FOUND_SEO, normalizeShellHtml } from './prerender-static';

const PUBLIC_DIR = path.join(__dirname, '../public');
const HOMEPAGE_CANONICAL = `${SITE_URL}/`;
const PREVIEW_HOST = '127.0.0.1';
const PREVIEW_PORT = Number(process.env.PRERENDER_PORT || 4179);

export interface BrowserPrerenderResult {
  mode: 'browser';
  routes: string[];
  skipped: string[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, '&quot;');
}

function contentTypeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
      return 'text/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.ico':
      return 'image/x-icon';
    case '.woff':
      return 'font/woff';
    case '.woff2':
      return 'font/woff2';
    case '.txt':
      return 'text/plain; charset=utf-8';
    case '.md':
      return 'text/markdown; charset=utf-8';
    case '.webmanifest':
      return 'application/manifest+json';
    default:
      return 'application/octet-stream';
  }
}

/**
 * Static preview that always serves the SPA shell for HTML navigations so
 * React can render each route. Asset and atlas files are served from disk.
 */
function startShellServer(shellHtml: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    const url = new URL(rawUrl, `http://${PREVIEW_HOST}:${PREVIEW_PORT}`);
    let pathname = decodeURIComponent(url.pathname);

    if (pathname !== '/' && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }

    // Never serve previously written prerender HTML during crawl — always shell.
    const isAssetLike =
      pathname.startsWith('/assets/') ||
      pathname.startsWith('/videos/') ||
      pathname.startsWith('/images/') ||
      pathname.startsWith('/atlas/') ||
      pathname === '/favicon.ico' ||
      pathname.startsWith('/favicon-') ||
      pathname.startsWith('/apple-touch-icon') ||
      pathname.startsWith('/android-chrome') ||
      pathname.startsWith('/logo') ||
      pathname === '/og-image.png' ||
      pathname === '/site.webmanifest' ||
      pathname === '/robots.txt' ||
      pathname === '/sitemap.xml' ||
      pathname === '/llms.txt' ||
      pathname === '/llms-full.txt' ||
      pathname.endsWith('.md') ||
      pathname.endsWith('.json') ||
      pathname.endsWith('.js') ||
      pathname.endsWith('.css') ||
      pathname.endsWith('.map') ||
      pathname.endsWith('.png') ||
      pathname.endsWith('.jpg') ||
      pathname.endsWith('.webp') ||
      pathname.endsWith('.svg') ||
      pathname.endsWith('.ico') ||
      pathname.endsWith('.woff') ||
      pathname.endsWith('.woff2');

    if (isAssetLike) {
      const filePath = path.join(PUBLIC_DIR, pathname.replace(/^\//, ''));
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.writeHead(200, {
          'Content-Type': contentTypeFor(filePath),
          'Cache-Control': 'no-cache',
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
      if (pathname.startsWith('/atlas/')) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
    }

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    res.end(shellHtml);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PREVIEW_PORT, PREVIEW_HOST, () => resolve(server));
  });
}

/**
 * Normalize head tags from PAGE_SEO while keeping the browser-rendered #root.
 */
export function finalizeCapturedHtml(
  routePath: string,
  seoConfig: PageSeoConfig,
  capturedHtml: string
): string {
  const title = formatPageTitle(seoConfig.title);
  const isNoIndex = Boolean(seoConfig.noIndex) || routePath === '/404';
  const canonical =
    routePath === '/' ? HOMEPAGE_CANONICAL : `${SITE_URL}${routePath}`;

  let html = capturedHtml;

  // Drop useless generic keywords meta (duplicated on every page).
  html = html.replace(/<meta\s+name="keywords"[^>]*>\s*/gi, '');

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);

  if (/<meta\s+name="description"/i.test(html)) {
    html = html.replace(
      /<meta\s+name="description"[^>]*>/i,
      `<meta name="description" content="${escapeAttr(seoConfig.description)}" />`
    );
  } else {
    html = html.replace(
      /<\/title>/i,
      `</title>\n    <meta name="description" content="${escapeAttr(seoConfig.description)}" />`
    );
  }

  const robotsContent = isNoIndex ? 'noindex, nofollow' : 'index, follow';
  if (/<meta\s+name="robots"/i.test(html)) {
    html = html.replace(
      /<meta\s+name="robots"[^>]*>/i,
      `<meta name="robots" content="${robotsContent}" />`
    );
  } else {
    html = html.replace(
      /<meta name="description"[^>]*>/i,
      (match) => `${match}\n    <meta name="robots" content="${robotsContent}" />`
    );
  }

  if (isNoIndex) {
    html = html.replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');
    html = html.replace(/<meta\s+property="og:url"[^>]*>\s*/gi, '');
  } else {
    if (/<link\s+rel="canonical"/i.test(html)) {
      html = html.replace(
        /<link\s+rel="canonical"[^>]*>/i,
        `<link rel="canonical" href="${canonical}" />`
      );
    } else {
      html = html.replace(
        /<meta name="robots"[^>]*>/i,
        (match) => `${match}\n    <link rel="canonical" href="${canonical}" />`
      );
    }
    if (/<meta\s+property="og:url"/i.test(html)) {
      html = html.replace(
        /<meta\s+property="og:url"[^>]*>/i,
        `<meta property="og:url" content="${canonical}" />`
      );
    }
  }

  html = html.replace(
    /<meta\s+property="og:title"[^>]*>/i,
    `<meta property="og:title" content="${escapeAttr(title)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:description"[^>]*>/i,
    `<meta property="og:description" content="${escapeAttr(seoConfig.description)}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:title"[^>]*>/i,
    `<meta name="twitter:title" content="${escapeAttr(title)}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:description"[^>]*>/i,
    `<meta name="twitter:description" content="${escapeAttr(seoConfig.description)}" />`
  );

  // Replace all JSON-LD blocks with the authoritative route payload.
  const routeJsonLd = getRouteJsonLd(routePath);
  html = html.replace(
    /<script\b[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>\s*/gi,
    ''
  );

  if (routePath === '/') {
    const homeLd = {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: SITE_NAME,
      url: SITE_URL,
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Node.js',
      description: seoConfig.description,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      author: {
        '@type': 'Person',
        name: 'Sebastian Gedda',
        url: 'https://github.com/sgedda',
        sameAs: [
          'https://github.com/sgedda',
          'https://dev.to/sgedda',
          'https://www.linkedin.com/in/sgedda/',
        ],
      },
      codeRepository: 'https://github.com/sgedda/mockifyer',
    };
    html = html.replace(
      /<\/head>/i,
      `    <script type="application/ld+json">${JSON.stringify(homeLd)}</script>\n</head>`
    );
  } else if (routeJsonLd) {
    html = html.replace(
      /<\/head>/i,
      `    <script type="application/ld+json">${JSON.stringify(routeJsonLd)}</script>\n</head>`
    );
  }

  // Vite preview / local host must not leak into production HTML.
  html = html.replace(new RegExp(`http://${PREVIEW_HOST}:${PREVIEW_PORT}`, 'g'), SITE_URL);

  return html;
}

async function waitForRouteReady(page: Page, routePath: string): Promise<void> {
  // Prefer an H1 when present; some app-like pages (date-config) only use card titles.
  await page.waitForFunction(
    () => {
      const root = document.getElementById('root');
      if (!root) return false;
      if (root.querySelector('h1')) return true;
      const main = root.querySelector('main');
      const text = (main?.textContent || root.textContent || '').replace(/\s+/g, ' ').trim();
      if (/Loading\.\.\./.test(text) && text.length < 80) return false;
      return text.length >= 80;
    },
    { timeout: 45_000 }
  );

  // Give usePageSeo effects a tick to update document head.
  await page.waitForTimeout(300);

  // Home and tools pages can keep loading demos; body text is enough for SEO.
  if (routePath === '/tools/mock-data-generator' || routePath === '/') {
    await page.waitForTimeout(500);
  }
}

function writeRouteHtml(routePath: string, html: string): string {
  const outputPath = absoluteHtmlPathForRoute(PUBLIC_DIR, routePath);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, html, 'utf-8');
  removeLegacyFlatHtml(PUBLIC_DIR, routePath);
  return relativeHtmlPathForRoute(routePath);
}

async function captureRoute(
  browser: Browser,
  baseUrl: string,
  routePath: string,
  seoConfig: PageSeoConfig
): Promise<string> {
  const page = await browser.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    // Avoid networkidle — interactive pages (date-config, generator) keep sockets open.
    const response = await page.goto(`${baseUrl}${routePath === '/' ? '/' : routePath}`, {
      waitUntil: 'load',
      timeout: 60_000,
    });
    if (!response || response.status() >= 500) {
      throw new Error(`Failed to load ${routePath}: status ${response?.status()}`);
    }
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await waitForRouteReady(page, routePath);
    const captured = await page.content();
    return finalizeCapturedHtml(routePath, seoConfig, captured);
  } finally {
    await page.close();
  }
}

export async function prerenderWithBrowser(): Promise<BrowserPrerenderResult> {
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error('public/index.html not found. Run frontend build first.');
  }

  const shellHtml = normalizeShellHtml(fs.readFileSync(indexPath, 'utf-8'));
  fs.writeFileSync(path.join(PUBLIC_DIR, '_shell.html'), shellHtml, 'utf-8');

  const server = await startShellServer(shellHtml);
  const baseUrl = `http://${PREVIEW_HOST}:${PREVIEW_PORT}`;
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const routes: string[] = [];
  const skipped: string[] = [];
  const manifest: Record<
    string,
    {
      title: string;
      description: string;
      path: string;
      noIndex?: boolean;
      jsonLd?: Record<string, unknown>;
      prerender: 'browser';
    }
  > = {};

  try {
    console.log(`🌐 Browser prerender on ${baseUrl}`);

    for (const [routePath, seoConfig] of Object.entries(PAGE_SEO)) {
      if (routePath.startsWith('/atlas/')) {
        skipped.push(routePath);
        console.log(`  ⏭ ${routePath} (static atlas — untouched)`);
        manifest[routePath] = {
          title: formatPageTitle(seoConfig.title),
          description: seoConfig.description,
          path: routePath,
          noIndex: seoConfig.noIndex,
          prerender: 'browser',
        };
        continue;
      }

      console.log(`  → ${routePath}`);
      const html = await captureRoute(browser, baseUrl, routePath, seoConfig);
      const relative = writeRouteHtml(routePath, html);
      const rootHtml =
        html.match(/<div id="root"[\s\S]*?<\/body>/i)?.[0] ||
        html.match(/<div id="root"[\s>][\s\S]*/i)?.[0] ||
        '';
      const wordCount = rootHtml
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .split(/\s+/)
        .filter(Boolean).length;
      console.log(`    ✓ ${relative} (~${wordCount} words in #root)`);

      routes.push(routePath);
      manifest[routePath] = {
        title: formatPageTitle(seoConfig.title),
        description: seoConfig.description,
        path: routePath,
        noIndex: seoConfig.noIndex,
        jsonLd: getRouteJsonLd(routePath) ?? undefined,
        prerender: 'browser',
      };
    }

    // 404 page: load an unknown path so the SPA NotFound view paints.
    console.log('  → /404 (via unknown path)');
    const notFoundPage = await browser.newPage();
    try {
      await notFoundPage.setViewportSize({ width: 1280, height: 800 });
      await notFoundPage.goto(`${baseUrl}/__prerender_not_found__`, {
        waitUntil: 'load',
        timeout: 60_000,
      });
      await notFoundPage.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
      await waitForRouteReady(notFoundPage, '/404');
      const notFoundHtml = finalizeCapturedHtml(
        '/404',
        NOT_FOUND_SEO,
        await notFoundPage.content()
      );
      writeRouteHtml('/404', notFoundHtml);
    } finally {
      await notFoundPage.close();
    }
    manifest['/404'] = {
      title: formatPageTitle(NOT_FOUND_SEO.title),
      description: NOT_FOUND_SEO.description,
      path: '/404',
      noIndex: true,
      prerender: 'browser',
    };
    routes.push('/404');

    fs.writeFileSync(
      path.join(PUBLIC_DIR, 'seo-manifest.json'),
      JSON.stringify({ siteUrl: SITE_URL, mode: 'browser', routes: manifest }, null, 2),
      'utf-8'
    );
    writePrerenderMode(PUBLIC_DIR, 'browser');

    console.log(`\n✅ Browser prerender complete (${routes.length} routes, ${skipped.length} atlas skipped)`);
    return { mode: 'browser', routes, skipped };
  } finally {
    await browser.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

if (require.main === module) {
  prerenderWithBrowser().catch((error) => {
    console.error('❌ Browser prerender failed:', error);
    process.exit(1);
  });
}
