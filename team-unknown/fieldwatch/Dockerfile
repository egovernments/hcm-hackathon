FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src src
RUN mvn -q -B package -DskipTests

FROM eclipse-temurin:17-jre
WORKDIR /app
RUN useradd --system app
COPY --from=build /src/target/fieldwatch.jar app.jar
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod 555 /app/docker-entrypoint.sh
USER app
EXPOSE 8080
# No settings in the image, like the HCM services: application.yml holds the defaults, and the deployment sets
# environment variables that override them (hack-deploy --env-file on the sandbox, Helm env elsewhere).
# JAVA_OPTS and JAVA_ARGS work as in the HCM services' charts.
ENV JAVA_OPTS="-XX:MaxRAMPercentage=70" \
    JAVA_ARGS=""
ENTRYPOINT ["/app/docker-entrypoint.sh"]
