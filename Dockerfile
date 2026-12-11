# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS workspace
WORKDIR /app

# npm resolves local workspaces from the root lockfile. Keep their manifests
# in a separate layer so editing application files can reuse dependency layers.
COPY package.json package-lock.json tsconfig.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/shared/package.json packages/shared/

# Only the Next.js build needs Tailwind and TypeScript build tooling here.
FROM workspace AS web-build
ENV NEXT_TELEMETRY_DISABLED=1
RUN --mount=type=cache,target=/root/.npm npm ci --workspace @doclens/web --include-workspace-root
COPY apps/web/ apps/web/
COPY packages/shared/src/ packages/shared/src/

# The builder's cache can be reused on the same builder. The compiled routes
# and static assets live outside this mount and become part of the web image.
RUN --mount=type=cache,target=/app/apps/web/.next/cache npm run build -w @doclens/web

# Install the web runtime in a fresh stage. The custom Next.js server runs with
# tsx, which is a production dependency declared by the root workspace.
FROM workspace AS web
LABEL org.opencontainers.image.title="DocLens web" \
      org.opencontainers.image.description="Next.js frontend and same-origin API proxy for DocLens"
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --workspace @doclens/web --include-workspace-root
COPY apps/web/ apps/web/
COPY packages/shared/src/ packages/shared/src/
# Next.js can write runtime caches here as the unprivileged node user.
COPY --from=web-build --chown=node:node /app/apps/web/.next/ apps/web/.next/
USER node
CMD ["npm", "run", "start", "-w", "@doclens/web"]

# Compose uses this image for Express, the ingestion worker, and the migration
# job. It supplies the worker and migration commands through service overrides.
FROM workspace AS services
LABEL org.opencontainers.image.title="DocLens services" \
      org.opencontainers.image.description="Express API, document ingestion worker, and PostgreSQL migrations for DocLens"
ENV NODE_ENV=production
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --workspace @doclens/api --workspace @doclens/worker --include-workspace-root
COPY apps/api/src/ apps/api/src/
COPY apps/worker/src/ apps/worker/src/
COPY packages/core/src/ packages/core/src/
COPY packages/shared/src/ packages/shared/src/
COPY db/migrations/ db/migrations/

# The worker loads its parser thread and the migrator reads SQL at runtime.
# Database credentials and provider keys are supplied through the environment
# when a container starts. The build context excludes local environment files.
USER node
CMD ["npm", "run", "start", "-w", "@doclens/api"]
