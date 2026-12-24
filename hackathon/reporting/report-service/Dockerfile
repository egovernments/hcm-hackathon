# Empty here. CI passes its Maven cache in its place: --build-context m2=<folder>.
FROM scratch AS m2

FROM maven:3.9-eclipse-temurin-25 AS build
WORKDIR /w
COPY openapi/report-service.yaml openapi/
COPY report-service/pom.xml report-service/
COPY report-service/.mvn report-service/.mvn
COPY report-service/src report-service/src
WORKDIR /w/report-service
RUN --mount=type=cache,target=/root/.m2/repository,from=m2 mvn -B -q package -DskipTests

FROM eclipse-temurin:25-jre-alpine
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
WORKDIR /app
COPY --from=build /w/report-service/target/report-service-*.jar app.jar
USER 10001
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
