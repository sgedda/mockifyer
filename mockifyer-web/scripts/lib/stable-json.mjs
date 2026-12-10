/**
 * Deterministic JSON helpers for Atlas history (stable key order, sorted arrays).
 */

/**
 * Recursively sort object keys; leave arrays in caller-defined order unless sorted by `sortArraysBy`.
 * @param {unknown} value
 * @returns {unknown}
 */
export function sortKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map((item) => sortKeysDeep(item));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeysDeep(/** @type {Record<string, unknown>} */ (value)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Stable JSON string (sorted keys, 2-space indent, trailing newline).
 * @param {unknown} value
 */
export function stableStringify(value) {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}

/**
 * @param {unknown} value
 */
export function stableStringifyCompact(value) {
  return JSON.stringify(sortKeysDeep(value));
}
