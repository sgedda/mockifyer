/**
 * Standalone /pitch deck must be served as static HTML (not the SPA shell),
 * with clips reachable under /pitch/clips/ from both /pitch and /pitch/.
 */
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import app from '../index';

const FRONTEND_PITCH_DIR = path.join(__dirname, '../../frontend/public/pitch');
const PUBLIC_PITCH_DIR = path.join(__dirname, '../../public/pitch');

const CLIP_FILES = [
  '01-live-scenario-switch.mp4',
  '02-mix-real-and-mock.mp4',
  '03-multi-timezone-and-seasons.mp4',
  '04-error-recovery.mp4',
  '05-override-real-field-date.mp4',
] as const;

function copyDir(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

describe('Pitch deck static hosting', () => {
  beforeAll(() => {
    expect(fs.existsSync(path.join(FRONTEND_PITCH_DIR, 'index.html'))).toBe(true);
    for (const clip of CLIP_FILES) {
      expect(fs.existsSync(path.join(FRONTEND_PITCH_DIR, 'clips', clip))).toBe(true);
    }
    // Express serves mockifyer-web/public (Vite outDir). Mirror source assets for unit tests
    // when a full frontend build has not populated public/pitch yet.
    copyDir(FRONTEND_PITCH_DIR, PUBLIC_PITCH_DIR);
  });

  it('redirects /pitch → /pitch/ then serves the standalone deck', async () => {
    const bare = await request(app).get('/pitch').redirects(0);
    expect(bare.status).toBe(301);
    expect(bare.headers.location).toBe('/pitch/');

    const response = await request(app).get('/pitch/').redirects(0);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/html/i);
    expect(response.text).toContain('Mockifyer — Control Every API State Live');
    expect(response.text).toContain('id="deck"');
    expect(response.text).not.toMatch(/id="root"/);

    for (const clip of CLIP_FILES) {
      expect(response.text).toContain(`src="/pitch/clips/${clip}"`);
      expect(response.text).not.toContain(`src="clips/${clip}"`);
    }
  });

  it('keeps /pitch/ (no strip) so directory index + clips resolve', async () => {
    const trailing = await request(app).get('/pitch/').redirects(0);
    expect(trailing.status).toBe(200);
    expect(trailing.headers.location).toBeUndefined();
    expect(trailing.text).toContain('id="deck"');
  });

  for (const clip of CLIP_FILES) {
    it(`serves /pitch/clips/${clip} with HTTP 200`, async () => {
      const response = await request(app).get(`/pitch/clips/${clip}`).redirects(0);
      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toMatch(/video\/mp4|octet-stream/i);
      expect(Number(response.headers['content-length'] || 0)).toBeGreaterThan(1000);
    });
  }

  it('does not SPA-fallback missing pitch assets', async () => {
    const response = await request(app).get('/pitch/clips/missing-clip.mp4').redirects(0);
    expect(response.status).toBe(404);
    expect(response.text).toBe('Asset not found');
    expect(response.text).not.toMatch(/<!doctype html>/i);
  });
});
