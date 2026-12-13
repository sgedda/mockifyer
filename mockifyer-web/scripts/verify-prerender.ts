#!/usr/bin/env ts-node
/**
 * Build-time check: every PAGE_SEO route must have prerendered HTML with a
 * self-referencing canonical (not the homepage), unique title, and an H1.
 * Every indexable sitemap SPA route must also ship body HTML with enough
 * crawlable text (MIN_SITEMAP_BODY_WORDS, or SHORT_BODY_WORD_ALLOWLIST) and
 * at least MIN_SITEMAP_INTERNAL_LINKS internal <a> links.
 */

import fs from 'fs';
import path from 'path';
import { PAGE_SEO, SITE_URL, formatPageTitle } from '../frontend/src/lib/seo-config';
import { SHORT_BODY_WORD_ALLOWLIST } from '../frontend/src/lib/prerender-content';
import {
  relativeHtmlPathForRoute,
  resolveHtmlFileForRoute,
  readPrerenderMode,
} from './lib/prerender-paths';

const HOMEPAGE_CANONICAL = `${SITE_URL}/`;
const MAX_TITLE_LENGTH = 60;
const MAX_DESCRIPTION_LENGTH = 155;
/**
 * Minimum crawlable body words for every indexable sitemap SPA route.
 * Override per-route via SHORT_BODY_WORD_ALLOWLIST for genuinely short pages.
 */
export const MIN_SITEMAP_BODY_WORDS = 150;
/** Fail when a sitemap SPA route ships zero internal links in #root. */
export const MIN_SITEMAP_INTERNAL_LINKS = 1;

interface CheckFailure {
  route: string;
  reason: string;
}

function extractRootHtml(html: string): string {
  // Playwright often moves module scripts into <head>, so prefer </body> as the boundary.
  const rootMatch =
    html.match(/<div id="root"([^>]*)>([\s\S]*)<\/div>\s*<\/body>/i) ??
    html.match(/<div id="root"([^>]*)>([\s\S]*)<\/div>\s*<script/i);
  return rootMatch?.[2] ?? '';
}

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function countWordsInRoot(html: string): number {
  const rootHtml = extractRootHtml(html);
  const text = rootHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) {
    return 0;
  }
  return text.split(' ').filter(Boolean).length;
}

function countInternalLinksInRoot(html: string): number {
  const rootHtml = extractRootHtml(html);
  const links = rootHtml.match(/<a\s+[^>]*href="(\/[^"]*)"/gi) ?? [];
  return links.length;
}

