package org.egov.fieldwatch.engine;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.stereotype.Component;

/** Reads one campaign day over ClickHouse's HTTP interface. Worker ids are hashed there, so real ids never leave it. */
@Component
public class ClickHouseSource {
    private static final Set<String> LEVELS =
            Set.of("one", "two", "three", "four", "five", "six", "seven", "eight", "nine");
    // Several rows exist per dose, so keep successful ones and count each beneficiary once per worker.
    private static final String SQL = """
            SELECT concat('W-', substring(hex(SHA256(concat(created_by, {salt:String}))), 1, 10)) AS worker,
                   concat(%s) AS area, created_time, synced_time
            FROM analytics.project_task_entity FINAL
            WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String} AND task_dates = {day:Date}
              AND administration_status = 'ADMINISTRATION_SUCCESS' AND created_by != ''
              AND created_time > 0 AND synced_time >= created_time
            ORDER BY created_time
            LIMIT 1 BY created_by, project_beneficiary_client_reference_id
            FORMAT TSV""";

    private final FieldWatchProperties properties;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    ClickHouseSource(FieldWatchProperties properties) {
        this.properties = properties;
    }

    public List<Delivery> loadDay() throws IOException, InterruptedException {
        if (properties.salt().length() < 16) throw new IllegalStateException("Set FIELDWATCH_SALT to 16 characters or more");
        if (!LEVELS.containsAll(properties.areaLevels())) throw new IllegalStateException("Unknown name in area-levels");
        String area = properties.areaLevels().stream()
                .map(l -> "replaceAll(level_" + l + "_code, '/', '-'), '/'").collect(Collectors.joining(", "));
        String query = Map.of("param_salt", properties.salt(), "param_tenant", properties.tenant(),
                        "param_campaign", properties.campaign(), "param_day", properties.day().toString())
                .entrySet().stream().map(e -> e.getKey() + "=" + URLEncoder.encode(e.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&"));
        var login = properties.clickhouse();
        String basic = Base64.getEncoder().encodeToString((login.user() + ":" + login.password()).getBytes(StandardCharsets.UTF_8));
        HttpRequest request = HttpRequest.newBuilder(URI.create(login.url().replaceAll("/+$", "") + "/?" + query))
                .header("Authorization", "Basic " + basic).timeout(Duration.ofMinutes(2))
                .POST(HttpRequest.BodyPublishers.ofString(SQL.formatted(area))).build();
        HttpResponse<Stream<String>> response = http.send(request, HttpResponse.BodyHandlers.ofLines());
        try (Stream<String> lines = response.body()) {
            if (response.statusCode() != 200) {
                throw new IOException("ClickHouse answered " + response.statusCode() + ": " + lines.findFirst().orElse(""));
            }
            return lines.map(ClickHouseSource::parse).toList();
        }
    }

    private static Delivery parse(String line) {
        String[] c = line.split("\t", -1);
        return new Delivery(c[0], c[1], Instant.ofEpochMilli(Long.parseLong(c[2])), Instant.ofEpochMilli(Long.parseLong(c[3])));
    }
}
