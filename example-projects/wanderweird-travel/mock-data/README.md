# WanderWeird example mock-data (Maestro launch-argument scenarios)

Two scenarios, `default` and `guide-demo-2`, so a Maestro `launchApp` argument
`{ scenario: ... }` can replay a visibly different Discover temperature.

## Provenance (30 Nov 2026)

These files are recordings of the **WanderWeird mobile app's gateway HTTP
calls** (`/api/auth/login`, `/api/auth/me`, `/api/cms/navigation`,
`/api/cms/tabs/*`, `/api/trips`, `/api/trips/destinations`,
`/api/discover?destinationKey=atlantis`).

They were captured from a real running stack on isolated ports 15200–15205
(not the shared mockifyer-demo processes on :3002 / :4200 / :4201 / :4203).
Request URLs in the files were rewritten to `http://10.0.2.2:4200`, which is
the Android emulator's default gateway origin.

Open-Meteo was not reachable from the recording environment (`api.open-meteo.com`
resolved to 198.18.0.1 and the connection timed out). `wander-api` therefore
served its built-in fallback weather (`source: "fallback"`,
`current.temperature_2m: 18`) inside the recorded Discover payload. That
fallback value is what `default` replays.

`guide-demo-2` is a copy of the same recordings, with only
`weather.current.temperature_2m` changed to `99` so the Maestro flow has a
stable, visible contrast. That temperature field is hand-edited; it is not a
second live weather recording.

`alwaysUseRealApi` is `false` so the app actually replays these files.
