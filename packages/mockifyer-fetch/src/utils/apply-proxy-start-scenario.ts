import { joinProxyDashboardApiUrl } from '@sgedda/mockifyer-core';

export interface ApplyProxyStartScenarioOptions {
  dashboardBaseUrl: string;
  clientId: string;
  scenario: string;
  /** Override fetch (tests / unpatched). Defaults to `globalThis.fetch`. */
  fetchImpl?: typeof fetch;
}

/**
 * One-shot lane assignment via `PUT /api/client-lanes/:clientId/scenario`.
 * Failures are logged and swallowed so setup can continue without a pinned body scenario.
 */
export async function applyProxyStartScenario(
  options: ApplyProxyStartScenarioOptions
): Promise<boolean> {
  const dashboardBaseUrl = options.dashboardBaseUrl.trim();
  const clientId = options.clientId.trim();
  const scenario = options.scenario.trim();
  if (!dashboardBaseUrl || !clientId || !scenario) {
    return false;
  }

  const url = joinProxyDashboardApiUrl(
    dashboardBaseUrl,
    `api/client-lanes/${encodeURIComponent(clientId)}/scenario`
  );
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  try {
    const response = await fetchFn(url, {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ scenario }),
    });
    if (!response.ok) {
      console.warn(
        `[Mockifyer Web] proxyStartScenario: failed to set lane "${clientId}" → "${scenario}" (${response.status})`
      );
      return false;
    }
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(
      `[Mockifyer Web] proxyStartScenario: failed to set lane "${clientId}" → "${scenario}": ${detail}`
    );
    return false;
  }
}
