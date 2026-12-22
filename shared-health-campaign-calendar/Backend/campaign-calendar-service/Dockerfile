FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml .
RUN mvn -B -q dependency:go-offline
COPY src ./src
RUN mvn -B -q -DskipTests package

FROM eclipse-temurin:17-jre
WORKDIR /app
RUN useradd --system --uid 1001 calendar
COPY --from=build /build/target/campaign-calendar-service-*.jar /app/app.jar
USER calendar
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
