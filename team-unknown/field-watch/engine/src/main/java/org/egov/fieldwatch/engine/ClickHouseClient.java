package org.egov.fieldwatch.engine;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.stereotype.Component;

/** Runs read-only ClickHouse queries. A check that needs its own data uses this, so checks never share a query. */
@Component
public class ClickHouseClient {
    /** Put this in the WHERE clause of every query. */
    public static final String THIS_CAMPAIGN = "tenant_id = {tenant:String} AND campaign_number = {campaign:String}";

    private static final Set<String> LEVELS =
            Set.of("one", "two", "three", "four", "five", "six", "seven", "eight", "nine");
    private final FieldWatchProperties properties;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    ClickHouseClient(FieldWatchProperties properties) {
        this.properties = properties;
    }

    /** SQL that hashes an id column inside ClickHouse. Never select a real id. */
    public String hashed(String column, String prefix) {
        return "concat('" + prefix + "-', substring(hex(SHA256(concat(" + column + ", {salt:String}))), 1, 10))";
    }

    /** SQL for the area path, in the same form as Delivery.areaPath. */
    public String areaPath() {
        if (!LEVELS.containsAll(properties.areaLevels())) throw new IllegalStateException("Unknown name in area-levels");
        return properties.areaLevels().stream().map(l -> "replaceAll(level_" + l + "_code, '/', '-'), '/'")
                .collect(Collectors.joining(", ", "concat(", ")"));
    }

    /** Binds tenant, campaign, day and salt. The query must end with FORMAT TSV; each row arrives as its columns. */
    public <T> List<T> query(String sql, Function<String[], T> row) throws IOException, InterruptedException {
        if (properties.salt().length() < 16) throw new IllegalStateException("Set FIELDWATCH_SALT to 16 characters or more");
        String params = Map.of("param_salt", properties.salt(), "param_tenant", properties.tenant(),
                        "param_campaign", properties.campaign(), "param_day", properties.day().toString())
                .entrySet().stream().map(e -> e.getKey() + "=" + URLEncoder.encode(e.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&"));
        var login = properties.clickhouse();
        String basic = Base64.getEncoder().encodeToString((login.user() + ":" + login.password()).getBytes(StandardCharsets.UTF_8));
        HttpRequest request = HttpRequest.newBuilder(URI.create(login.url().replaceAll("/+$", "") + "/?" + params))
                .header("Authorization", "Basic " + basic).timeout(Duration.ofMinutes(2))
                .POST(HttpRequest.BodyPublishers.ofString(sql)).build();
        HttpResponse<Stream<String>> response = http.send(request, HttpResponse.BodyHandlers.ofLines());
        try (Stream<String> lines = response.body()) {
            if (response.statusCode() != 200) {
                throw new IOException("ClickHouse answered " + response.statusCode() + ": " + lines.findFirst().orElse(""));
            }
            return lines.map(line -> row.apply(line.split("\t", -1))).toList();
        }
    }
}
