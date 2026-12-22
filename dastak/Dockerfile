# Dastak — single deployable service for `hack-deploy`.
# Listens on 0.0.0.0:${PORT:-8080}.
#
# No secret is baked in here. ANTHROPIC_API_KEY, HCM_URL, DATABASE_URL and the
# HCM credentials are all injected as environment variables at runtime.

# Node 24, not 20: Dastak's own record (the refusal reasons, recipient names,
# skip reasons and SOP checks HCM has no field for) is kept in `node:sqlite`,
# which ships with Node and needs no native build — but which does not exist
# before 22 and needs a flag before 23.4. The alternative was better-sqlite3
# and a C toolchain in the runtime image, which is the bigger change.

# ---- build ----------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY contracts ./contracts
COPY config ./config
COPY server ./server
RUN npm run build

# ---- runtime --------------------------------------------------------------
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
# Served to the browser.
COPY web ./web
# Tenant config is read from disk at runtime so it can be swapped without a rebuild.
COPY config ./config

# Drop privileges. The node image ships a non-root `node` user.
USER node

ENV PORT=8080
EXPOSE 8080

CMD ["node", "dist/server/index.js"]
