# One service: the API and the web interface it serves. Build from the integrated-delivery folder.
FROM python:3.11-slim
WORKDIR /srv
COPY api/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY api/app ./app
COPY api/sample ./sample
COPY api/sandbox_area.json .
COPY web ./web
ENV PORT=8080
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
