/** Label shown when this client has no effective Mockifyer scenario (live / unscoped). */
export const REAL_DATA_BADGE_LABEL = 'Real data';

/**
 * Minimum |simulated − wall clock| before the badge shows a date (avoids flicker
 * when clocks are nearly aligned).
 */
export const SCENARIO_BADGE_SIMULATED_DATE_MIN_DIFF_MS = 60_000;

/** High-contrast defaults when a scenario is active (bright amber + near-black text). */
export const DEFAULT_SCENARIO_BADGE_ACTIVE_COLORS = {
  backgroundColor: '#FF9500',
  textColor: '#14110A',
  borderColor: '#C77700',
} as const;

/** Calmer defaults for “Real data” (deep green + light text). */
export const DEFAULT_SCENARIO_BADGE_REAL_DATA_COLORS = {
  backgroundColor: '#1B4332',
  textColor: '#D8F3DC',
  borderColor: '#2D6A4F',
} as const;

export interface ScenarioBadgeColors {
  backgroundColor?: string;
  textColor?: string;
  borderColor?: string;
}

export interface ResolvedScenarioBadgeColors {
  backgroundColor: string;
  textColor: string;
  borderColor: string;
}

/**
 * Resolve the scenario that applies to this client for badge / menu display.
 *
 * Precedence matches hosted dashboard proxy semantics (strict lanes by default):
 * 1. Explicit lane scenario when set
 * 2. Else global scenario when client lanes are off, or when lane→global fallback is on
 * 3. Else `null` (unscoped / real data)
 */
export function resolveEffectiveClientScenario(options: {
  laneScenario?: string | null;
  globalScenario?: string | null;
  clientLanesEnabled?: boolean;
  laneGlobalFallback?: boolean;
}): string | null {
  const lane = options.laneScenario?.trim() || null;
  if (lane) {
    return lane;
  }
  const global = options.globalScenario?.trim() || null;
  if (!options.clientLanesEnabled || options.laneGlobalFallback === true) {
    return global;
  }
  return null;
}

function dateManipulationHasEffect(
  dm: Record<string, unknown> | null | undefined
): boolean {
  if (!dm || typeof dm !== 'object') {
    return false;
  }
  const fixed = dm.fixedDate;
  const hasFixed = fixed !== undefined && fixed !== null && fixed !== '';
  const hasOffset =
    dm.offset !== undefined && dm.offset !== null && typeof dm.offset === 'number';
  const tz = dm.timezone;
  const hasTz = tz !== undefined && tz !== null && tz !== '';
  return hasFixed || hasOffset || hasTz;
}

/**
 * ISO instant to show on the badge when this client’s effective clock is simulated
 * (lane date if set, else scenario date-config) and differs from wall-clock time.
 * Returns `null` when there is no simulated date (or under unscoped / real data).
 */
export function resolveSimulatedBadgeDateIso(options: {
  /** When true, traffic is unscoped — never show a simulated date. */
  isRealData?: boolean;
  laneFixedDate?: string | null;
  dateManipulation?: Record<string, unknown> | null;
  /** Effective `currentDate` from `GET /api/date-config`. */
  currentDate?: string | null;
  nowMs?: number;
  minDiffMs?: number;
}): string | null {
  if (options.isRealData === true) {
    return null;
  }

  const lane = options.laneFixedDate?.trim() || null;
  const hasScenarioManipulation = dateManipulationHasEffect(options.dateManipulation);
  if (!lane && !hasScenarioManipulation) {
    return null;
  }

  const current = options.currentDate?.trim() || null;
  const fixedFromDm =
    typeof options.dateManipulation?.fixedDate === 'string' &&
    options.dateManipulation.fixedDate.trim()
      ? options.dateManipulation.fixedDate.trim()
      : null;

  const candidate = lane || current || fixedFromDm;
  if (!candidate) {
    return null;
  }

  const parsed = Date.parse(candidate);
  if (Number.isNaN(parsed)) {
    return null;
  }

  const nowMs = options.nowMs ?? Date.now();
  const minDiff = options.minDiffMs ?? SCENARIO_BADGE_SIMULATED_DATE_MIN_DIFF_MS;
  if (Math.abs(parsed - nowMs) < minDiff) {
    return null;
  }

  return new Date(parsed).toISOString();
}

/** Compact, locale-friendly date/time for the badge (e.g. `19 Jan 2027 05:40`). */
export function formatCompactSimulatedDate(
  iso: string,
  locale?: string
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const formatted = date.toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return formatted.replace(/,/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Human-readable floating badge text for the effective scenario, optionally
 * with a simulated clock suffix (`jetlag · 19 Jan 2027 05:40`).
 */
export function formatScenarioBadgeLabel(
  activeScenario: string | null | undefined,
  simulatedDateIso?: string | null,
  locale?: string
): string {
  const name =
    typeof activeScenario === 'string' && activeScenario.trim()
      ? activeScenario.trim()
      : REAL_DATA_BADGE_LABEL;
  if (!simulatedDateIso?.trim()) {
    return name;
  }
  const datePart = formatCompactSimulatedDate(simulatedDateIso, locale);
  return datePart ? `${name} · ${datePart}` : name;
}

/** Merge optional color overrides onto standout defaults. */
export function resolveScenarioBadgeColors(options: {
  isRealData: boolean;
  activeColors?: ScenarioBadgeColors | null;
  realDataColors?: ScenarioBadgeColors | null;
}): ResolvedScenarioBadgeColors {
  const defaults = options.isRealData
    ? DEFAULT_SCENARIO_BADGE_REAL_DATA_COLORS
    : DEFAULT_SCENARIO_BADGE_ACTIVE_COLORS;
  const overrides = options.isRealData
    ? options.realDataColors
    : options.activeColors;
  return {
    backgroundColor: overrides?.backgroundColor?.trim() || defaults.backgroundColor,
    textColor: overrides?.textColor?.trim() || defaults.textColor,
    borderColor: overrides?.borderColor?.trim() || defaults.borderColor,
  };
}
