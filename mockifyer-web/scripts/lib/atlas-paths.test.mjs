import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { atlasLinkPaths } from './atlas-paths.mjs';

describe('atlasLinkPaths', () => {
  it('uses site-root-relative ascent for latest pages', () => {
    const links = atlasLinkPaths('latest');
    assert.equal(links.home, '../../');
    assert.equal(links.guide, '../../guides/atlas-from-playwright');
    assert.equal(links.history, './history.html');
    assert.equal(links.review, './review.html');
    assert.equal(links.latest, './');
    assert.equal(
      links.reviewEndpoint('GET api.example.com/x'),
      './review.html?endpoint=GET%20api.example.com%2Fx'
    );
  });

  it('uses deeper ascent for archived run pages', () => {
    const links = atlasLinkPaths('archived');
    assert.equal(links.home, '../../../../');
    assert.equal(links.guide, '../../../../guides/atlas-from-playwright');
    assert.equal(links.latest, '../../');
    assert.equal(links.history, '../../history.html');
    assert.equal(links.review, '../../review.html');
  });
});
