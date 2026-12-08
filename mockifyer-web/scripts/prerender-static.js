#!/usr/bin/env ts-node
"use strict";
/**
 * Static HTML generator for SEO — no browser/Chromium required.
 * Runs during CI and Railway builds to create per-route HTML files.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.HOMEPAGE_CANONICAL = exports.formatPageTitle = exports.SITE_NAME = exports.SITE_URL = exports.PAGE_SEO = exports.NOT_FOUND_SEO = void 0;
exports.normalizeShellHtml = normalizeShellHtml;
exports.generateHtml = generateHtml;
exports.prerender = prerender;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const seo_config_1 = require("../frontend/src/lib/seo-config");
Object.defineProperty(exports, "PAGE_SEO", { enumerable: true, get: function () { return seo_config_1.PAGE_SEO; } });
Object.defineProperty(exports, "SITE_URL", { enumerable: true, get: function () { return seo_config_1.SITE_URL; } });
Object.defineProperty(exports, "SITE_NAME", { enumerable: true, get: function () { return seo_config_1.SITE_NAME; } });
Object.defineProperty(exports, "formatPageTitle", { enumerable: true, get: function () { return seo_config_1.formatPageTitle; } });
const prerender_content_1 = require("../frontend/src/lib/prerender-content");
exports.NOT_FOUND_SEO = {
    title: 'Page Not Found',
    description: 'The page you are looking for does not exist.',
    path: '/404',
    noIndex: true,
};
const HOMEPAGE_CANONICAL = `${seo_config_1.SITE_URL}/`;
exports.HOMEPAGE_CANONICAL = HOMEPAGE_CANONICAL;
/**
 * Normalize SPA shell so prerender is idempotent even if index.html was
 * already rewritten by a previous prerender (e.g. spa-railway-upload tarball).
 */
