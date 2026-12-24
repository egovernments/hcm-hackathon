# The microplanner API for a server. Needs its own Postgres + PostGIS: see docs/deploy.md.
FROM python:3.13-slim

# rasterio (WorldPop's grid) needs libexpat; the slim image leaves it out.
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.10.12 /uv /usr/local/bin/uv

WORKDIR /srv/microplanner
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PYTHONUNBUFFERED=1 \
    PATH="/srv/microplanner/.venv/bin:$PATH"

# The dependencies first: they change less often than the code.
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app
# The invented district of the tests, for a first deployment without HCM (deploy/api.env.example).
COPY tests/fixtures/boundaries.json tests/fixtures/worldpop.* ./demo/
COPY scripts/invented_points.py ./scripts/
RUN python scripts/invented_points.py demo

# Only the storage folder may be written to.
RUN useradd --system --no-create-home app && install -d -o app var
USER app

EXPOSE 8080
# Migrations run first: with a schema that doesn't fit, the API refuses to start.
CMD ["sh", "-c", "python -m app.adapters.db.migrate && exec uvicorn app.api.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