function verify(): void {
  const publicDir = path.join(__dirname, '../public');
  const failures: CheckFailure[] = [];
  const titles = new Map<string, string>();
  const prerenderMode = readPrerenderMode(publicDir);

  if (!fs.existsSync(path.join(publicDir, 'index.html'))) {
    console.error('❌ public/index.html missing — run frontend build + prerender first');
    process.exit(1);
  }

  if (!fs.existsSync(path.join(publicDir, '404.html'))) {
    failures.push({ route: '/404', reason: '404.html missing' });
  } else {
    const notFoundHtml = fs.readFileSync(path.join(publicDir, '404.html'), 'utf-8');
    if (!/name="robots"\s+content="[^"]*noindex/i.test(notFoundHtml)) {
      failures.push({ route: '/404', reason: 'missing noindex robots meta' });
    }
    if (!/<h1[\s>]/.test(notFoundHtml)) {
      failures.push({ route: '/404', reason: 'missing <h1>' });
    }
    if (/<link rel="canonical"/i.test(notFoundHtml)) {
      failures.push({ route: '/404', reason: '404 HTML must not include canonical' });
    }
    if (/property="og:url"/i.test(notFoundHtml)) {
      failures.push({ route: '/404', reason: '404 HTML must not include og:url' });
    }
  }

  const guidesIndex = path.join(publicDir, 'guides', 'index.html');
  const guidesLegacy = path.join(publicDir, 'guides.html');
  if (!fs.existsSync(guidesIndex) && !fs.existsSync(guidesLegacy)) {
    failures.push({ route: '/guides', reason: 'guides/index.html missing (hub page)' });
  }

  const sitemapPath = path.join(publicDir, 'sitemap.xml');
  if (fs.existsSync(sitemapPath)) {
    const sitemap = fs.readFileSync(sitemapPath, 'utf-8');
    if (!sitemap.includes(`${SITE_URL}/guides<`) && !sitemap.includes(`${SITE_URL}/guides</loc>`)) {
      failures.push({ route: '/guides', reason: 'sitemap.xml missing /guides' });
    }
    if (sitemap.includes(`${SITE_URL}/date-config`)) {
      failures.push({
        route: '/date-config',
        reason: 'noindex settings route must not appear in sitemap.xml',
      });
    }
    for (const mdRoute of ['/getting-started.md', '/overview.md', '/config-reference.md']) {
      if (sitemap.includes(mdRoute)) {
        failures.push({
          route: mdRoute,
          reason: 'raw .md URL must not appear in sitemap.xml',
        });
      }
    }
  }

  for (const [routePath, seo] of Object.entries(PAGE_SEO)) {
    if (routePath.startsWith('/atlas/')) {
      const atlasDir = path.join(publicDir, routePath.replace(/^\//, ''));
      const wrapper = path.join(atlasDir, 'index.html');
      const interactive = path.join(atlasDir, 'atlas.html');
      if (!fs.existsSync(wrapper)) {
        failures.push({
          route: routePath,
          reason: `missing Atlas wrapper ${path.relative(publicDir, wrapper)}`,
        });
      } else {
        const wrapperHtml = fs.readFileSync(wrapper, 'utf-8');
        const hasProvenance =
          /Generated by a Playwright E2E run/i.test(wrapperHtml) ||
          /Generated from observed Mockifyer network events/i.test(wrapperHtml);
        if (!hasProvenance) {
          failures.push({ route: routePath, reason: 'Atlas wrapper missing generation provenance' });
        }
        const hasHowToLink =
          /How it's generated/.test(wrapperHtml) &&
          (/atlas-from-playwright/.test(wrapperHtml) || /resfeber-e2e/.test(wrapperHtml));
        const hasCompactNav =
          />History</.test(wrapperHtml) && />Review</.test(wrapperHtml);
        if (!hasHowToLink && !hasCompactNav) {
          failures.push({
            route: routePath,
            reason: 'Atlas wrapper missing how-to or History/Review links',
          });
        }
        if (!/color-scheme:\s*light/.test(wrapperHtml) && !/content="light"/.test(wrapperHtml)) {
          failures.push({ route: routePath, reason: 'Atlas wrapper missing light color-scheme' });
        }
      }
      if (!fs.existsSync(interactive)) {
        failures.push({
          route: routePath,
          reason: `missing interactive Atlas ${path.relative(publicDir, interactive)}`,
        });
      } else {
        const atlasHtml = fs.readFileSync(interactive, 'utf-8');
        if (
          !/"totalRequests"\s*:\s*[1-9]/.test(atlasHtml) &&
          !/"observedEndpoints"\s*:\s*[1-9]/.test(atlasHtml)
        ) {
          failures.push({
            route: routePath,
            reason: 'Atlas HTML has no observed traffic (code-only scan)',
          });
        }
        if (!/color-scheme:\s*light/.test(atlasHtml) && !/content="light"/.test(atlasHtml)) {
          failures.push({ route: routePath, reason: 'Atlas HTML missing light color-scheme' });
        }
      }
      continue;
    }

    const filePath = resolveHtmlFileForRoute(publicDir, routePath);
    if (!filePath) {
      failures.push({
        route: routePath,
        reason: `missing file ${relativeHtmlPathForRoute(routePath)}`,
      });
      continue;
    }

    const html = fs.readFileSync(filePath, 'utf-8');
    const titleMatch = html.match(/<title>(.*?)<\/title>/i);
    const descriptionMatch = html.match(/<meta name="description"[^>]*content="([^"]*)"/i);
    const canonicalMatch = html.match(/<link rel="canonical" href="([^"]+)"/i);
    const robotsMatch = html.match(/<meta name="robots"[^>]*content="([^"]*)"/i);
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const expectedCanonical =
      routePath === '/' ? HOMEPAGE_CANONICAL : `${SITE_URL}${routePath}`;
    const expectedTitle = formatPageTitle(seo.title);

    if (/name="keywords"/i.test(html)) {
      failures.push({ route: routePath, reason: 'generic meta keywords must be removed' });
    }

    if (!titleMatch?.[1]?.trim()) {
      failures.push({ route: routePath, reason: 'missing <title>' });
    } else {
      const title = decodeBasicEntities(titleMatch[1]);
      if (title !== expectedTitle) {
        failures.push({
          route: routePath,
          reason: `title is "${title}", expected "${expectedTitle}"`,
        });
      }
      if (title.length > MAX_TITLE_LENGTH) {
        failures.push({
          route: routePath,
          reason: `title length ${title.length} exceeds ${MAX_TITLE_LENGTH}`,
        });
      }
      const previous = titles.get(title);
      if (previous && previous !== routePath) {
        failures.push({
          route: routePath,
          reason: `duplicate title with ${previous}: ${title}`,
        });
      }
      titles.set(title, routePath);
    }

    if (!descriptionMatch?.[1]) {
      failures.push({ route: routePath, reason: 'missing meta description' });
    } else if (descriptionMatch[1].length > MAX_DESCRIPTION_LENGTH) {
      failures.push({
        route: routePath,
        reason: `description length ${descriptionMatch[1].length} exceeds ${MAX_DESCRIPTION_LENGTH}`,
      });
    }

    if (seo.noIndex) {
      if (!robotsMatch?.[1]?.includes('noindex')) {
        failures.push({ route: routePath, reason: 'expected robots noindex' });
      }
    } else if (!canonicalMatch?.[1]) {
      failures.push({ route: routePath, reason: 'missing canonical' });
    } else if (canonicalMatch[1] !== expectedCanonical) {
      failures.push({
        route: routePath,
        reason: `canonical is ${canonicalMatch[1]}, expected ${expectedCanonical}`,
      });
    } else if (routePath !== '/' && canonicalMatch[1] === HOMEPAGE_CANONICAL) {
      failures.push({
        route: routePath,
        reason: 'canonical points at homepage',
      });
    }

    // Most marketing pages use <h1>; app-like cards (Contact, Date Config) use CardTitle → <h3>.
    const headingMatch =
      h1Match ??
      html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) ??
      html.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    if (!headingMatch?.[1]?.trim()) {
      failures.push({ route: routePath, reason: 'missing heading (h1–h3) in initial HTML' });
    } else if (!h1Match?.[1]?.trim() && !seo.noIndex && routePath !== '/contact') {
      failures.push({ route: routePath, reason: 'missing <h1> in initial HTML' });
    }

    if (routePath !== '/' && /id="root"><\/div>/.test(html)) {
      failures.push({ route: routePath, reason: 'empty #root (SPA shell only)' });
    }

    // Every indexable sitemap SPA route must ship crawlable body text + internal links.
    // Atlas routes use static HTML and are checked above; noIndex app routes stay out.
    const requireSitemapBody = !seo.noIndex;
    if (requireSitemapBody) {
      const wordCount = countWordsInRoot(html);
      const linkCount = countInternalLinksInRoot(html);
      const minWords =
        SHORT_BODY_WORD_ALLOWLIST[routePath] ?? MIN_SITEMAP_BODY_WORDS;
      if (wordCount < minWords) {
        failures.push({
          route: routePath,
          reason: `content body has ${wordCount} words, expected >= ${minWords}`,
        });
      }
      if (linkCount < MIN_SITEMAP_INTERNAL_LINKS) {
        failures.push({
          route: routePath,
          reason: `content body has ${linkCount} internal links, expected >= ${MIN_SITEMAP_INTERNAL_LINKS}`,
        });
      }
    }

    if (routePath === '/faq' && !/"@type"\s*:\s*"FAQPage"/.test(html)) {
      failures.push({ route: routePath, reason: 'missing FAQPage JSON-LD' });
    }
    if (
      routePath.startsWith('/guides/') &&
      !/"@type"\s*:\s*"TechArticle"/.test(html)
    ) {
      failures.push({ route: routePath, reason: 'missing TechArticle JSON-LD' });
    }
    if (routePath === '/about') {
      const rootHtml = extractRootHtml(html);
      if (!/<img\b[^>]*\balt=["']Sebastian Gedda["']/i.test(rootHtml)) {
        failures.push({
          route: routePath,
          reason: 'missing creator portrait <img alt="Sebastian Gedda"> in #root',
        });
      }
      if (!/"@type"\s*:\s*"Person"/.test(html)) {
        failures.push({ route: routePath, reason: 'missing Person JSON-LD' });
      }
      if (
        !/"image"\s*:\s*"https:\/\/mockifyer\.dev\/images\/sebastian-gedda\.jpg"/.test(
          html
        )
      ) {
        failures.push({
          route: routePath,
          reason: 'Person JSON-LD missing absolute image URL',
        });
      }
    }
  }

  if (failures.length > 0) {
    console.error('❌ Prerender verification failed:\n');
    for (const failure of failures) {
      console.error(`  - ${failure.route}: ${failure.reason}`);
    }
    process.exit(1);
  }

  console.log(
    `✅ Prerender verification passed for ${Object.keys(PAGE_SEO).length} sitemap HTML routes + 404.html` +
      (prerenderMode ? ` (mode=${prerenderMode})` : '')
  );
}

if (require.main === module) {
  verify();
}

export { verify };
