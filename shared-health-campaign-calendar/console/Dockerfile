# Our team's build of the HCM console, served next to the shared sandbox HCM.
#   /console/        our React build (console/build, made by ./console/build.sh)
#   /shared-calendar/  the shared calendar view (console/shared-calendar-build, made by ./console/build-shared-calendar.sh)
#   /campaign-calendar/  the calendar backend (internal address http://calendar:8080)
#   /kalenda/          Kalenda, the chat (assistant/, internal address http://assistant:8080, its /assistant/)
#   /kalenda/dashboard/  Kalenda's usage dashboard (the same service, its /usage/)
#   everything else  proxied to the sandbox HCM ($HCM_URL): APIs, /hcm-assets/, /hcm-maps/
# Deploy: ./console/build.sh && ./console/build-shared-calendar.sh && ./deploy.sh --local console console
# nginx looks up calendar and assistant once, at start-up: deploy both before the console.
FROM nginx:mainline-alpine
RUN apk upgrade --no-cache

# HCM_URL (the HCM address) has no default: hack-deploy sets it on the sandbox, and anywhere else it is
# given with -e HCM_URL=... . PORT, CALENDAR_SERVICE_URL and ASSISTANT_SERVICE_URL default to the sandbox values.
# The official nginx image fills ${...} in /etc/nginx/templates/*.template at start-up;
# the filter keeps it to our four variables.
ENV PORT=8080 \
    CALENDAR_SERVICE_URL=http://calendar:8080 \
    ASSISTANT_SERVICE_URL=http://assistant:8080 \
    NGINX_ENVSUBST_FILTER="^(PORT|HCM_URL|CALENDAR_SERVICE_URL|ASSISTANT_SERVICE_URL)$"

# Stop at start-up with a clear message when HCM_URL is missing, instead of an nginx config error.
# The image's entrypoint runs /docker-entrypoint.d/*.sh in order and stops on the first failure.
RUN printf '%s\n' '#!/bin/sh' \
      '[ -n "${HCM_URL:-}" ] || { echo "HCM_URL is not set: give the HCM address with -e HCM_URL=..." >&2; exit 1; }' \
      > /docker-entrypoint.d/05-require-hcm-url.sh \
    && chmod +x /docker-entrypoint.d/05-require-hcm-url.sh

COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY build/ /var/web/console/
COPY shared-calendar-build/ /var/web/shared-calendar/
EXPOSE 8080
