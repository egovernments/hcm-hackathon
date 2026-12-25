# Supervisor Next Best Action (Six PM Sharp). One dependency: the Postgres driver, used only when a database login is set.
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY service ./service
COPY mock ./mock
ENV PORT=8080 PYTHONUNBUFFERED=1
EXPOSE 8080
USER nobody
CMD ["python", "-m", "service"]
