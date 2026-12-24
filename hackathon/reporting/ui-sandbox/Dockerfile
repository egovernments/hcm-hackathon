FROM node:20-bookworm-slim AS build
WORKDIR /app
COPY DIGIT-Frontend/health/micro-ui-react19 .
RUN cp web/builds/dashboard-ui/index.js web/src/index.js \
 && cp web/builds/dashboard-ui/package.json web/package.json \
 && cp -r web/builds/dashboard-ui/public/. web/public/
WORKDIR /app/web
RUN yarn install --network-timeout 300000
RUN yarn build:packages
RUN npx webpack --config webpack.prod.js

FROM nginx:mainline-alpine
ENV NGINX_ENVSUBST_FILTER=DIGIT_HOST
COPY --from=build /app/web/build /var/web/dashboard-ui
COPY hackathon/reporting/ui-sandbox/default.conf.template /etc/nginx/templates/default.conf.template
COPY hackathon/reporting/ui-sandbox/config /var/ui-config
