# One image: api, worker and migrate differ only in their command (ADR 0009).
FROM node:24.22.2-slim@sha256:01d566e8d94d8c619591d78652babfccd3c6992a3dffa9ed5ab39e11cf6c70e9 AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/infra/package.json packages/infra/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/

# Production dependencies only: what runs.
FROM base AS prod-deps
RUN npm ci --omit=dev --no-audit --no-fund

# Production and development dependencies: what compiles.
FROM base AS build
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build

# Final image: no npm, no compiler, no development dependencies.
FROM base AS runtime
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules node_modules
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/infra/dist packages/infra/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/worker/dist apps/worker/dist
COPY packages/infra/migrate-mongo-config.js packages/infra/
COPY packages/infra/migrations packages/infra/migrations
USER node
CMD ["node", "apps/api/dist/main.js"]
