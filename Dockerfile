# syntax=docker/dockerfile:1
# The server, which also serves the web app built here, on Node's own TypeScript support.
ARG NODE_IMAGE=node:24.24.0-alpine3.25

# Neither the web app nor the server's dependencies, all plain JavaScript, differ between processors, so both are
# made on the builder's own.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS manifests
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/agent/package.json packages/agent/
COPY packages/core/package.json packages/core/
COPY packages/layout/package.json packages/layout/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/

FROM manifests AS web
# The @rudehn/* packages come from GitHub Packages. The token is a build secret, there for this step alone and never
# written to a layer. No package's own script runs, so none can use it: the job that builds can publish packages.
RUN --mount=type=secret,id=github_token,env=GITHUB_TOKEN,required=true npm ci --ignore-scripts --workspace @strata/web
COPY tsconfig.base.json ./
COPY packages/agent packages/agent
COPY packages/core packages/core
COPY packages/layout packages/layout
COPY apps/web apps/web
RUN npm run build --workspace @strata/web

FROM manifests AS server-dependencies
# npm nests a package under a workspace only when versions clash, so those folders may well not be there.
RUN npm ci --ignore-scripts --omit=dev --workspace @strata/server \
    && mkdir -p apps/server/node_modules packages/agent/node_modules packages/core/node_modules

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=server-dependencies /app/node_modules node_modules
COPY --from=server-dependencies /app/packages/agent/node_modules packages/agent/node_modules
COPY --from=server-dependencies /app/packages/core/node_modules packages/core/node_modules
COPY --from=server-dependencies /app/apps/server/node_modules apps/server/node_modules
COPY packages/agent/package.json packages/agent/
COPY packages/agent/src packages/agent/src
COPY packages/core/package.json packages/core/
COPY packages/core/src packages/core/src
COPY apps/server/package.json apps/server/
COPY apps/server/src apps/server/src
COPY --from=web /app/apps/web/dist apps/web/dist
USER 1000:1000
EXPOSE 8080
# From inside the container, where the server answers its health check under any host name.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT ?? 8080}/api/health`).then((response) => process.exit(response.ok ? 0 : 1), () => process.exit(1))"]
# Node itself is the first process, so that SIGTERM reaches the server.
CMD ["node", "apps/server/src/main.ts"]
