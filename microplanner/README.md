# Microplanner (team Niramaya)

Turns messy microplanning spreadsheets into a clean, explained, reviewable microplan for eGov DIGIT HCM.

**Start here → [ARCHITECTURE.md](ARCHITECTURE.md)**: architecture, decisions, standards and ownership.

## Quickstart

```bash
cd microplanner
uv sync
cp .env.example .env

# PowerShell: $env:MP_ENV="test"; uv run pytest -q
MP_ENV=test uv run pytest -q

uv run microplanner run tests/fixtures/messy_microplan.csv \
    --boundaries tests/fixtures/boundaries.json --scope TST_DIST --out var/package.json

uv run uvicorn microplanner.api.main:app --reload   # http://localhost:8000/docs
```

## Before every push

```bash
uv run ruff format . && uv run ruff check . && uv run mypy src && MP_ENV=test uv run pytest -q
```
