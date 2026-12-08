# Resfeber Atlas (observed hops)

Static, scrubbed Mockifyer Atlas for the Resfeber travel PWA (Expo web + Cloudflare Pages Functions), built from **observed**
network events: browser → `/api/*` → upstream. Six scenarios (istanbul-rain, kl-arrival, weather-down, slow-sights,
rates-down, events-empty). Light mode only. Served at `/atlas/resfeber/`.

| File | Role |
|------|------|
| `index.html` | Provenance bar (same layout as WanderWeird); iframes the interactive Atlas |
| `atlas.html` | Interactive Atlas (events embedded), from `buildAtlasDocHtmlFiles(map, networkEvents)` |
| `bodies-search.json` | Payload search corpus fetched by `atlas.html` |
| `preview.jpg` | Overview + diagram crop |
| `manifest.json` | Provenance + counts |

## How the hops were observed

The Pages Functions (weather, rates, places, events, sights) ran for real under `wrangler pages dev` with one dev-only
`functions/_middleware.ts` (`withMockifyerPages`, `config.clientId`, `networkLog.dashboardBaseUrl`). A browser stand-in using
`@sgedda/mockifyer-fetch/web` called each route; the middleware reported each function-side call to the Mockifyer dashboard
with `parentRequestId` = the browser's request-id header. Every function → upstream edge in this Atlas is such an event;
none is inferred from source.

## What is replayed, not live

- Upstream responses were served from scrubbed fixtures (mock hits), so durations are replay timings, not real network latency.
  The one configured exception: `slow-sights` delays the centre-cell Wikipedia geosearch by 20 s.
- `weather-down` (Open-Meteo 503) and `events-empty` (empty Ticketmaster body, at Istanbul coordinates) are edited variants of
  recorded fixtures; `rates-down` uses the recorded Frankfurter 503 fixture.
- The Wikipedia/Wikidata fixtures were recorded once, live and keyless (Istanbul and Kuala Lumpur only).
- Google Places, hotels, LiteAPI and Travelpayouts are not part of this run.
- Coordinates are city-level Istanbul (41.008, 28.978) and Kuala Lumpur (3.139, 101.687) only.
- Bodies of Geoapify, Ticketmaster and Wikipedia responses (and the `/api/places|events|sights` payloads that carry them) are omitted.

## Attribution

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). Place facts from Wikipedia (CC BY-SA 4.0) and Wikidata (CC0).
Exchange rates: Frankfurter (ECB reference data).
