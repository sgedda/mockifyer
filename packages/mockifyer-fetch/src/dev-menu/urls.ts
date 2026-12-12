/** Settings Client lanes card hash (`#client-lanes`). */
export const CLIENT_LANES_SECTION_ID = 'client-lanes';

/**
 * Build the dashboard Settings → Client lanes deep link for a lane.
 * Example: `https://dashboard.example.com/settings?clientId=visitor-abc#client-lanes`
 */
export function clientLaneSettingsUrl(
  dashboardBaseUrl: string,
  clientId?: string | null
): string {
  const base = dashboardBaseUrl.trim().replace(/\/+$/, '');
  if (!base) {
    throw new Error('dashboardBaseUrl is required');
  }
  const id = clientId?.trim();
  const qs = id ? `?clientId=${encodeURIComponent(id)}` : '';
  return `${base}/settings${qs}#${CLIENT_LANES_SECTION_ID}`;
}

/**
 * Date Config page deep link optionally scoped to a lane.
 * Example: `https://dashboard.example.com/date-config?clientId=lane-1`
 */
export function dateConfigUrl(dashboardBaseUrl: string, clientId?: string | null): string {
  const base = dashboardBaseUrl.trim().replace(/\/+$/, '');
  if (!base) {
    throw new Error('dashboardBaseUrl is required');
  }
  const id = clientId?.trim();
  const qs = id ? `?clientId=${encodeURIComponent(id)}` : '';
  return `${base}/date-config${qs}`;
}
