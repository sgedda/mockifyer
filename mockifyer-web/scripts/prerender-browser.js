#!/usr/bin/env tsx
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
var prerender_browser_exports = {};
__export(prerender_browser_exports, {
  finalizeCapturedHtml: () => finalizeCapturedHtml,
  prerenderWithBrowser: () => prerenderWithBrowser
});
module.exports = __toCommonJS(prerender_browser_exports);
var import_http = __toESM(require("http"));
var import_fs = __toESM(require("fs"));
var import_path = __toESM(require("path"));
var import_playwright = require("playwright");
var import_seo_config = require("../frontend/src/lib/seo-config");
var import_prerender_content = require("../frontend/src/lib/prerender-content");
var import_prerender_paths = require("./lib/prerender-paths");
var import_prerender_static = require("./prerender-static");
const PUBLIC_DIR = import_path.default.join(__dirname, "../public");
const HOMEPAGE_CANONICAL = `${import_seo_config.SITE_URL}/`;
const PREVIEW_HOST = "127.0.0.1";
const PREVIEW_PORT = Number(process.env.PRERENDER_PORT || 4179);
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function escapeAttr(value) {
  return escapeHtml(value).replace(/"/g, "&quot;");
}
function contentTypeFor(filePath) {
  const ext = import_path.default.extname(filePath).toLowerCase();
  switch (ext) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".ico":
      return "image/x-icon";
    case ".woff":
      return "font/woff";
    case ".woff2":
      return "font/woff2";
    case ".txt":
      return "text/plain; charset=utf-8";
    case ".md":
      return "text/markdown; charset=utf-8";
    case ".webmanifest":
      return "application/manifest+json";
    default:
      return "application/octet-stream";
  }
}
function startShellServer(shellHtml) {
  const server = import_http.default.createServer((req, res) => {
    const rawUrl = req.url || "/";
    const url = new URL(rawUrl, `http://${PREVIEW_HOST}:${PREVIEW_PORT}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname !== "/" && pathname.endsWith("/")) {
      pathname = pathname.slice(0, -1);
    }
    const isAssetLike = pathname.startsWith("/assets/") || pathname.startsWith("/videos/") || pathname.startsWith("/images/") || pathname.startsWith("/atlas/") || pathname === "/favicon.ico" || pathname.startsWith("/favicon-") || pathname.startsWith("/apple-touch-icon") || pathname.startsWith("/android-chrome") || pathname.startsWith("/logo") || pathname === "/og-image.png" || pathname === "/site.webmanifest" || pathname === "/robots.txt" || pathname === "/sitemap.xml" || pathname === "/llms.txt" || pathname === "/llms-full.txt" || pathname.endsWith(".md") || pathname.endsWith(".json") || pathname.endsWith(".js") || pathname.endsWith(".css") || pathname.endsWith(".map") || pathname.endsWith(".png") || pathname.endsWith(".jpg") || pathname.endsWith(".webp") || pathname.endsWith(".svg") || pathname.endsWith(".ico") || pathname.endsWith(".woff") || pathname.endsWith(".woff2");
    if (isAssetLike) {
      const filePath = import_path.default.join(PUBLIC_DIR, pathname.replace(/^\//, ""));
      if (import_fs.default.existsSync(filePath) && import_fs.default.statSync(filePath).isFile()) {
        res.writeHead(200, {
          "Content-Type": contentTypeFor(filePath),
          "Cache-Control": "no-cache"
        });
        import_fs.default.createReadStream(filePath).pipe(res);
        return;
      }
      if (pathname.startsWith("/atlas/")) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache"
    });
    res.end(shellHtml);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PREVIEW_PORT, PREVIEW_HOST, () => resolve(server));
  });
}
function finalizeCapturedHtml(routePath, seoConfig, capturedHtml) {
  const title = (0, import_seo_config.formatPageTitle)(seoConfig.title);
  const isNoIndex = Boolean(seoConfig.noIndex) || routePath === "/404";
  const canonical = routePath === "/" ? HOMEPAGE_CANONICAL : `${import_seo_config.SITE_URL}${routePath}`;
  let html = capturedHtml;
  html = html.replace(/<meta\s+name="keywords"[^>]*>\s*/gi, "");
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  if (/<meta\s+name="description"/i.test(html)) {
    html = html.replace(
      /<meta\s+name="description"[^>]*>/i,
      `<meta name="description" content="${escapeAttr(seoConfig.description)}" />`
    );
  } else {
    html = html.replace(
      /<\/title>/i,
      `</title>
    <meta name="description" content="${escapeAttr(seoConfig.description)}" />`
    );
  }
  const robotsContent = isNoIndex ? "noindex, nofollow" : "index, follow";
  if (/<meta\s+name="robots"/i.test(html)) {
    html = html.replace(
      /<meta\s+name="robots"[^>]*>/i,
      `<meta name="robots" content="${robotsContent}" />`
    );
  } else {
    html = html.replace(
      /<meta name="description"[^>]*>/i,
      (match) => `${match}
    <meta name="robots" content="${robotsContent}" />`
    );
  }
  if (isNoIndex) {
    html = html.replace(/<link\s+rel="canonical"[^>]*>\s*/gi, "");
    html = html.replace(/<meta\s+property="og:url"[^>]*>\s*/gi, "");
  } else {
    if (/<link\s+rel="canonical"/i.test(html)) {
      html = html.replace(
        /<link\s+rel="canonical"[^>]*>/i,
        `<link rel="canonical" href="${canonical}" />`
      );
    } else {
      html = html.replace(
        /<meta name="robots"[^>]*>/i,
        (match) => `${match}
    <link rel="canonical" href="${canonical}" />`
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
  const routeJsonLd = (0, import_prerender_content.getRouteJsonLd)(routePath);
  html = html.replace(
    /<script\b[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>\s*/gi,
    ""
  );
  if (routePath === "/") {
    const homeLd = {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: import_seo_config.SITE_NAME,
      url: import_seo_config.SITE_URL,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Node.js",
      description: seoConfig.description,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      author: {
        "@type": "Person",
        name: "Sebastian Gedda",
        url: "https://github.com/sgedda",
        sameAs: [
          "https://github.com/sgedda",
          "https://dev.to/sgedda",
          "https://www.linkedin.com/in/sgedda/"
        ]
      },
      codeRepository: "https://github.com/sgedda/mockifyer"
    };
    html = html.replace(
      /<\/head>/i,
      `    <script type="application/ld+json">${JSON.stringify(homeLd)}</script>
</head>`
    );
  } else if (routeJsonLd) {
    html = html.replace(
      /<\/head>/i,
      `    <script type="application/ld+json">${JSON.stringify(routeJsonLd)}</script>
</head>`
    );
  }
  html = html.replace(new RegExp(`http://${PREVIEW_HOST}:${PREVIEW_PORT}`, "g"), import_seo_config.SITE_URL);
  return html;
}
async function waitForRouteReady(page, routePath) {
  await page.waitForFunction(
    () => {
      const root = document.getElementById("root");
      if (!root) return false;
      if (root.querySelector("h1")) return true;
      const main = root.querySelector("main");
      const text = (main?.textContent || root.textContent || "").replace(/\s+/g, " ").trim();
      if (/Loading\.\.\./.test(text) && text.length < 80) return false;
      return text.length >= 80;
    },
    { timeout: 45e3 }
  );
  await page.waitForTimeout(300);
  if (routePath === "/tools/mock-data-generator" || routePath === "/") {
    await page.waitForTimeout(500);
  }
}
function writeRouteHtml(routePath, html) {
  const outputPath = (0, import_prerender_paths.absoluteHtmlPathForRoute)(PUBLIC_DIR, routePath);
  import_fs.default.mkdirSync(import_path.default.dirname(outputPath), { recursive: true });
  import_fs.default.writeFileSync(outputPath, html, "utf-8");
  (0, import_prerender_paths.removeLegacyFlatHtml)(PUBLIC_DIR, routePath);
  return (0, import_prerender_paths.relativeHtmlPathForRoute)(routePath);
}
async function captureRoute(browser, baseUrl, routePath, seoConfig) {
  const page = await browser.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    const response = await page.goto(`${baseUrl}${routePath === "/" ? "/" : routePath}`, {
      waitUntil: "load",
      timeout: 6e4
    });
    if (!response || response.status() >= 500) {
      throw new Error(`Failed to load ${routePath}: status ${response?.status()}`);
    }
    await page.waitForLoadState("networkidle", { timeout: 8e3 }).catch(() => void 0);
    await waitForRouteReady(page, routePath);
    const captured = await page.content();
    return finalizeCapturedHtml(routePath, seoConfig, captured);
  } finally {
    await page.close();
  }
}
async function prerenderWithBrowser() {
  const indexPath = import_path.default.join(PUBLIC_DIR, "index.html");
  if (!import_fs.default.existsSync(indexPath)) {
    throw new Error("public/index.html not found. Run frontend build first.");
  }
  const shellHtml = (0, import_prerender_static.normalizeShellHtml)(import_fs.default.readFileSync(indexPath, "utf-8"));
  import_fs.default.writeFileSync(import_path.default.join(PUBLIC_DIR, "_shell.html"), shellHtml, "utf-8");
  const server = await startShellServer(shellHtml);
  const baseUrl = `http://${PREVIEW_HOST}:${PREVIEW_PORT}`;
  const browser = await import_playwright.chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"]
  });
  const routes = [];
  const skipped = [];
  const manifest = {};
  try {
    console.log(`\u{1F310} Browser prerender on ${baseUrl}`);
    for (const [routePath, seoConfig] of Object.entries(import_seo_config.PAGE_SEO)) {
      if (routePath.startsWith("/atlas/")) {
        skipped.push(routePath);
        console.log(`  \u23ED ${routePath} (static atlas \u2014 untouched)`);
        manifest[routePath] = {
          title: (0, import_seo_config.formatPageTitle)(seoConfig.title),
          description: seoConfig.description,
          path: routePath,
          noIndex: seoConfig.noIndex,
          prerender: "browser"
        };
        continue;
      }
      console.log(`  \u2192 ${routePath}`);
      const html = await captureRoute(browser, baseUrl, routePath, seoConfig);
      const relative = writeRouteHtml(routePath, html);
      const rootHtml = html.match(/<div id="root"[\s\S]*?<\/body>/i)?.[0] || html.match(/<div id="root"[\s>][\s\S]*/i)?.[0] || "";
      const wordCount = rootHtml.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
      console.log(`    \u2713 ${relative} (~${wordCount} words in #root)`);
      routes.push(routePath);
      manifest[routePath] = {
        title: (0, import_seo_config.formatPageTitle)(seoConfig.title),
        description: seoConfig.description,
        path: routePath,
        noIndex: seoConfig.noIndex,
        jsonLd: (0, import_prerender_content.getRouteJsonLd)(routePath) ?? void 0,
        prerender: "browser"
      };
    }
    console.log("  \u2192 /404 (via unknown path)");
    const notFoundPage = await browser.newPage();
    try {
      await notFoundPage.setViewportSize({ width: 1280, height: 800 });
      await notFoundPage.goto(`${baseUrl}/__prerender_not_found__`, {
        waitUntil: "load",
        timeout: 6e4
      });
      await notFoundPage.waitForLoadState("networkidle", { timeout: 8e3 }).catch(() => void 0);
      await waitForRouteReady(notFoundPage, "/404");
      const notFoundHtml = finalizeCapturedHtml(
        "/404",
        import_prerender_static.NOT_FOUND_SEO,
        await notFoundPage.content()
      );
      writeRouteHtml("/404", notFoundHtml);
    } finally {
      await notFoundPage.close();
    }
    manifest["/404"] = {
      title: (0, import_seo_config.formatPageTitle)(import_prerender_static.NOT_FOUND_SEO.title),
      description: import_prerender_static.NOT_FOUND_SEO.description,
      path: "/404",
      noIndex: true,
      prerender: "browser"
    };
    routes.push("/404");
    import_fs.default.writeFileSync(
      import_path.default.join(PUBLIC_DIR, "seo-manifest.json"),
      JSON.stringify({ siteUrl: import_seo_config.SITE_URL, mode: "browser", routes: manifest }, null, 2),
      "utf-8"
    );
    (0, import_prerender_paths.writePrerenderMode)(PUBLIC_DIR, "browser");
    console.log(`
\u2705 Browser prerender complete (${routes.length} routes, ${skipped.length} atlas skipped)`);
    return { mode: "browser", routes, skipped };
  } finally {
    await browser.close();
    await new Promise((resolve, reject) => {
      server.close((err) => err ? reject(err) : resolve());
    });
  }
}
if (require.main === module) {
  prerenderWithBrowser().catch((error) => {
    console.error("\u274C Browser prerender failed:", error);
    process.exit(1);
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  finalizeCapturedHtml,
  prerenderWithBrowser
});
