# Built from the reporting folder (see run.sh), so both the screen and the backend are in reach.

# The screen: installed from the lock file, without running package scripts.
FROM node:22-slim AS ui
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY frontend .

# "./run.sh test" builds this stage to lint and test the screen.
FROM ui AS ui-check
RUN npm run lint && npm test

FROM ui AS ui-build
RUN npm run build

FROM python:3.12-slim
WORKDIR /srv
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app app
COPY backend/tests tests
COPY backend/pyproject.toml .
COPY --from=ui-build /ui/dist app/static
USER 1000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
