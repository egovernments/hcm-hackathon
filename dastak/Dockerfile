# Dastak — single deployable service for `hack-deploy`.
# Listens on 0.0.0.0:${PORT:-8080}.
#
# No secret is baked in here. ANTHROPIC_API_KEY, HCM_URL, DATABASE_URL and the
# HCM credentials are all injected as environment variables at runtime.

# ---- build ----------------------------------------------------------------
FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY contracts ./contracts
COPY config ./config
COPY server ./server
RUN npm run build

# ---- runtime --------------------------------------------------------------
FROM node:20-alpine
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
