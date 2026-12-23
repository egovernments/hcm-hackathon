# The HCM console with the integrated-delivery module added, served by nginx that also forwards
# /idel/ to the integrated-delivery API and everything else to the sandbox HCM.
# Build from the folder assemble.sh makes (this file is copied to its top).
# Taken from health/micro-ui-react19/web/docker/Dockerfile; the --platform flag is left out because the
# sandbox builder rejects it.
FROM node:20-alpine AS build
RUN apk add --no-cache git
WORKDIR /app
COPY health/micro-ui-react19 .
RUN cp web/builds/console/index.js web/src/index.js \
    && cp web/builds/console/package.json web/package.json
WORKDIR /app/web
RUN yarn install \
    && yarn build:prod

FROM nginx:mainline-alpine
RUN apk upgrade --no-cache
COPY --from=build /app/web/build /var/web/console/
# Nothing about the environment is fixed here. At start-up 15-idel-env.envsh reads HCM_URL and PORT from the
# container's environment (the sandbox gives both to every service) and the rest from defaults.env, then
# nginx fills in the config template. Without HCM_URL the container stops with a message.
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY defaults.env /etc/idel/defaults.env
COPY 15-idel-env.envsh /docker-entrypoint.d/15-idel-env.envsh
RUN chmod +x /docker-entrypoint.d/15-idel-env.envsh
EXPOSE 8080
