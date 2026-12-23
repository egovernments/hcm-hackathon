package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Scanner;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** Over a real connection, as a browser does it. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class LiveUpdatesTest {
    private static final Instant NOW = Instant.parse("2026-01-15T06:00:00Z");
    private static final String END = "the connection was closed";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", TestUsers::all);
        registry.add("fieldwatch.live.check-seconds", () -> "1");
    }

    /** One open dashboard. Its messages arrive in a queue. */
    private static final class Dashboard implements AutoCloseable {
        private final InputStream body;
        private final BlockingQueue<String> messages = new LinkedBlockingQueue<>();

        Dashboard(InputStream body) {
            this.body = body;
            Thread reader = new Thread(() -> {
                try (Scanner lines = new Scanner(body, StandardCharsets.UTF_8)) {
                    while (lines.hasNextLine()) {
                        String line = lines.nextLine();
                        if (line.startsWith("data:")) messages.add(line.substring(5));
                    }
                }
                messages.add(END);
            });
            reader.setDaemon(true);
            reader.start();
        }

        String next() throws InterruptedException {
            return messages.poll(10, TimeUnit.SECONDS);
        }

        @Override
        public void close() throws IOException {
            body.close();
        }
    }

    @LocalServerPort int port;
    @Autowired FindingStore findings;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    private final HttpClient http = HttpClient.newHttpClient();
    private final List<Dashboard> dashboards = new ArrayList<>();

    @BeforeEach
    void threeSupervisors() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment").update();
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/a1/',1,'s1@example.org'), ('s10','d1/b1/a10/',1,'s10@example.org'), ('d','d1/',2,'d@example.org')").update();
    }

    /** The engine notices a closed connection when it writes to it, which is every second here. */
    @AfterEach
    void closeAll() throws Exception {
        for (Dashboard dashboard : dashboards) dashboard.close();
        Thread.sleep(2500);
    }

    private HttpResponse<InputStream> call(String token, String method, String path, String json) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .header("Content-Type", "application/json").header("Accept", path.endsWith("/stream") ? "text/event-stream" : "application/json")
                .method(method, HttpRequest.BodyPublishers.ofString(json));
        if (token != null) request.header("Authorization", "Bearer " + token);
        return http.send(request.build(), HttpResponse.BodyHandlers.ofInputStream());
    }

    private static String text(HttpResponse<InputStream> response) throws IOException {
        return new String(response.body().readAllBytes(), StandardCharsets.UTF_8);
    }

    private String signIn(String user) throws Exception {
        return JsonPath.read(text(call(null, "POST", "/api/login", TestUsers.body(user, TestUsers.PASSWORD))), "$.token");
    }

    private Dashboard open(String token) throws Exception {
        HttpResponse<InputStream> response = call(token, "GET", "/api/stream", "");
        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.headers().firstValue("Content-Type").orElseThrow()).startsWith("text/event-stream");
        Dashboard dashboard = new Dashboard(response.body());
        dashboards.add(dashboard);
        return dashboard;
    }

    private long raise(String worker, String area) {
        Rule rate = rules.rules().stream().filter(r -> r.id().equals("R-RATE-01")).findFirst().orElseThrow();
        assertThat(findings.save(new Finding(rate, "c1", worker, area, LocalDate.of(2026, 1, 15), BigDecimal.TEN,
                BigDecimal.ONE, NOW, Map.of()), NOW)).isTrue();
        return db.sql("SELECT max(id) FROM flag").query(Long.class).single();
    }

    private static String message(long id, String change, String status, int version) {
        return "{\"id\":%d,\"change\":\"%s\",\"status\":\"%s\",\"row_version\":%d}".formatted(id, change, status, version);
    }

    @Test
    void everyoneHearsAboutTheirOwnAreasOnly() throws Exception {
        String token = signIn("s1");
        Dashboard field = open(token), other = open(signIn("s10")), district = open(signIn("d")), none = open(signIn("nobody"));

        long id = raise("W-1", "d1/b1/a1/");
        assertThat(field.next()).isEqualTo(message(id, "created", "NEW", 1));
        assertThat(district.next()).isEqualTo(message(id, "created", "NEW", 1));

        call(token, "POST", "/api/flags/" + id + "/transition", "{\"action\":\"START_REVIEW\",\"row_version\":1}").body().close();
        assertThat(field.next()).isEqualTo(message(id, "updated", "IN_REVIEW", 2));
        assertThat(district.next()).isEqualTo(message(id, "updated", "IN_REVIEW", 2));

        long far = raise("W-2", "d1/b1/a10/");
        assertThat(district.next()).isEqualTo(message(far, "created", "NEW", 1));
        assertThat(other.next()).isEqualTo(message(far, "created", "NEW", 1));
        assertThat(field.messages).isEmpty();
        assertThat(none.messages).isEmpty();
    }

    @Test
    void aLateFlagIsReportedAsEscalated() throws Exception {
        long id = raise("W-1", "d1/b1/a1/");
        Thread.sleep(1500); // changes are read once a second, this one is old now
        Dashboard district = open(signIn("d"));
        assertThat(findings.escalate(NOW.plusSeconds(31 * 60))).isEqualTo(1);
        assertThat(district.next()).isEqualTo(message(id, "escalated", "NEW", 1));
    }

    @Test
    void anotherAreaAppliesWithoutReconnecting() throws Exception {
        Dashboard field = open(signIn("s1"));
        db.sql("UPDATE assignment SET area_path = 'd1/b1/a2/' WHERE user_id = 's1'").update();
        Thread.sleep(2500); // the areas are read again every second here
        raise("W-1", "d1/b1/a1/");
        long id = raise("W-2", "d1/b1/a2/");
        assertThat(field.next()).isEqualTo(message(id, "created", "NEW", 1));
    }

    @Test
    void endsWhenTheUserSignsOut() throws Exception {
        String token = signIn("s1");
        Dashboard field = open(token);
        call(token, "POST", "/api/logout", "").body().close();
        assertThat(field.next()).isEqualTo(END);
        assertThat(call(token, "GET", "/api/stream", "").statusCode()).isEqualTo(401);
    }

    @Test
    void oneUserCannotTakeAllConnections() throws Exception {
        String token = signIn("s1");
        for (int i = 0; i < 20; i++) open(token);
        HttpResponse<InputStream> refused = call(token, "GET", "/api/stream", "");
        assertThat(refused.statusCode()).isEqualTo(503);
        assertThat(text(refused)).contains("TOO_MANY_OPEN");
        open(signIn("d"));

        dashboards.get(0).close(); // a closed browser makes room again
        int status = 503;
        for (int i = 0; i < 50 && status == 503; i++) {
            Thread.sleep(200);
            HttpResponse<InputStream> again = call(token, "GET", "/api/stream", "");
            status = again.statusCode();
            again.body().close();
        }
        assertThat(status).isEqualTo(200);
    }

    /** The dashboard still calls without /fieldwatch, so both addresses must reach the same call and the same sign-in check. */
    @Test
    void theOldAddressesStillAnswer() throws Exception {
        String token = signIn("s1");
        for (String start : List.of("", "/fieldwatch")) {
            assertThat(text(call(null, "GET", start + "/health", ""))).contains("\"UP\"");
            assertThat(call(null, "GET", start + "/docs", "").headers().firstValue("Location").orElseThrow()).contains("/fieldwatch/swagger-ui/");
            assertThat(call(token, "GET", start + "/api/flags?limit=1", "").statusCode()).isEqualTo(200);
            assertThat(call(token, "GET", start + "/api/flags?limit=0", "").statusCode()).isEqualTo(422);
            for (String path : List.of("/api/flags", "/%61pi/flags", "/api;x=1/flags", "/api/login/../flags", "//api/flags")) {
                assertThat(call(null, "GET", start + path, "").statusCode()).as(start + path).isEqualTo(401);
            }
        }
        assertThat(call(null, "POST", "/fieldwatch/flag/v1/_search?tenantId=aa", "{}").statusCode()).isEqualTo(401);
        assertThat(call(null, "POST", "/flag/v1/_search?tenantId=aa", "{}").statusCode()).isEqualTo(404);
    }
}
