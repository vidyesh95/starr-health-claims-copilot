# syntax=docker/dockerfile:1
FROM node:22-slim AS base
WORKDIR /app
RUN npm install -g pnpm@12.23.0 && npm cache clean --force

# Manifests only, so dependency layers survive source edits.
FROM base AS manifests
COPY . .
RUN find . -type f ! -name package.json ! -name pnpm-lock.yaml ! -name pnpm-workspace.yaml -delete

FROM base AS web-build
COPY --from=manifests /app .
RUN pnpm install --frozen-lockfile
COPY . .
# The web app may not have a build yet; serve a placeholder until it does.
RUN pnpm --filter @starr/web --if-present run build \
 && mkdir -p apps/web/dist \
 && { [ -f apps/web/dist/index.html ] || echo '<!doctype html><title>Starr Claims Copilot</title><p>The workbench is not built yet.</p>' > apps/web/dist/index.html; }

FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/apps/web/dist /srv

# One image for api, worker and migrate.
FROM base AS app
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin \
 && rm -rf /var/lib/apt/lists/*
RUN npm install -g tsx@4.23.16 && npm cache clean --force
COPY --from=manifests /app .
RUN pnpm install --frozen-lockfile --prod
COPY . .
RUN mkdir -p /data/storage && chown node:node /data/storage
ENV NODE_ENV=production STORAGE_DIR=/data/storage
USER node
CMD ["tsx", "apps/api/src/index.ts"]
