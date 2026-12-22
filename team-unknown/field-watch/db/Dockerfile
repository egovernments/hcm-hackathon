# FieldWatch's own Postgres, for the hackathon sandbox.
# hack-deploy cannot pass environment variables, so the password comes from a file
# that exists only in the sandbox copy of this folder: secrets/db_password (git ignores it).
# Deploy:  cd team-unknown/field-watch/db && hack-deploy db --port 5432 --mem 1Gi
# The sandbox gives containers no volume: data is lost if this service restarts or is redeployed.
FROM postgres:16-alpine
ENV POSTGRES_DB=fieldwatch \
    POSTGRES_USER=fieldwatch \
    POSTGRES_PASSWORD_FILE=/run/fieldwatch/db_password \
    PGDATA=/var/lib/postgresql/data/pgdata
COPY --chown=postgres:postgres secrets/ /run/fieldwatch/
RUN chmod -R go-rwx /run/fieldwatch
EXPOSE 5432
