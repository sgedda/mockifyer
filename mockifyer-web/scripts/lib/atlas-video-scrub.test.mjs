import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it } from 'node:test';
import {
  collectSecretValuesFromEnv,
  scanTextForSecrets,
  scrubCheckVideo,
} from './atlas-video-scrub.mjs';

describe('scanTextForSecrets', () => {
  it('flags Bearer tokens and apikey assignments without echoing values', () => {
    const planted = 'SuperSecretValueXYZ999';
    const scan = scanTextForSecrets(`Authorization Bearer ${planted}`, {
      secretValues: [planted],
    });
    assert.equal(scan.ok, false);
    assert.ok(scan.reasons.some((r) => /credential pattern|CI secret/i.test(r)));
    assert.ok(!JSON.stringify(scan).includes(planted));
  });

  it('passes clean UI text', () => {
    const scan = scanTextForSecrets('WanderWeird trips Lisbon packing list');
    assert.equal(scan.ok, true);
  });
});

describe('collectSecretValuesFromEnv', () => {
  it('picks TOKEN/KEY-like vars and skips booleans', () => {
    const values = collectSecretValuesFromEnv({
      FOOTBALL_API_KEY: 'abc123secret',
      E2E_VIDEO: 'on',
      NORMAL: 'hello',
    });
    assert.ok(values.includes('abc123secret'));
    assert.ok(!values.includes('on'));
  });
});

describe('scrubCheckVideo', () => {
  it('withholds when OCR text contains a planted secret', () => {
    const planted = 'planted-video-secret-77aa';
    const videoPath = path.join(os.tmpdir(), `fake-video-${Date.now()}.webm`);
    fs.writeFileSync(videoPath, 'not-a-real-video');
    const result = scrubCheckVideo(videoPath, {
      secretValues: [planted],
      extractImpl: () => ({
        framesDir: os.tmpdir(),
        frameFiles: [path.join(os.tmpdir(), 'frame.jpg')],
      }),
      ocrImpl: () => ({ text: `dashboard apiKey=${planted}` }),
    });
    assert.equal(result.ok, false);
    assert.equal(result.withheld, true);
    assert.ok(!JSON.stringify(result).includes(planted));
  });

  it('withholds when frame extraction fails (fail closed)', () => {
    const videoPath = path.join(os.tmpdir(), `fake-video-${Date.now()}.webm`);
    fs.writeFileSync(videoPath, 'x');
    const result = scrubCheckVideo(videoPath, {
      extractImpl: () => ({ framesDir: os.tmpdir(), frameFiles: [], error: 'boom' }),
    });
    assert.equal(result.withheld, true);
    assert.match(result.reason || '', /frame extraction|withheld/i);
  });

  it('passes when OCR is clean', () => {
    const videoPath = path.join(os.tmpdir(), `fake-video-${Date.now()}.webm`);
    fs.writeFileSync(videoPath, 'x');
    const result = scrubCheckVideo(videoPath, {
      extractImpl: () => ({
        framesDir: os.tmpdir(),
        frameFiles: ['a.jpg'],
      }),
      ocrImpl: () => ({ text: 'Mockifyer dashboard scenarios' }),
    });
    assert.equal(result.ok, true);
    assert.equal(result.withheld, false);
  });
});
