# Six PM Sharp: the HCM Console ("console" build) with the Supervisor Next Best Action screen in its dashboard module.
# Build from this folder:  hack-deploy console        (docs: six-pm-sharp/docs/hcm-integration.md)
FROM node:20-alpine AS build
RUN apk add --no-cache git
WORKDIR /app
# Only what the build needs, so a change to the proxy settings does not rebuild the console.
COPY package.json ./
COPY web ./web
# The same steps as web/docker/Dockerfile for the "console" variant.
RUN cp web/builds/console/index.js web/src/index.js \
    && cp web/builds/console/package.json web/package.json \
    && cp -r web/builds/console/public/. web/public/
WORKDIR /app/web
ENV REACT_APP_GLOBAL=/console/globalConfigs.js
RUN yarn install && yarn build:prod

FROM nginx:mainline-alpine
RUN apk upgrade --no-cache
COPY --from=build /app/web/build /var/web/console/
COPY six-pm-sharp-console/nginx.conf.template /etc/nginx/templates/default.conf.template
# PORT and HCM_URL come from the hackathon platform. The next-best-action service is the team's default service.
# CONSOLE_CONFIG_PATH is where HCM serves its console settings; ROLE_BASED_HOMECARD is explained in the nginx template.
ENV PORT=8080 NEXT_BEST_ACTION_UPSTREAM=http://app:8080 CONSOLE_CONFIG_PATH=/hcm-assets/globalConfigsConsoleDemo.js ROLE_BASED_HOMECARD=false
EXPOSE 8080
