FROM python:3.12-slim

WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# deploy.env is optional: the pattern copies it when it is there and nothing when it is not.
COPY defaults.env deploy.en[v] ./
# The service does not run as root. A settings file copied in with an owner-only mode would
# stop it starting, so both are made readable; neither holds a secret.
RUN chmod 644 /srv/*.env
COPY app ./app
COPY seed ./seed
COPY seed-villages ./seed-villages
COPY web ./web

RUN useradd --system --no-create-home crosswalk
USER crosswalk

ENV PORT=8080
EXPOSE 8080
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port \"$PORT\""]
