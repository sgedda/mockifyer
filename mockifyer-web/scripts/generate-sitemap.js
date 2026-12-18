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
var generate_sitemap_exports = {};
__export(generate_sitemap_exports, {
  generateSitemap: () => generateSitemap,
  writeSitemap: () => writeSitemap
});
module.exports = __toCommonJS(generate_sitemap_exports);
var import_fs = __toESM(require("fs"));
var import_path = __toESM(require("path"));
var import_seo_config = require("../frontend/src/lib/seo-config");
const ROUTE_CONFIG = {
  "/": { priority: "1.0", changefreq: "weekly" },
  "/getting-started": { priority: "0.9", changefreq: "monthly" },
  "/features": { priority: "0.8", changefreq: "monthly" },
  "/faq": { priority: "0.8", changefreq: "monthly" },
  "/packages": { priority: "0.8", changefreq: "monthly" },
  "/dashboard": { priority: "0.8", changefreq: "monthly" },
  "/e2e-tutorial": { priority: "0.8", changefreq: "monthly" },
  "/comparisons": { priority: "0.7", changefreq: "monthly" },
  "/config-reference": { priority: "0.7", changefreq: "monthly" },
  "/date-config": { priority: "0.7", changefreq: "monthly" },
  "/guides": { priority: "0.8", changefreq: "monthly" },
  "/guides/mock-at-the-network-edge": { priority: "0.7", changefreq: "monthly" },
  "/guides/mock-drift": { priority: "0.7", changefreq: "monthly" },
  "/guides/mockifyer-atlas": { priority: "0.7", changefreq: "monthly" },
  "/guides/atlas-from-playwright": { priority: "0.7", changefreq: "monthly" },
  "/guides/how-atlas-works": { priority: "0.7", changefreq: "monthly" },
  "/guides/how-to-mock-api-calls-in-react-native": { priority: "0.7", changefreq: "monthly" },
  "/guides/react-native-without-msw": { priority: "0.7", changefreq: "monthly" },
  "/guides/mockifyer-vs-playwright": { priority: "0.7", changefreq: "monthly" },
  "/guides/reproduce-tester-bugs": { priority: "0.7", changefreq: "monthly" },
  "/guides/stable-react-native-e2e": { priority: "0.7", changefreq: "monthly" },
  "/guides/browser-record-replay": { priority: "0.7", changefreq: "monthly" },
  "/guides/streaming": { priority: "0.7", changefreq: "monthly" },
  "/guides/resfeber-e2e": { priority: "0.7", changefreq: "monthly" },
  "/atlas/wanderweird": { priority: "0.7", changefreq: "monthly" },
  "/atlas/resfeber": { priority: "0.7", changefreq: "monthly" },
  "/contact": { priority: "0.5", changefreq: "yearly" },
  "/about": { priority: "0.5", changefreq: "yearly" },
  "/tools/mock-data-generator": { priority: "0.8", changefreq: "monthly" }
};
const STATIC_CONTENT_ROUTES = [
  { loc: "/llms.txt", priority: "0.6", changefreq: "monthly" },
  { loc: "/llms-full.txt", priority: "0.6", changefreq: "monthly" }
];
function fileLastmod(publicDir, loc) {
  const candidates = loc === "/" ? [import_path.default.join(publicDir, "index.html")] : [
    import_path.default.join(publicDir, `${loc.replace(/^\//, "")}.html`),
    import_path.default.join(publicDir, loc.replace(/^\//, ""), "index.html"),
    import_path.default.join(publicDir, loc.replace(/^\//, ""))
  ];
  for (const candidate of candidates) {
    if (import_fs.default.existsSync(candidate)) {
      return import_fs.default.statSync(candidate).mtime.toISOString().split("T")[0];
    }
  }
  return null;
}
function generateSitemap(publicDir = import_path.default.join(__dirname, "../public")) {
  const buildDate = (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
  const htmlRoutes = Object.entries(import_seo_config.PAGE_SEO).filter(([, seo]) => !seo.noIndex).map(([loc]) => ({
    loc,
    priority: ROUTE_CONFIG[loc]?.priority || "0.5",
    changefreq: ROUTE_CONFIG[loc]?.changefreq || "monthly",
    lastmod: fileLastmod(publicDir, loc) || buildDate
  }));
  const staticRoutes = STATIC_CONTENT_ROUTES.map((route) => ({
    ...route,
    lastmod: fileLastmod(publicDir, route.loc) || buildDate
  }));
  const routes = [...htmlRoutes, ...staticRoutes];
  const urls = routes.map(
    (route) => `  <url>
    <loc>${import_seo_config.SITE_URL}${route.loc === "/" ? "/" : route.loc}</loc>
    <lastmod>${route.lastmod}</lastmod>
    <changefreq>${route.changefreq}</changefreq>
    <priority>${route.priority}</priority>
  </url>`
  ).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}
function writeSitemap() {
  const publicDir = import_path.default.join(__dirname, "../public");
  import_fs.default.mkdirSync(publicDir, { recursive: true });
  const sitemap = generateSitemap(publicDir);
  const outputPath = import_path.default.join(publicDir, "sitemap.xml");
  import_fs.default.writeFileSync(outputPath, sitemap, "utf-8");
  const frontendPublic = import_path.default.join(__dirname, "../frontend/public/sitemap.xml");
  if (import_fs.default.existsSync(import_path.default.dirname(frontendPublic))) {
    import_fs.default.writeFileSync(frontendPublic, sitemap, "utf-8");
  }
  console.log(`\u2713 Sitemap generated: ${outputPath}`);
}
if (require.main === module) {
  writeSitemap();
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  generateSitemap,
  writeSitemap
});
