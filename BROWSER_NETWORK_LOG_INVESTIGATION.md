# Browser Network Log Reporting Investigation

## Conclusion: **(b) It works - just missing configuration**

## Evidence

### Code Path Analysis (fetch-v1.9.0)

**Mock hit reporting path:**
1. `packages/mockifyer-fetch/src/mockifyer-class.ts:982` - Mock hit calls `this.logNetworkEvent()`
2. `packages/mockifyer-fetch/src/mockifyer-class.ts:231` - Calls `emitMockifyerNetworkEvent()` **unconditionally**
3. `packages/mockifyer-core/src/utils/network-log.ts:625-677` - `emitMockifyerNetworkEventNow()` resolves dashboard URL and calls `emitNetworkLogEvent()`
4. `packages/mockifyer-core/src/utils/network-log.ts:340-375` - `emitNetworkLogEvent()` POSTs to dashboard if `dashboardBaseUrl` is set

**Dashboard URL resolution:**
```typescript
// packages/mockifyer-core/src/utils/network-log-dashboard-url.ts:7-19
export function resolveNetworkLogDashboardUrl(config) {
  if (config.networkLog?.enabled === false) return undefined;
  const fromEnv = process.env.MOCKIFYER_DASHBOARD_URL?.trim();
  if (fromEnv) return fromEnv;
  const fromConfig = config.networkLog?.dashboardBaseUrl?.trim();
  if (fromConfig) return fromConfig;
  const fromProxy = config.proxy?.baseUrl?.trim();
  if (fromProxy) return fromProxy;
  return undefined;  // ⬅️ No POST if undefined
}
```

## Required Configuration

For browser network log reporting to work, **one of these must be set:**

### Option 1: Explicit dashboard URL
```typescript
setupMockifyerForWeb({
  networkLog: {
    enabled: true, // defaults to true
    dashboardBaseUrl: 'http://localhost:3002',
  },
});
```

### Option 2: Use proxy.baseUrl as fallback
```typescript
setupMockifyerForWeb({
  proxy: {
    baseUrl: 'http://localhost:3002', // Used for dashboard URL if networkLog.dashboardBaseUrl not set
  },
});
```

### Option 3: Environment variable
```bash
MOCKIFYER_DASHBOARD_URL=http://localhost:3002
```

## CORS Support

**YES** - Dashboard `/api/network-events` fully supports CORS preflight:

```typescript
// packages/mockifyer-dashboard/src/utils/cors.ts:33-39
res.header('Access-Control-Allow-Origin', '*');
res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
res.header('Access-Control-Allow-Headers', '...');
if (req.method === 'OPTIONS') {
  res.sendStatus(200);
}
```

Cross-origin web apps (Expo web on port 5173 → dashboard on port 3002) work without additional configuration.

## Inertness When No Dashboard URL

**YES** - Fully inert when no dashboard URL is configured:

1. `resolveNetworkLogDashboardUrl()` returns `undefined`
2. `emitNetworkLogEvent()` line 342: `if (!base) return Promise.resolve();`
3. No POST attempted, no localhost default in production

## Why Resfeber Needed a Shim

Resfeber's setup was likely:
```typescript
setupMockifyerForWeb({
  mocks: { default: preloadedMocks },
  // ❌ NO networkLog config
  // ❌ NO proxy.baseUrl
  // ❌ NO env var
});
```

Mocks were served correctly, but `resolveNetworkLogDashboardUrl()` returned `undefined`, so no dashboard POSTs occurred.

The shim worked because it called `fetch(dashboardUrl + '/api/network-events', ...)` directly with an explicit URL.

## Fix: Documentation Only

No code changes needed. The mechanism works correctly in published 1.9.0.

**What was missing:** Clear documentation that browser setups need explicit `networkLog.dashboardBaseUrl` or `proxy.baseUrl` configuration.

## Updated Documentation Locations

1. `packages/mockifyer-fetch/README.md` - Added "Network Log & Dashboard Reporting" section
2. Expo Web section - Added note about dashboard reporting requiring config
3. Configuration examples - Show all three options (networkLog, proxy, env)
