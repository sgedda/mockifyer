/**
 * Shared helpers for prerender output paths (directory-style HTML).
 * /getting-started → public/getting-started/index.html
 * / → public/index.html
 */

import fs from 'fs';
import path from 'path';

export const PRERENDER_MODE_FILE = '.prerender-mode';

export type PrerenderMode = 'browser' | 'static';

/** Relative path under public/ for a route's HTML file. */
export function relativeHtmlPathForRoute(routePath: string): string {
  if (routePath === '/' || routePath === '') {
    return 'index.html';
  }
  if (routePath === '/404') {
    return '404.html';
  }
  const clean = routePath.replace(/^\//, '').replace(/\/$/, '');
  return path.join(clean, 'index.html');
}

/** Absolute path for a route's prerendered HTML. */
export function absoluteHtmlPathForRoute(publicDir: string, routePath: string): string {
  return path.join(publicDir, relativeHtmlPathForRoute(routePath));
}

/**
 * Resolve on-disk HTML for a request path.
 * Prefers directory-style index.html, then legacy route.html for backwards compatibility.
 */
export function resolveHtmlFileForRoute(publicDir: string, routePath: string): string | null {
  if (routePath === '/' || routePath === '') {
    const indexPath = path.join(publicDir, 'index.html');
    return fs.existsSync(indexPath) ? indexPath : null;
  }

  const clean = routePath.replace(/^\//, '').replace(/\/$/, '');
  const directoryIndex = path.join(publicDir, clean, 'index.html');
  if (fs.existsSync(directoryIndex)) {
    return directoryIndex;
  }

  const legacyFlat = path.join(publicDir, `${clean}.html`);
  if (fs.existsSync(legacyFlat)) {
    return legacyFlat;
  }

  return null;
}

export function writePrerenderMode(publicDir: string, mode: PrerenderMode): void {
  fs.writeFileSync(path.join(publicDir, PRERENDER_MODE_FILE), `${mode}\n`, 'utf-8');
}

export function readPrerenderMode(publicDir: string): PrerenderMode | null {
  const filePath = path.join(publicDir, PRERENDER_MODE_FILE);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const value = fs.readFileSync(filePath, 'utf-8').trim();
  if (value === 'browser' || value === 'static') {
    return value;
  }
  return null;
}

/** Remove legacy flat `route.html` files once directory-style output exists. */
export function removeLegacyFlatHtml(publicDir: string, routePath: string): void {
  if (routePath === '/' || routePath === '/404') {
    return;
  }
  const clean = routePath.replace(/^\//, '').replace(/\/$/, '');
  const legacyFlat = path.join(publicDir, `${clean}.html`);
  if (fs.existsSync(legacyFlat) && fs.statSync(legacyFlat).isFile()) {
    fs.unlinkSync(legacyFlat);
  }
}
