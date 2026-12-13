/**
 * Normalize a date-only or datetime string to ISO for the dashboard lane date API.
 * Accepts `YYYY-MM-DD` (noon UTC) or a full parseable ISO / locale date string.
 */
export function toIsoFixedDate(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Date is required');
  }
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T12:00:00.000Z`
    : trimmed;
  const parsed = new Date(candidate);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid date. Use YYYY-MM-DD or full ISO 8601.');
  }
  return parsed.toISOString();
}

/** Shift calendar days from a base (default: now), returning date-only `YYYY-MM-DD`. */
export function shiftCalendarDays(days: number, from: Date = new Date()): string {
  const next = new Date(from.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}
