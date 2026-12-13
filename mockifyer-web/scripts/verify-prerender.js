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
var verify_prerender_exports = {};
__export(verify_prerender_exports, {
  MIN_SITEMAP_BODY_WORDS: () => MIN_SITEMAP_BODY_WORDS,
  MIN_SITEMAP_INTERNAL_LINKS: () => MIN_SITEMAP_INTERNAL_LINKS,
  verify: () => verify
});
module.exports = __toCommonJS(verify_prerender_exports);
var import_fs = __toESM(require("fs"));
var import_path = __toESM(require("path"));
var import_seo_config = require("../frontend/src/lib/seo-config");
var import_prerender_content = require("../frontend/src/lib/prerender-content");
var import_prerender_paths = require("./lib/prerender-paths");
const HOMEPAGE_CANONICAL = `${import_seo_config.SITE_URL}/`;
const MAX_TITLE_LENGTH = 60;
const MAX_DESCRIPTION_LENGTH = 155;
const MIN_SITEMAP_BODY_WORDS = 150;
const MIN_SITEMAP_INTERNAL_LINKS = 1;
function extractRootHtml(html) {
  const rootMatch = html.match(/<div id="root"([^>]*)>([\s\S]*)<\/div>\s*<\/body>/i) ?? html.match(/<div id="root"([^>]*)>([\s\S]*)<\/div>\s*<script/i);
  return rootMatch?.[2] ?? "";
}
function decodeBasicEntities(value) {
  return value.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function countWordsInRoot(html) {
  const rootHtml = extractRootHtml(html);
  const text = rootHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!text) {
    return 0;
  }
  return text.split(" ").filter(Boolean).length;
}
function countInternalLinksInRoot(html) {
  const rootHtml = extractRootHtml(html);
  const links = rootHtml.match(/<a\s+[^>]*href="(\/[^"]*)"/gi) ?? [];
  return links.length;
}
function verify() {
  const publicDir = import_path.default.join(__dirname, "../public");
  const failures = [];
  const titles = /* @__PURE__ */ new Map();
  const prerenderMode = (0, import_prerender_paths.readPrerenderMode)(publicDir);
  if (!import_fs.default.existsSync(import_path.default.join(publicDir, "index.html"))) {
    console.error("\u274C public/index.html missing \u2014 run frontend build + prerender first");
    process.exit(1);
  }
  if (!import_fs.default.existsSync(import_path.default.join(publicDir, "404.html"))) {
    failures.push({ route: "/404", reason: "404.html missing" });
  } else {
    const notFoundHtml = import_fs.default.readFileSync(import_path.default.join(publicDir, "404.html"), "utf-8");
    if (!/name="robots"\s+content="[^"]*noindex/i.test(notFoundHtml)) {
      failures.push({ route: "/404", reason: "missing noindex robots meta" });
    }
    if (!/<h1[\s>]/.test(notFoundHtml)) {
      failures.push({ route: "/404", reason: "missing <h1>" });
    }
    if (/<link rel="canonical"/i.test(notFoundHtml)) {
      failures.push({ route: "/404", reason: "404 HTML must not include canonical" });
    }
    if (/property="og:url"/i.test(notFoundHtml)) {
      failures.push({ route: "/404", reason: "404 HTML must not include og:url" });
    }
  }
  const guidesIndex = import_path.default.join(publicDir, "guides", "index.html");
  const guidesLegacy = import_path.default.join(publicDir, "guides.html");
  if (!import_fs.default.existsSync(guidesIndex) && !import_fs.default.existsSync(guidesLegacy)) {
    failures.push({ route: "/guides", reason: "guides/index.html missing (hub page)" });
  }
  const sitemapPath = import_path.default.join(publicDir, "sitemap.xml");
  if (import_fs.default.existsSync(sitemapPath)) {
    const sitemap = import_fs.default.readFileSync(sitemapPath, "utf-8");
    if (!sitemap.includes(`${import_seo_config.SITE_URL}/guides<`) && !sitemap.includes(`${import_seo_config.SITE_URL}/guides</loc>`)) {
      failures.push({ route: "/guides", reason: "sitemap.xml missing /guides" });
    }
    if (sitemap.includes(`${import_seo_config.SITE_URL}/date-config`)) {
      failures.push({
        route: "/date-config",
        reason: "noindex settings route must not appear in sitemap.xml"
      });
    }
    for (const mdRoute of ["/getting-started.md", "/overview.md", "/config-reference.md"]) {
      if (sitemap.includes(mdRoute)) {
        failures.push({
          route: mdRoute,
          reason: "raw .md URL must not appear in sitemap.xml"
        });
      }
    }
  }
  for (const [routePath, seo] of Object.entries(import_seo_config.PAGE_SEO)) {
    if (routePath.startsWith("/atlas/")) {
      const atlasDir = import_path.default.join(publicDir, routePath.replace(/^\//, ""));
      const wrapper = import_path.default.join(atlasDir, "index.html");
      const interactive = import_path.default.join(atlasDir, "atlas.html");
      if (!import_fs.default.existsSync(wrapper)) {
        failures.push({
          route: routePath,
          reason: `missing Atlas wrapper ${import_path.default.relative(publicDir, wrapper)}`
        });
      } else {
        const wrapperHtml = import_fs.default.readFileSync(wrapper, "utf-8");
        const hasProvenance = /Generated by a Playwright E2E run/i.test(wrapperHtml) || /Generated from observed Mockifyer network events/i.test(wrapperHtml);
        if (!hasProvenance) {
          failures.push({ route: routePath, reason: "Atlas wrapper missing generation provenance" });
        }
        const hasHowToLink = /How it's generated/.test(wrapperHtml) && (/atlas-from-playwright/.test(wrapperHtml) || /resfeber-e2e/.test(wrapperHtml));
        const hasCompactNav = />History</.test(wrapperHtml) && />Review</.test(wrapperHtml);
        if (!hasHowToLink && !hasCompactNav) {
          failures.push({
            route: routePath,
            reason: "Atlas wrapper missing how-to or History/Review links"
          });
        }
        if (!/color-scheme:\s*light/.test(wrapperHtml) && !/content="light"/.test(wrapperHtml)) {
          failures.push({ route: routePath, reason: "Atlas wrapper missing light color-scheme" });
        }
      }
      if (!import_fs.default.existsSync(interactive)) {
        failures.push({
          route: routePath,
          reason: `missing interactive Atlas ${import_path.default.relative(publicDir, interactive)}`
        });
      } else {
        const atlasHtml = import_fs.default.readFileSync(interactive, "utf-8");
        if (!/"totalRequests"\s*:\s*[1-9]/.test(atlasHtml) && !/"observedEndpoints"\s*:\s*[1-9]/.test(atlasHtml)) {
          failures.push({
            route: routePath,
            reason: "Atlas HTML has no observed traffic (code-only scan)"
          });
        }
        if (!/color-scheme:\s*light/.test(atlasHtml) && !/content="light"/.test(atlasHtml)) {
          failures.push({ route: routePath, reason: "Atlas HTML missing light color-scheme" });
        }
      }
      continue;
    }
    const filePath = (0, import_prerender_paths.resolveHtmlFileForRoute)(publicDir, routePath);
    if (!filePath) {
      failures.push({
        route: routePath,
        reason: `missing file ${(0, import_prerender_paths.relativeHtmlPathForRoute)(routePath)}`
      });
      continue;
    }
    const html = import_fs.default.readFileSync(filePath, "utf-8");
    const titleMatch = html.match(/<title>(.*?)<\/title>/i);
    const descriptionMatch = html.match(/<meta name="description"[^>]*content="([^"]*)"/i);
    const canonicalMatch = html.match(/<link rel="canonical" href="([^"]+)"/i);
    const robotsMatch = html.match(/<meta name="robots"[^>]*content="([^"]*)"/i);
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const expectedCanonical = routePath === "/" ? HOMEPAGE_CANONICAL : `${import_seo_config.SITE_URL}${routePath}`;
    const expectedTitle = (0, import_seo_config.formatPageTitle)(seo.title);
    if (/name="keywords"/i.test(html)) {
      failures.push({ route: routePath, reason: "generic meta keywords must be removed" });
    }
    if (!titleMatch?.[1]?.trim()) {
      failures.push({ route: routePath, reason: "missing <title>" });
    } else {
      const title = decodeBasicEntities(titleMatch[1]);
      if (title !== expectedTitle) {
        failures.push({
          route: routePath,
          reason: `title is "${title}", expected "${expectedTitle}"`
        });
      }
      if (title.length > MAX_TITLE_LENGTH) {
        failures.push({
          route: routePath,
          reason: `title length ${title.length} exceeds ${MAX_TITLE_LENGTH}`
        });
      }
      const previous = titles.get(title);
      if (previous && previous !== routePath) {
        failures.push({
          route: routePath,
          reason: `duplicate title with ${previous}: ${title}`
        });
      }
      titles.set(title, routePath);
    }
    if (!descriptionMatch?.[1]) {
      failures.push({ route: routePath, reason: "missing meta description" });
    } else if (descriptionMatch[1].length > MAX_DESCRIPTION_LENGTH) {
      failures.push({
        route: routePath,
        reason: `description length ${descriptionMatch[1].length} exceeds ${MAX_DESCRIPTION_LENGTH}`
      });
    }
    if (seo.noIndex) {
      if (!robotsMatch?.[1]?.includes("noindex")) {
        failures.push({ route: routePath, reason: "expected robots noindex" });
      }
    } else if (!canonicalMatch?.[1]) {
      failures.push({ route: routePath, reason: "missing canonical" });
    } else if (canonicalMatch[1] !== expectedCanonical) {
      failures.push({
        route: routePath,
        reason: `canonical is ${canonicalMatch[1]}, expected ${expectedCanonical}`
      });
    } else if (routePath !== "/" && canonicalMatch[1] === HOMEPAGE_CANONICAL) {
      failures.push({
        route: routePath,
        reason: "canonical points at homepage"
      });
    }
    const headingMatch = h1Match ?? html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) ?? html.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    if (!headingMatch?.[1]?.trim()) {
      failures.push({ route: routePath, reason: "missing heading (h1\u2013h3) in initial HTML" });
    } else if (!h1Match?.[1]?.trim() && !seo.noIndex && routePath !== "/contact") {
      failures.push({ route: routePath, reason: "missing <h1> in initial HTML" });
    }
    if (routePath !== "/" && /id="root"><\/div>/.test(html)) {
      failures.push({ route: routePath, reason: "empty #root (SPA shell only)" });
    }
    const requireSitemapBody = !seo.noIndex;
    if (requireSitemapBody) {
      const wordCount = countWordsInRoot(html);
      const linkCount = countInternalLinksInRoot(html);
      const minWords = import_prerender_content.SHORT_BODY_WORD_ALLOWLIST[routePath] ?? MIN_SITEMAP_BODY_WORDS;
      if (wordCount < minWords) {
        failures.push({
          route: routePath,
          reason: `content body has ${wordCount} words, expected >= ${minWords}`
        });
      }
      if (linkCount < MIN_SITEMAP_INTERNAL_LINKS) {
        failures.push({
          route: routePath,
          reason: `content body has ${linkCount} internal links, expected >= ${MIN_SITEMAP_INTERNAL_LINKS}`
        });
      }
    }
    if (routePath === "/faq" && !/"@type"\s*:\s*"FAQPage"/.test(html)) {
      failures.push({ route: routePath, reason: "missing FAQPage JSON-LD" });
    }
    if (routePath.startsWith("/guides/") && !/"@type"\s*:\s*"TechArticle"/.test(html)) {
      failures.push({ route: routePath, reason: "missing TechArticle JSON-LD" });
    }
  }
  if (failures.length > 0) {
    console.error("\u274C Prerender verification failed:\n");
    for (const failure of failures) {
      console.error(`  - ${failure.route}: ${failure.reason}`);
    }
    process.exit(1);
  }
  console.log(
    `\u2705 Prerender verification passed for ${Object.keys(import_seo_config.PAGE_SEO).length} sitemap HTML routes + 404.html` + (prerenderMode ? ` (mode=${prerenderMode})` : "")
  );
}
if (require.main === module) {
  verify();
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  MIN_SITEMAP_BODY_WORDS,
  MIN_SITEMAP_INTERNAL_LINKS,
  verify
});
