/**
 * Automated secret scan for Playwright videos before public Release upload.
 *
 * Samples frames (default 1 fps) via ffmpeg, OCRs them (tesseract when available),
 * and fails closed if a known secret value or credential-like pattern appears.
 * Never prints secret values — only pattern / env-var *names*.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/** Credential-ish patterns scanned in OCR text (values never logged). */
export const SECRET_TEXT_PATTERNS = [
  /\bBearer\s+[A-Za-z0-9._\-/=+]{8,}/i,
  /\bBasic\s+[A-Za-z0-9+/=]{8,}/i,
  /apikey\s*[:=]\s*['"]?[^\s'"]{6,}/i,
  /api[_-]?key\s*[:=]\s*['"]?[^\s'"]{6,}/i,
  /access[_-]?token\s*[:=]\s*['"]?[^\s'"]{6,}/i,
  /password\s*[:=]\s*['"]?[^\s'"]{4,}/i,
  /secret\s*[:=]\s*['"]?[^\s'"]{6,}/i,
  /-----BEGIN (?:RSA )?PRIVATE KEY-----/,
];

/**
 * Env var names whose values are treated as secrets when present (never logged).
 */
export const SECRET_ENV_NAME_HINTS = [
  /KEY$/i,
  /TOKEN$/i,
  /SECRET$/i,
  /PASSWORD$/i,
  /PASS$/i,
  /CREDENTIAL/i,
  /^AWS_/i,
  /API_KEY/i,
];

/**
 * Collect secret strings from env without returning names paired in logs.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string[]}
 */
export function collectSecretValuesFromEnv(env = process.env) {
  /** @type {string[]} */
  const values = [];
  for (const [name, value] of Object.entries(env)) {
    if (!value || value.length < 4) continue;
    if (!SECRET_ENV_NAME_HINTS.some((re) => re.test(name))) continue;
    // Skip obvious non-secrets
    if (/^(true|false|0|1|on|off)$/i.test(value)) continue;
    if (value.startsWith('http://') || value.startsWith('https://')) continue;
    values.push(value);
  }
  return values;
}

/**
 * Scan OCR / plain text for secret patterns or known values.
 * @param {string} text
 * @param {{ secretValues?: string[] }} [opts]
 * @returns {{ ok: boolean, reasons: string[] }}
 */
export function scanTextForSecrets(text, opts = {}) {
  const reasons = [];
  if (!text || !text.trim()) {
    return { ok: true, reasons: [] };
  }
  for (const re of SECRET_TEXT_PATTERNS) {
    if (re.test(text)) {
      reasons.push(`matched credential pattern ${re.source.slice(0, 40)}…`);
    }
  }
  for (const secret of opts.secretValues || []) {
    if (secret && text.includes(secret)) {
      reasons.push('matched a CI secret env value');
    }
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Extract JPEG frames at ~1 fps into a temp directory.
 * @param {string} videoPath
 * @param {{ fps?: number, ffmpegPath?: string, workDir?: string }} [opts]
 * @returns {{ framesDir: string, frameFiles: string[], error?: string }}
 */
export function extractVideoFrames(videoPath, opts = {}) {
  const fps = opts.fps ?? 1;
  const ffmpeg = opts.ffmpegPath || 'ffmpeg';
  const framesDir = opts.workDir || fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-vid-frames-'));
  fs.mkdirSync(framesDir, { recursive: true });
  const pattern = path.join(framesDir, 'frame-%05d.jpg');
  const result = spawnSync(
    ffmpeg,
    ['-y', '-i', videoPath, '-vf', `fps=${fps}`, '-q:v', '5', pattern],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) {
    return {
      framesDir,
      frameFiles: [],
      error: (result.stderr || result.stdout || 'ffmpeg failed').slice(0, 400),
    };
  }
  const frameFiles = fs
    .readdirSync(framesDir)
    .filter((f) => f.endsWith('.jpg'))
    .map((f) => path.join(framesDir, f))
    .sort();
  return { framesDir, frameFiles };
}

/**
 * OCR one image with tesseract CLI. Returns empty string if unavailable.
 * @param {string} imagePath
 * @param {{ tesseractPath?: string }} [opts]
 */
export function ocrImage(imagePath, opts = {}) {
  const bin = opts.tesseractPath || 'tesseract';
  const result = spawnSync(bin, [imagePath, 'stdout', '-l', 'eng', '--psm', '6'], {
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
  });
  if (result.status !== 0) {
    return { text: '', error: (result.stderr || 'tesseract failed').slice(0, 200) };
  }
  return { text: result.stdout || '', error: undefined };
}

/**
 * Full video scrub check. Fail closed if ffmpeg/tesseract missing or a secret hits.
 *
 * @param {string} videoPath
 * @param {{
 *   secretValues?: string[],
 *   fps?: number,
 *   ffmpegPath?: string,
 *   tesseractPath?: string,
 *   ocrImpl?: (imagePath: string) => { text: string, error?: string },
 *   extractImpl?: typeof extractVideoFrames,
 * }} [opts]
 */
export function scrubCheckVideo(videoPath, opts = {}) {
  if (!fs.existsSync(videoPath)) {
    return {
      ok: false,
      withheld: true,
      reason: 'video file missing',
      details: [],
    };
  }

  const extract = opts.extractImpl || extractVideoFrames;
  const extracted = extract(videoPath, {
    fps: opts.fps ?? 1,
    ffmpegPath: opts.ffmpegPath,
  });
  if (extracted.error || !extracted.frameFiles.length) {
    return {
      ok: false,
      withheld: true,
      reason: 'frame extraction failed — video withheld',
      details: extracted.error ? [extracted.error] : ['no frames'],
    };
  }

  const ocr = opts.ocrImpl || ((imagePath) => ocrImage(imagePath, { tesseractPath: opts.tesseractPath }));
  const secretValues = opts.secretValues ?? collectSecretValuesFromEnv();
  /** @type {string[]} */
  const details = [];
  let anyOcr = false;

  for (const frame of extracted.frameFiles) {
    const { text, error } = ocr(frame);
    if (error && !text) {
      details.push(`ocr error on ${path.basename(frame)}`);
      continue;
    }
    anyOcr = true;
    const scan = scanTextForSecrets(text, { secretValues });
    if (!scan.ok) {
      return {
        ok: false,
        withheld: true,
        reason: 'secret-like content detected in sampled frames — video withheld',
        details: scan.reasons,
      };
    }
  }

  if (!anyOcr) {
    return {
      ok: false,
      withheld: true,
      reason: 'OCR unavailable — video withheld',
      details,
    };
  }

  return { ok: true, withheld: false, reason: null, details: [] };
}
