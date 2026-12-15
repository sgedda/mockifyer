/** Label shown when this client has no effective Mockifyer scenario (live / unscoped). */
export const REAL_DATA_BADGE_LABEL = 'Real data';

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

/** Human-readable floating badge text for the effective scenario. */
export function formatScenarioBadgeLabel(activeScenario: string | null | undefined): string {
  const name = typeof activeScenario === 'string' ? activeScenario.trim() : '';
  return name || REAL_DATA_BADGE_LABEL;
}
