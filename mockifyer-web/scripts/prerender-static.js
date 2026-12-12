#!/usr/bin/env ts-node
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var prerender_static_exports = {};
__export(prerender_static_exports, {
  HOMEPAGE_CANONICAL: () => HOMEPAGE_CANONICAL,
  NOT_FOUND_SEO: () => NOT_FOUND_SEO,
  PAGE_SEO: () => import_seo_config.PAGE_SEO,
  SITE_NAME: () => import_seo_config.SITE_NAME,
  SITE_URL: () => import_seo_config.SITE_URL,
  formatPageTitle: () => import_seo_config.formatPageTitle,
  generateHtml: () => generateHtml,
  normalizeShellHtml: () => normalizeShellHtml,
  prerender: () => prerender
});
module.exports = __toCommonJS(prerender_static_exports);
var import_fs = __toESM(require("fs"));
var import_path = __toESM(require("path"));
var import_seo_config = require("../frontend/src/lib/seo-config");
var import_prerender_content = require("../frontend/src/lib/prerender-content");
var import_prerender_paths = require("./lib/prerender-paths");
const NOT_FOUND_SEO = {
  title: "Page Not Found",
  description: "The page you are looking for does not exist.",
  path: "/404",
  noIndex: true
};
const HOMEPAGE_CANONICAL = `${import_seo_config.SITE_URL}/`;
function normalizeShellHtml(html) {
  return html.replace(/<div id="root">[\s\S]*?<\/div>/, '<div id="root"></div>');
}
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function escapeAttr(value) {
  return escapeHtml(value).replace(/"/g, "&quot;");
}
function buildRootInnerHtml(routePath, seoConfig) {
  const fullBody = (0, import_prerender_content.getPrerenderBodyContent)(routePath);
  if (fullBody) {
    return (0, import_prerender_content.renderPrerenderBodyHtml)(fullBody);
  }
  const h1Text = seoConfig.title.replace(` | ${import_seo_config.SITE_NAME}`, "").replace(" - Testing Guide", "").replace(" - ", ": ");
  return `<div style="max-width:1200px;margin:0 auto;padding:2rem"><h1>${escapeHtml(h1Text)}</h1><p>${escapeHtml(seoConfig.description)}</p><noscript><p>This site requires JavaScript to be enabled.</p></noscript></div>`;
}
function generateHtml(routePath, seoConfig, baseHtml) {
  const title = (0, import_seo_config.formatPageTitle)(seoConfig.title);
  const isNotFound = Boolean(seoConfig.noIndex) || routePath === "/404";
  const canonical = routePath === "/" ? HOMEPAGE_CANONICAL : `${import_seo_config.SITE_URL}${routePath}`;
  let html = baseHtml.replace(/<meta\s+name="keywords"[^>]*>\s*/gi, "");
  html = html.replace(/<title>.*?<\/title>/, `<title>${escapeHtml(title)}</title>`);
  html = html.replace(
    /<meta name="description"[\s\S]*?content=".*?"[\s\S]*?\/>/,
    `<meta name="description" content="${escapeAttr(seoConfig.description)}" />`
  );
  const robotsContent = isNotFound ? "noindex, nofollow" : "index, follow";
  html = html.replace(
    /<meta name="robots" content=".*?"(\s*\/)?>/,
    `<meta name="robots" content="${robotsContent}" />`
  );
  if (isNotFound) {
    html = html.replace(/<link rel="canonical" href=".*?"(\s*\/)?>\s*/i, "");
    html = html.replace(/<meta property="og:url" content=".*?"(\s*\/)?>\s*/i, "");
  } else {
    html = html.replace(
      /<link rel="canonical" href=".*?"(\s*\/)?>/,
      `<link rel="canonical" href="${canonical}" />`
    );
    html = html.replace(
      /<meta property="og:url" content=".*?"(\s*\/)?>/,
      `<meta property="og:url" content="${canonical}" />`
    );
  }
  html = html.replace(
    /<meta property="og:title" content=".*?"(\s*\/)?>/,
    `<meta property="og:title" content="${escapeAttr(title)}" />`
  );
  html = html.replace(
    /<meta property="og:description"[\s\S]*?content=".*?"[\s\S]*?\/>/,
    `<meta property="og:description" content="${escapeAttr(seoConfig.description)}" />`
  );
  html = html.replace(
    /<meta name="twitter:title" content=".*?"(\s*\/)?>/,
    `<meta name="twitter:title" content="${escapeAttr(title)}" />`
  );
  html = html.replace(
    /<meta name="twitter:description"[\s\S]*?content=".*?"[\s\S]*?\/>/,
    `<meta name="twitter:description" content="${escapeAttr(seoConfig.description)}" />`
  );
  const routeJsonLd = (0, import_prerender_content.getRouteJsonLd)(routePath);
  if (routePath === "/") {
  } else if (routeJsonLd) {
    html = html.replace(
      /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
      `<script type="application/ld+json">${JSON.stringify(routeJsonLd)}</script>`
    );
  } else {
    html = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, "");
  }
  const seoContent = `<div id="root">${buildRootInnerHtml(routePath, seoConfig)}</div>`;
  html = html.replace(/<div id="root"><\/div>/, seoContent);
  return html;
}
function writeRouteHtml(publicDir, routePath, html) {
  const relativePath = (0, import_prerender_paths.relativeHtmlPathForRoute)(routePath);
  const outputPath = import_path.default.join(publicDir, relativePath);
  import_fs.default.mkdirSync(import_path.default.dirname(outputPath), { recursive: true });
  import_fs.default.writeFileSync(outputPath, html, "utf-8");
  (0, import_prerender_paths.removeLegacyFlatHtml)(publicDir, routePath);
  return relativePath;
}
async function prerender() {
  const publicDir = import_path.default.join(__dirname, "../public");
  const indexPath = import_path.default.join(publicDir, "index.html");
  if (!import_fs.default.existsSync(indexPath)) {
    console.error("\u274C public/index.html not found. Run frontend build first.");
    process.exit(1);
  }
  console.log("\u{1F4C4} Starting static HTML generation for SEO...");
  const shellHtml = normalizeShellHtml(import_fs.default.readFileSync(indexPath, "utf-8"));
  import_fs.default.writeFileSync(import_path.default.join(publicDir, "_shell.html"), shellHtml, "utf-8");
  const manifest = {};
  let count = 0;
  for (const [routePath, seoConfig] of Object.entries(import_seo_config.PAGE_SEO)) {
    if (routePath.startsWith("/atlas/")) {
      const atlasDir = import_path.default.join(publicDir, routePath.replace(/^\//, ""));
      const staticIndex = import_path.default.join(atlasDir, "index.html");
      const interactive = import_path.default.join(atlasDir, "atlas.html");
      if (!import_fs.default.existsSync(staticIndex) || !import_fs.default.existsSync(interactive)) {
        console.warn(`  \u26A0 ${routePath} listed in PAGE_SEO but wrapper/interactive Atlas is missing`);
      } else {
        console.log(`  \u2713 ${routePath} \u2192 atlas static asset (skipped SPA prerender)`);
      }
      manifest[routePath] = {
        title: (0, import_seo_config.formatPageTitle)(seoConfig.title),
        description: seoConfig.description,
        path: routePath,
        noIndex: seoConfig.noIndex
      };
      count++;
      continue;
    }
    const generatedHtml = generateHtml(routePath, seoConfig, shellHtml);
    const relativePath = writeRouteHtml(publicDir, routePath, generatedHtml);
    const bodyContent = (0, import_prerender_content.getPrerenderBodyContent)(routePath);
    const jsonLd = (0, import_prerender_content.getRouteJsonLd)(routePath);
    manifest[routePath] = {
      title: (0, import_seo_config.formatPageTitle)(seoConfig.title),
      description: seoConfig.description,
      path: routePath,
      noIndex: seoConfig.noIndex,
      bodyHtml: bodyContent ? (0, import_prerender_content.renderPrerenderBodyHtml)(bodyContent) : void 0,
      jsonLd: jsonLd ?? void 0
    };
    console.log(`  \u2713 ${routePath} \u2192 ${relativePath}`);
    count++;
  }
  const notFoundHtml = generateHtml("/404", NOT_FOUND_SEO, shellHtml);
  import_fs.default.writeFileSync(import_path.default.join(publicDir, "404.html"), notFoundHtml, "utf-8");
  manifest["/404"] = {
    title: (0, import_seo_config.formatPageTitle)(NOT_FOUND_SEO.title),
    description: NOT_FOUND_SEO.description,
    path: "/404",
    noIndex: true
  };
  console.log("  \u2713 /404 \u2192 404.html");
  count++;
  import_fs.default.writeFileSync(
    import_path.default.join(publicDir, "seo-manifest.json"),
    JSON.stringify({ siteUrl: import_seo_config.SITE_URL, mode: "static", routes: manifest }, null, 2),
    "utf-8"
  );
  (0, import_prerender_paths.writePrerenderMode)(publicDir, "static");
  console.log(`
\u2705 Generated ${count} static HTML files for SEO`);
}
if (require.main === module) {
  prerender().catch((error) => {
    console.error("\u274C Static HTML generation failed:", error);
    process.exit(1);
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HOMEPAGE_CANONICAL,
  NOT_FOUND_SEO,
  PAGE_SEO,
  SITE_NAME,
  SITE_URL,
  formatPageTitle,
  generateHtml,
  normalizeShellHtml,
  prerender
});
