# Hosted dashboard local proof

Tiny two-origin demo (not a public deploy):

1. Dashboard on `:3022` (sqlite + `--demo` + CORS for the app origin)
2. Static app on `:5179` that POSTs to `/api/proxy` with a `clientId`

```bash
# from repo root, after building dashboard
npm --prefix packages/mockifyer-dashboard run build:backend
npm --prefix packages/mockifyer-dashboard/frontend run build
node examples/hosted-dashboard-demo/serve-proof.mjs
# optional screenshots (Playwright):
node examples/hosted-dashboard-demo/capture-proof.mjs
```

See [docs/HOSTED_DASHBOARD.md](../../docs/HOSTED_DASHBOARD.md).
