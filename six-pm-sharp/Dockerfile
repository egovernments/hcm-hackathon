# Supervisor Next Best Action (Six PM Sharp). Standard library only: nothing to install.
FROM python:3.12-slim
WORKDIR /app
COPY service ./service
COPY mock ./mock
ENV PORT=8080 PYTHONUNBUFFERED=1
EXPOSE 8080
USER nobody
CMD ["python", "-m", "service"]
