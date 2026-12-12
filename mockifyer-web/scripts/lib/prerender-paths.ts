/** Re-export shared prerender path helpers for build scripts. */
export {
  PRERENDER_MODE_FILE,
  absoluteHtmlPathForRoute,
  readPrerenderMode,
  relativeHtmlPathForRoute,
  removeLegacyFlatHtml,
  resolveHtmlFileForRoute,
  writePrerenderMode,
  type PrerenderMode,
} from '../../src/lib/prerender-paths';