function normalizeShellHtml(html) {
    return html.replace(/<div id="root">[\s\S]*?<\/div>/, '<div id="root"></div>');
}
function escapeHtml(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
function escapeAttr(value) {
    return escapeHtml(value).replace(/"/g, '&quot;');
}
function buildRootInnerHtml(routePath, seoConfig) {
    const fullBody = (0, prerender_content_1.getPrerenderBodyContent)(routePath);
    if (fullBody) {
        return (0, prerender_content_1.renderPrerenderBodyHtml)(fullBody);
    }
    const h1Text = seoConfig.title
        .replace(` | ${seo_config_1.SITE_NAME}`, '')
        .replace(' - Testing Guide', '')
        .replace(' - ', ': ');
    return `<div style="max-width:1200px;margin:0 auto;padding:2rem"><h1>${escapeHtml(h1Text)}</h1><p>${escapeHtml(seoConfig.description)}</p><noscript><p>This site requires JavaScript to be enabled.</p></noscript></div>`;
}
/**
 * Inject per-route SEO head tags and visible body into the SPA shell.
 */
function generateHtml(routePath, seoConfig, baseHtml) {
    const title = (0, seo_config_1.formatPageTitle)(seoConfig.title);
    const isNotFound = Boolean(seoConfig.noIndex) || routePath === '/404';
    const canonical = routePath === '/' ? HOMEPAGE_CANONICAL : `${seo_config_1.SITE_URL}${routePath}`;
    let html = baseHtml.replace(/<title>.*?<\/title>/, `<title>${escapeHtml(title)}</title>`);
    html = html.replace(/<meta name="description"[\s\S]*?content=".*?"[\s\S]*?\/>/, `<meta name="description" content="${escapeAttr(seoConfig.description)}" />`);
    const robotsContent = isNotFound ? 'noindex, nofollow' : 'index, follow';
    html = html.replace(/<meta name="robots" content=".*?"(\s*\/)?>/, `<meta name="robots" content="${robotsContent}" />`);
    if (isNotFound) {
        html = html.replace(/<link rel="canonical" href=".*?"(\s*\/)?>\s*/i, '');
        html = html.replace(/<meta property="og:url" content=".*?"(\s*\/)?>\s*/i, '');
    }
    else {
        html = html.replace(/<link rel="canonical" href=".*?"(\s*\/)?>/, `<link rel="canonical" href="${canonical}" />`);
        html = html.replace(/<meta property="og:url" content=".*?"(\s*\/)?>/, `<meta property="og:url" content="${canonical}" />`);
    }
    html = html.replace(/<meta property="og:title" content=".*?"(\s*\/)?>/, `<meta property="og:title" content="${escapeAttr(title)}" />`);
    html = html.replace(/<meta property="og:description"[\s\S]*?content=".*?"[\s\S]*?\/>/, `<meta property="og:description" content="${escapeAttr(seoConfig.description)}" />`);
    html = html.replace(/<meta name="twitter:title" content=".*?"(\s*\/)?>/, `<meta name="twitter:title" content="${escapeAttr(title)}" />`);
    html = html.replace(/<meta name="twitter:description"[\s\S]*?content=".*?"[\s\S]*?\/>/, `<meta name="twitter:description" content="${escapeAttr(seoConfig.description)}" />`);
    // Homepage keeps SoftwareApplication JSON-LD; other routes replace or strip it
    const routeJsonLd = (0, prerender_content_1.getRouteJsonLd)(routePath);
    if (routePath === '/') {
        // keep shell SoftwareApplication
    }
    else if (routeJsonLd) {
        html = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, `<script type="application/ld+json">${JSON.stringify(routeJsonLd)}</script>`);
    }
    else {
        html = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
    }
    const seoContent = `<div id="root">${buildRootInnerHtml(routePath, seoConfig)}</div>`;
    html = html.replace(/<div id="root"><\/div>/, seoContent);
    return html;
}
function writeRouteHtml(publicDir, routePath, html) {
    if (routePath === '/') {
        const indexPath = path_1.default.join(publicDir, 'index.html');
        fs_1.default.writeFileSync(indexPath, html, 'utf-8');
        return 'index.html';
    }
    const routePathClean = routePath.replace(/^\//, '');
    const routeDir = path_1.default.dirname(routePathClean);
    if (routeDir && routeDir !== '.') {
        fs_1.default.mkdirSync(path_1.default.join(publicDir, routeDir), { recursive: true });
    }
    const relativePath = `${routePathClean}.html`;
    fs_1.default.writeFileSync(path_1.default.join(publicDir, relativePath), html, 'utf-8');
    return relativePath;
}
async function prerender() {
    const publicDir = path_1.default.join(__dirname, '../public');
    const indexPath = path_1.default.join(publicDir, 'index.html');
    if (!fs_1.default.existsSync(indexPath)) {
        console.error('❌ public/index.html not found. Run frontend build first.');
        process.exit(1);
    }
    console.log('📄 Starting static HTML generation for SEO...');
    const shellHtml = normalizeShellHtml(fs_1.default.readFileSync(indexPath, 'utf-8'));
    fs_1.default.writeFileSync(path_1.default.join(publicDir, '_shell.html'), shellHtml, 'utf-8');
    const manifest = {};
    let count = 0;
    for (const [routePath, seoConfig] of Object.entries(seo_config_1.PAGE_SEO)) {
        // Static Atlas HTML ships under frontend/public/atlas/ — do not overwrite with SPA shell.
        if (routePath.startsWith('/atlas/')) {
            const atlasDir = path_1.default.join(publicDir, routePath.replace(/^\//, ''));
            const staticIndex = path_1.default.join(atlasDir, 'index.html');
            const interactive = path_1.default.join(atlasDir, 'atlas.html');
            if (!fs_1.default.existsSync(staticIndex) || !fs_1.default.existsSync(interactive)) {
                console.warn(`  ⚠ ${routePath} listed in PAGE_SEO but wrapper/interactive Atlas is missing`);
            }
            else {
                console.log(`  ✓ ${routePath} → atlas static asset (skipped SPA prerender)`);
            }
            manifest[routePath] = {
                title: (0, seo_config_1.formatPageTitle)(seoConfig.title),
                description: seoConfig.description,
                path: routePath,
                noIndex: seoConfig.noIndex,
            };
            count++;
            continue;
        }
        const generatedHtml = generateHtml(routePath, seoConfig, shellHtml);
        const relativePath = writeRouteHtml(publicDir, routePath, generatedHtml);
        const bodyContent = (0, prerender_content_1.getPrerenderBodyContent)(routePath);
        const jsonLd = (0, prerender_content_1.getRouteJsonLd)(routePath);
        manifest[routePath] = {
            title: (0, seo_config_1.formatPageTitle)(seoConfig.title),
            description: seoConfig.description,
            path: routePath,
            noIndex: seoConfig.noIndex,
            bodyHtml: bodyContent ? (0, prerender_content_1.renderPrerenderBodyHtml)(bodyContent) : undefined,
            jsonLd: jsonLd !== null && jsonLd !== void 0 ? jsonLd : undefined,
        };
        console.log(`  ✓ ${routePath} → ${relativePath}`);
        count++;
    }
    const notFoundHtml = generateHtml('/404', exports.NOT_FOUND_SEO, shellHtml);
    fs_1.default.writeFileSync(path_1.default.join(publicDir, '404.html'), notFoundHtml, 'utf-8');
    manifest['/404'] = {
        title: (0, seo_config_1.formatPageTitle)(exports.NOT_FOUND_SEO.title),
        description: exports.NOT_FOUND_SEO.description,
        path: '/404',
        noIndex: true,
    };
    console.log('  ✓ /404 → 404.html');
    count++;
    fs_1.default.writeFileSync(path_1.default.join(publicDir, 'seo-manifest.json'), JSON.stringify({ siteUrl: seo_config_1.SITE_URL, routes: manifest }, null, 2), 'utf-8');
    console.log(`\n✅ Generated ${count} static HTML files for SEO`);
}
if (require.main === module) {
    prerender().catch((error) => {
        console.error('❌ Static HTML generation failed:', error);
        process.exit(1);
    });
}
