/**
 * Whether the Dev Menu should show dashboard deep links / open-dashboard UI.
 *
 * Default (`hideDashboardUrl` omitted or `false`) preserves today's behaviour:
 * show the footer URL and the "Open lane settings" action.
 */
export function shouldShowDashboardUrlUi(hideDashboardUrl?: boolean): boolean {
  return hideDashboardUrl !== true;
}
