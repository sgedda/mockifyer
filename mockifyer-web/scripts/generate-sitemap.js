#!/usr/bin/env ts-node
"use strict";
/**
 * Generate public/sitemap.xml from PAGE_SEO + static content URLs.
 * lastmod uses the build date (when this script runs).
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateSitemap = generateSitemap;
exports.writeSitemap = writeSitemap;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const seo_config_1 = require("../frontend/src/lib/seo-config");
const ROUTE_CONFIG = {
    '/': { priority: '1.0', changefreq: 'weekly' },
    '/getting-started': { priority: '0.9', changefreq: 'monthly' },
    '/features': { priority: '0.8', changefreq: 'monthly' },
    '/faq': { priority: '0.8', changefreq: 'monthly' },
    '/packages': { priority: '0.8', changefreq: 'monthly' },
    '/dashboard': { priority: '0.8', changefreq: 'monthly' },
    '/e2e-tutorial': { priority: '0.8', changefreq: 'monthly' },
    '/comparisons': { priority: '0.7', changefreq: 'monthly' },
    '/config-reference': { priority: '0.7', changefreq: 'monthly' },
    '/date-config': { priority: '0.7', changefreq: 'monthly' },
    '/guides': { priority: '0.8', changefreq: 'monthly' },
    '/guides/mock-at-the-network-edge': { priority: '0.7', changefreq: 'monthly' },
    '/guides/mock-drift': { priority: '0.7', changefreq: 'monthly' },
    '/guides/mockifyer-atlas': { priority: '0.7', changefreq: 'monthly' },
    '/guides/atlas-from-playwright': { priority: '0.7', changefreq: 'monthly' },
    '/guides/how-atlas-works': { priority: '0.7', changefreq: 'monthly' },
    '/guides/how-to-mock-api-calls-in-react-native': { priority: '0.7', changefreq: 'monthly' },
    '/guides/react-native-without-msw': { priority: '0.7', changefreq: 'monthly' },
    '/guides/reproduce-tester-bugs': { priority: '0.7', changefreq: 'monthly' },
    '/guides/stable-react-native-e2e': { priority: '0.7', changefreq: 'monthly' },
    '/guides/browser-record-replay': { priority: '0.7', changefreq: 'monthly' },
    '/guides/streaming': { priority: '0.7', changefreq: 'monthly' },
    '/guides/resfeber-e2e': { priority: '0.7', changefreq: 'monthly' },
    '/atlas/wanderweird': { priority: '0.7', changefreq: 'monthly' },
    '/atlas/resfeber': { priority: '0.7', changefreq: 'monthly' },
    '/contact': { priority: '0.5', changefreq: 'yearly' },
    '/tools/mock-data-generator': { priority: '0.8', changefreq: 'monthly' },
};
/**
 * Non-HTML content URLs that should stay in the sitemap.
 * Raw .md mirrors stay reachable and listed in llms.txt, but are omitted here
 * so they do not compete with the HTML pages in search.
 */
const STATIC_CONTENT_ROUTES = [
    { loc: '/llms.txt', priority: '0.6', changefreq: 'monthly' },
    { loc: '/llms-full.txt', priority: '0.6', changefreq: 'monthly' },
];
function fileLastmod(publicDir, loc) {
    const candidates = loc === '/'
        ? [path_1.default.join(publicDir, 'index.html')]
        : [
            path_1.default.join(publicDir, `${loc.replace(/^\//, '')}.html`),
            path_1.default.join(publicDir, loc.replace(/^\//, ''), 'index.html'),
            path_1.default.join(publicDir, loc.replace(/^\//, '')),
        ];
    for (const candidate of candidates) {
        if (fs_1.default.existsSync(candidate)) {
            return fs_1.default.statSync(candidate).mtime.toISOString().split('T')[0];
        }
    }
    return null;
}
function generateSitemap(publicDir = path_1.default.join(__dirname, '../public')) {
    const buildDate = new Date().toISOString().split('T')[0];
    const htmlRoutes = Object.keys(seo_config_1.PAGE_SEO).map((loc) => {
        var _a, _b;
        return ({
            loc,
            priority: ((_a = ROUTE_CONFIG[loc]) === null || _a === void 0 ? void 0 : _a.priority) || '0.5',
            changefreq: ((_b = ROUTE_CONFIG[loc]) === null || _b === void 0 ? void 0 : _b.changefreq) || 'monthly',
            lastmod: fileLastmod(publicDir, loc) || buildDate,
        });
    });
    const staticRoutes = STATIC_CONTENT_ROUTES.map((route) => ({
        ...route,
        lastmod: fileLastmod(publicDir, route.loc) || buildDate,
    }));
    const routes = [...htmlRoutes, ...staticRoutes];
    const urls = routes
        .map((route) => `  <url>
    <loc>${seo_config_1.SITE_URL}${route.loc === '/' ? '/' : route.loc}</loc>
    <lastmod>${route.lastmod}</lastmod>
    <changefreq>${route.changefreq}</changefreq>
    <priority>${route.priority}</priority>
  </url>`)
        .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}
function writeSitemap() {
    const publicDir = path_1.default.join(__dirname, '../public');
    fs_1.default.mkdirSync(publicDir, { recursive: true });
    const sitemap = generateSitemap(publicDir);
    const outputPath = path_1.default.join(publicDir, 'sitemap.xml');
    fs_1.default.writeFileSync(outputPath, sitemap, 'utf-8');
    // Keep frontend/public in sync for local vite builds that copy it before generate runs
    const frontendPublic = path_1.default.join(__dirname, '../frontend/public/sitemap.xml');
    if (fs_1.default.existsSync(path_1.default.dirname(frontendPublic))) {
        fs_1.default.writeFileSync(frontendPublic, sitemap, 'utf-8');
    }
    console.log(`✓ Sitemap generated: ${outputPath}`);
}
if (require.main === module) {
    writeSitemap();
}
