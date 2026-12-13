/**
 * Guard: when `EXPO_PUBLIC_*` is read as a Metro-dev / app-code fallback, keep
 * plain `process.env.EXPO_PUBLIC_*` member access (no `?.`, computed keys,
 * destructuring, or aliases). This does **not** fix Expo production web exports:
 * babel-preset-expo disables env inlining for `node_modules`, so library code
 * must use runtime sources (meta / config.json / localStorage / explicit options).
 */
import * as fs from 'fs';
import * as path from 'path';

const PACKAGES_SRC_ROOT = path.join(__dirname, '..', 'packages');

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']);

function walkSourceFiles(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) {
    return;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
      continue;
    }
    if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
}

/**
 * Cheap line scrubber: drop // comments and skip obvious string-only lines.
 * Avoids catastrophic regex backtracking on large sources.
 */
function lineForScan(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
    return null;
  }
  const withoutLineComment = line.replace(/\/\/.*$/, '');
  return withoutLineComment;
}

function findViolations(source: string, relPath: string): string[] {
  const violations: string[] = [];
  const lines = source.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lineForScan(lines[i]);
    if (line == null) {
      continue;
    }

    if (/process\.env\?\.EXPO_PUBLIC_[A-Z0-9_]+/.test(line)) {
      violations.push(`${relPath}:${i + 1}: optional chaining on process.env.EXPO_PUBLIC_*`);
    }
    if (/process\.env\[\s*['"`]EXPO_PUBLIC_[A-Z0-9_]+['"`]\s*\]/.test(line)) {
      violations.push(`${relPath}:${i + 1}: computed process.env[EXPO_PUBLIC_*] access`);
    }
    if (/\{[^}]*\bEXPO_PUBLIC_[A-Z0-9_]+\b[^}]*\}\s*=\s*process\.env\b/.test(line)) {
      violations.push(`${relPath}:${i + 1}: destructuring EXPO_PUBLIC_* from process.env`);
    }
    // Alias forms: env.EXPO_PUBLIC_* / env?.EXPO_PUBLIC_* (not process.env.EXPO_PUBLIC_*)
    if (/(?<!process\.env)\?\.EXPO_PUBLIC_[A-Z0-9_]+/.test(line)) {
      violations.push(`${relPath}:${i + 1}: aliased env?.EXPO_PUBLIC_*`);
    }
    if (/(?<!process\.env)\.EXPO_PUBLIC_[A-Z0-9_]+/.test(line)) {
      // Ignore import/export type mentions and bare identifiers without a leading property access
      // already covered; this catches `env.EXPO_PUBLIC_*` and similar.
      violations.push(`${relPath}:${i + 1}: aliased env.EXPO_PUBLIC_* (use process.env.EXPO_PUBLIC_*)`);
    }
  }

  return violations;
}

describe('Expo EXPO_PUBLIC_* env access guard', () => {
  it('forbids optional/computed/aliased EXPO_PUBLIC reads under packages/*/src', () => {
    const packageDirs = fs
      .readdirSync(PACKAGES_SRC_ROOT, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(PACKAGES_SRC_ROOT, d.name, 'src'));

    const files: string[] = [];
    for (const srcDir of packageDirs) {
      walkSourceFiles(srcDir, files);
    }

    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const raw = fs.readFileSync(file, 'utf8');
      const rel = path.relative(path.join(__dirname, '..'), file);
      violations.push(...findViolations(raw, rel));
    }

    expect(violations).toEqual([]);
  });
});
