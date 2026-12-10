# WanderWeird Android Atlas (committed seed)

Local/dev fallback for `/atlas/wanderweird/android/`. Live packages are published by
`.github/workflows/e2e-android.yml` (workflow_dispatch on `main`) to GitHub Pages and
archived under `wanderweird-android/` on the orphan `atlas-history` branch.

This seed reuses scrubbed WanderWeird traffic so Express can fall back offline; CI
replaces it when an Android run produces real traffic. Web and Android never overwrite
each other.
