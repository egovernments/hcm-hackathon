FROM node:20-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY static ./static
COPY --from=web /web/dist ./web/dist
# The application database holds flags, audit, dismissals and investigations. It lives on /data, which must be a volume
# (see docker-compose.yml: the named volume niramaya_engine_data), never in the container's own writable layer or /tmp.
RUN mkdir -p /data
ENV PYTHONUNBUFFERED=1 DB_PATH=/data/niramaya.db
VOLUME ["/data"]
EXPOSE 8080
# The sandbox injects PORT; default 8080. Start-up never resets the database: an empty one gets the synthetic demo day once,
# an existing one is kept. The manager's "Reset day" works only if NIRAMAYA_ALLOW_DEMO_RESET=1 is set deliberately.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
