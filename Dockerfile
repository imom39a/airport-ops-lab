FROM node:24.18.1-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.19.0 --activate
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm exec tsc --noEmit --project tsconfig.container.json \
    && pnpm --filter @airline/platform-ui build \
    && pnpm ui:catalog:build

FROM node:24.18.1-bookworm-slim
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY --from=build --chown=node:node /app /app
ENV NODE_ENV=production
ENV OPS_PORT=4318
ENV OPS_DATABASE_PATH=/data/airline-ops.sqlite
EXPOSE 4318
VOLUME ["/data"]
USER node
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:4318/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "apps/service/src/main.ts"]
