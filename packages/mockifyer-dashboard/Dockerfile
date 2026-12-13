# Slim image for the hosted Mockifyer dashboard only.
# Build context must be the monorepo root (file:../mockifyer-core).
#
#   docker build -f packages/mockifyer-dashboard/Dockerfile -t mockifyer-dashboard .
#   docker run --rm -p 3002:3002 -e PORT=3002 mockifyer-dashboard
#
# Railway: set RAILWAY_DOCKERFILE_PATH=packages/mockifyer-dashboard/Dockerfile
# (or railway.json builder.dockerfilePath). Do not use the repo root Dockerfile
# for this service — that image builds mockifyer-web.

FROM node:20.19.5-alpine AS build

# better-sqlite3 needs a toolchain when no prebuild matches the alpine ABI
RUN apk add --no-cache python3 make g++

WORKDIR /app

# Skip Playwright / Puppeteer browser downloads if any transitive install pulls them in
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PUPPETEER_SKIP_DOWNLOAD=1 \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=1 \
    CI=true \
    npm_config_audit=false \
    npm_config_fund=false

# --- mockifyer-core (workspace dep via file:../mockifyer-core) ---
COPY packages/mockifyer-core/package.json packages/mockifyer-core/package-lock.json ./packages/mockifyer-core/
COPY packages/mockifyer-core/tsconfig.json ./packages/mockifyer-core/
COPY packages/mockifyer-core/src ./packages/mockifyer-core/src
COPY packages/mockifyer-core/bin ./packages/mockifyer-core/bin

WORKDIR /app/packages/mockifyer-core
RUN npm ci && npm run build

# --- mockifyer-dashboard (+ frontend) ---
WORKDIR /app
COPY packages/mockifyer-dashboard/package.json packages/mockifyer-dashboard/package-lock.json ./packages/mockifyer-dashboard/
COPY packages/mockifyer-dashboard/tsconfig.json ./packages/mockifyer-dashboard/
COPY packages/mockifyer-dashboard/bin ./packages/mockifyer-dashboard/bin
COPY packages/mockifyer-dashboard/src ./packages/mockifyer-dashboard/src
COPY packages/mockifyer-dashboard/frontend ./packages/mockifyer-dashboard/frontend

WORKDIR /app/packages/mockifyer-dashboard
RUN npm ci \
  && npm --prefix frontend ci \
  && npm run build:backend \
  && npm --prefix frontend run build \
  && npm prune --omit=dev

# --- runtime ---
FROM node:20.19.5-alpine AS runtime

# better-sqlite3 ships a native .node built in the previous stage for this same base image
RUN apk add --no-cache tini

WORKDIR /app/packages/mockifyer-dashboard

ENV NODE_ENV=production \
    MOCKIFYER_PATH=/data \
    MOCKIFYER_DASHBOARD_DEMO_MODE=true \
    PORT=3002

COPY --from=build /app/packages/mockifyer-core /app/packages/mockifyer-core
COPY --from=build /app/packages/mockifyer-dashboard/package.json ./
COPY --from=build /app/packages/mockifyer-dashboard/node_modules ./node_modules
COPY --from=build /app/packages/mockifyer-dashboard/dist ./dist
COPY --from=build /app/packages/mockifyer-dashboard/bin ./bin
COPY --from=build /app/packages/mockifyer-dashboard/public ./public
COPY packages/mockifyer-dashboard/docker-entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh bin/mockifyer-dashboard \
  && mkdir -p /data

# Do not declare VOLUME here — Railway rejects Dockerfile VOLUME (use a Railway Volume
# mounted at /data, or docker run -v …:/data). Default MOCKIFYER_PATH is /data.
EXPOSE 3002

ENTRYPOINT ["/sbin/tini", "--", "/entrypoint.sh"]
# Default matches docs/HOSTED_DASHBOARD.md demo flags; override CMD or pass args to change.
# Set MOCKIFYER_DASHBOARD_DEMO_MODE=false to start without --demo.
CMD []
