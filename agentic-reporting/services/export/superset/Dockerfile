# Superset with the DuckDB driver, for proving that exported bundles import. Not for production.
FROM apache/superset:6.1.0
USER root
RUN uv pip install --python /app/.venv/bin/python --no-cache duckdb-engine duckdb
USER superset
COPY superset_config.py /app/pythonpath/superset_config.py
COPY start.sh /start.sh
CMD ["bash", "/start.sh"]
