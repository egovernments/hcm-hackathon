# The dashboard: a static build served by nginx, which passes /fieldwatch, /api and /health to the engine, so the browser
# sees one address. On the sandbox: hack-deploy fieldwatch-ui --mem 256Mi
#
# Settings, like the HCM services: defaults here, overridden by the deployment.
#   At run time (hack-deploy --env, Helm env): FIELDWATCH_ENGINE_URL, the engine's address.
#   At build time (docker build --build-arg): the VITE_ settings, which Vite writes into the built files.
FROM node:20-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# false: call the engine, not the in-browser mock. A built site has no /ai helper, so the AI comment check stays off.
ARG VITE_USE_MOCK=false
ARG VITE_CAMPAIGN_TIMEZONE=Asia/Kolkata
ARG VITE_API_BASE=
ARG VITE_MAP_TILE_URL=
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine
# The image's entrypoint fills in templates/*.template into conf.d at start-up.
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /src/dist /usr/share/nginx/html
ENV FIELDWATCH_ENGINE_URL=http://fieldwatch-engine:8080
EXPOSE 8080
