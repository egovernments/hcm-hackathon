# The console as one service for the hackathon server: run `hack-deploy console` in this folder.
# (docker/Dockerfile builds the standard DIGIT variants, which rely on an ingress for the APIs.)
FROM node:20-alpine AS build
RUN apk add --no-cache git
WORKDIR /app
COPY . .
# index.html loads the global config from here; nginx answers it from HCM_URL.
ENV REACT_APP_GLOBAL=/workbench-ui/globalConfigs.js NODE_OPTIONS=--max-old-space-size=4096
RUN yarn install --frozen-lockfile --network-timeout 600000
RUN yarn build:prod

FROM nginx:alpine
# HCM_URL and PORT come from the platform. Without HCM_URL nginx stops with: unknown "hcm_url" variable.
ENV PORT=8080
COPY docker/nginx.deploy.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/build /var/web/workbench-ui
