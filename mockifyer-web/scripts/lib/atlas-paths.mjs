/**
 * Relative Atlas link prefixes so the same HTML works on mockifyer.dev (/)
 * and GitHub Pages (/mockifyer/).
 *
 * Pages live under atlas/wanderweird/ (latest) or atlas/wanderweird/runs/<id>/
 * (archived). Relative ascent reaches the site root either way.
 *
 * @typedef {'latest' | 'archived'} AtlasPageKind
 */

/**
 * @param {AtlasPageKind} [kind='latest']
 */
export function atlasLinkPaths(kind = 'latest') {
  if (kind === 'archived') {
    return {
      home: '../../../../',
      guide: '../../../../guides/atlas-from-playwright',
      latest: '../../',
      history: '../../history.html',
      review: '../../review.html',
      /** @param {string} endpoint */
      reviewEndpoint: (endpoint) =>
        `../../review.html?endpoint=${encodeURIComponent(endpoint)}`,
    };
  }
  return {
    home: '../../',
    guide: '../../guides/atlas-from-playwright',
    latest: './',
    history: './history.html',
    review: './review.html',
    /** @param {string} endpoint */
    reviewEndpoint: (endpoint) =>
      `./review.html?endpoint=${encodeURIComponent(endpoint)}`,
  };
}
