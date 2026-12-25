# The team's Superset plus the one library its Keycloak sign-in needs. About 1 MB on top of an image already on this machine.
FROM hack-superset:6.1.0
USER root
RUN uv pip install --python /app/.venv/bin/python --no-cache "Authlib==1.6.12"
USER superset
