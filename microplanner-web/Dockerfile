# The web app as static files, and /api passed on to the microplanner API (same origin: no CORS needed).
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY --from=build /src/dist /usr/share/nginx/html
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
# API_URL: where the API runs, without a slash at the end.
ENV PORT=8080 API_URL=http://api:8080 NGINX_ENVSUBST_FILTER="^(PORT|API_URL)$"
EXPOSE 8080
