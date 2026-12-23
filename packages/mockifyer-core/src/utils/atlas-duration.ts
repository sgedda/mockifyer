/**
 * Format hop durations for Atlas HTML without float noise
 * (e.g. `99.64200000000001ms` → `100ms`).
 */

/**
 * Round a duration for display:
 * - ≥ 10ms → whole milliseconds
 * - &lt; 10ms → one decimal place (trailing `.0` dropped)
 */
export function roundAtlasDurationMs(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  const abs = Math.abs(ms);
  if (abs >= 10) return Math.round(ms);
  return Math.round(ms * 10) / 10;
}

/**
 * Human-readable duration label, e.g. `100ms` or `1.2ms`.
 */
export function formatAtlasDurationMs(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  const rounded = roundAtlasDurationMs(ms);
  if (Math.abs(rounded) >= 10 || Number.isInteger(rounded)) {
    return `${rounded}ms`;
  }
  return `${rounded.toFixed(1)}ms`;
}
