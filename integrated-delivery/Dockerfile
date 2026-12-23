# One service: the API and the web interface it serves. Build from the integrated-delivery folder.
FROM python:3.11-slim
WORKDIR /srv
COPY api/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY api/app ./app
COPY api/sample ./sample
COPY api/sandbox_area.json .
COPY web ./web
# Settings that are not secrets. The sandbox passes a service only DATABASE_URL, HCM_URL, PORT and TEAM, so
# anything else the deployed service needs has its value here; a variable in the container's environment
# still wins. No password, token or access key belongs in this file.
#   CONSOLE_SIGNIN=1  the console copy's signed-in users may call the API (see README, Access)
#   HCM_WRITE=0       the deployed service has no HCM login, so results are not saved to HCM
ENV PORT=8080 \
    CONSOLE_SIGNIN=1 \
    HCM_WRITE=0
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
