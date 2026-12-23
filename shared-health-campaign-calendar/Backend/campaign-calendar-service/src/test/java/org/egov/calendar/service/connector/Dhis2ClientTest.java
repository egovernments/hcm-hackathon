package org.egov.calendar.service.connector;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The DHIS2 client against a small fake DHIS2 on this machine. */
class Dhis2ClientTest {

    private HttpServer server;
    private URI base;
    private final Map<String, Object[]> answers = new ConcurrentHashMap<>(); // path -> {status, body}
    private final List<String> calls = new CopyOnWriteArrayList<>();
    private final List<String> auths = new CopyOnWriteArrayList<>();
    private Dhis2Client client;
    private final String auth = Dhis2Client.authorization("admin", "district", null);

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            String path = ex.getRequestURI().getPath();
            calls.add(ex.getRequestURI().toString());
            auths.add(ex.getRequestHeaders().getFirst("Authorization"));
            Object[] a = answers.getOrDefault(path, new Object[]{404, "{}"});
            if ((int) a[0] == 302) {
                ex.getResponseHeaders().add("Location", "https://elsewhere.example.org/");
            }
            byte[] body = ((String) a[1]).getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders((int) a[0], body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
        server.start();
        base = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/dev");
        CalendarProperties p = new CalendarProperties();
        p.getConnectors().setTimeoutSeconds(5);
        p.getConnectors().setMaxResponseMb(1);
        client = new Dhis2Client(p, new ObjectMapper());
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void signsInWithBasicAuthAndReadsTheServer() {
        answers.put("/dev/api/me", new Object[]{200, "{\"id\":\"u1\"}"});
        answers.put("/dev/api/system/info", new Object[]{200, "{\"version\":\"2.41.1\",\"systemName\":\"Demo\"}"});

        Dhis2Client.Server s = client.signIn(base, auth);

        assertThat(s.name()).isEqualTo("Demo");
        assertThat(s.version()).isEqualTo("2.41.1");
        assertThat(auths.get(0)).isEqualTo("Basic YWRtaW46ZGlzdHJpY3Q="); // admin:district
        assertThat(Dhis2Client.authorization(null, null, " d2pat_x ")).isEqualTo("ApiToken d2pat_x");
    }

    @Test
    void aWrongSignInIsSaidPlainly() {
        answers.put("/dev/api/me", new Object[]{401, "{}"});
        assertThatThrownBy(() -> client.signIn(base, auth)).isInstanceOfSatisfying(CustomException.class,
                e -> assertThat(e.getErrors()).containsKey(ErrorCodes.CONNECTOR_SIGN_IN_FAILED));
    }

    @Test
    void noDhis2AtTheAddressARedirectOrNotJsonIsUnreachable() {
        unreachable("There is no DHIS2"); // /api/me not found
        answers.put("/dev/api/me", new Object[]{302, ""});
        unreachable("another address");
        answers.put("/dev/api/me", new Object[]{200, "<html>login</html>"});
        unreachable("is not DHIS2's");
        answers.put("/dev/api/me", new Object[]{500, "{}"});
        unreachable("HTTP 500");
    }

    @Test
    void aTooLargeAnswerIsRefused() {
        answers.put("/dev/api/me", new Object[]{200, "{\"x\":\"" + "a".repeat(1024 * 1024 + 10) + "\"}"});
        unreachable("larger than 1 MB");
    }

    @Test
    void readsProgramsWithTheirPlacesAndOnlyThoseAsked() {
        answers.put("/dev/api/programs", new Object[]{200, """
                {"programs":[{"id":"P1","displayName":"SMC round 1","programType":"WITHOUT_REGISTRATION",
                  "organisationUnits":[{"id":"F1","path":"/SL/BO/CH1/F1","level":4}]}]}"""});

        List<Dhis2Client.Program> programs = client.programs(base, auth, List.of("P1", "P2"));

        assertThat(programs).hasSize(1);
        assertThat(programs.get(0).name()).isEqualTo("SMC round 1");
        assertThat(programs.get(0).orgUnits().get(0).path()).isEqualTo("/SL/BO/CH1/F1");
        assertThat(calls.get(0)).contains("filter=id%3Ain%3A%5BP1%2CP2%5D").contains("paging=false");
    }

    @Test
    void eventDaysFromTheTrackerApiWithTheWindow() {
        answers.put("/dev/api/tracker/events", new Object[]{200, "{\"events\":[{\"occurredAt\":\"2025-03-04T10:00:00.000\"}]}"});

        var days = client.eventDays(base, auth, "P1", LocalDate.of(2025, 1, 1), LocalDate.of(2025, 12, 31));

        assertThat(days).isPresent();
        assertThat(days.get().first()).isEqualTo(LocalDate.of(2025, 3, 4));
        assertThat(calls.get(0)).contains("occurredAfter=2025-01-01").contains("occurredBefore=2025-12-31")
                .contains("order=occurredAt%3Aasc");
        assertThat(calls.get(1)).contains("order=occurredAt%3Adesc");
    }

    @Test
    void anOlderDhis2UsesTheEventsApiAndNoEventsIsEmpty() {
        answers.put("/dev/api/events", new Object[]{200, "{\"events\":[{\"eventDate\":\"2019-05-01T00:00:00.000\"}]}"});
        var days = client.eventDays(base, auth, "P1", null, null);
        assertThat(days).isPresent();
        assertThat(days.get().last()).isEqualTo(LocalDate.of(2019, 5, 1));

        answers.put("/dev/api/tracker/events", new Object[]{200, "{\"events\":[]}"});
        assertThat(client.eventDays(base, auth, "P1", null, null)).isEmpty();
    }

    @Test
    void aSignedInUserWithoutAccessToOneProgramIsNoAccessNotUnreachable() {
        answers.put("/dev/api/tracker/events", new Object[]{403, "{\"message\":\"User has no access to program\"}"});
        assertThatThrownBy(() -> client.eventDays(base, auth, "P1", null, null)).isInstanceOfSatisfying(CustomException.class,
                e -> assertThat(e.getErrors()).containsKey(ErrorCodes.CONNECTOR_NO_ACCESS));
    }

    private void unreachable(String messagePart) {
        assertThatThrownBy(() -> client.signIn(base, auth)).isInstanceOfSatisfying(CustomException.class, e -> {
            assertThat(e.getErrors()).containsKey(ErrorCodes.CONNECTOR_UNREACHABLE);
            assertThat(e.getErrors().get(ErrorCodes.CONNECTOR_UNREACHABLE)).contains(messagePart);
        });
    }
}
