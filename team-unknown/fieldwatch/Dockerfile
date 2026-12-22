FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src src
RUN mvn -q -B package -DskipTests

FROM eclipse-temurin:17-jre
WORKDIR /app
RUN useradd --system app
COPY --from=build /src/target/fieldwatch-engine.jar app.jar
# hack-deploy cannot pass our settings as environment variables, so the sandbox copy of
# this folder holds them in secrets/engine.env (git ignores it). On a laptop, use .env as before.
COPY --chown=app secrets/ /app/secrets/
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod 555 /app/docker-entrypoint.sh && chmod -R go-rwx /app/secrets
USER app
EXPOSE 8080
ENTRYPOINT ["/app/docker-entrypoint.sh"]
