package org.egov.calendar.service.area;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The Overpass call against a fake server: a busy answer is asked again, then given up on. */
class OsmClientTest {

    private HttpServer server;
    private final AtomicInteger calls = new AtomicInteger();
    private volatile int busyFor;
    private OsmClient client;
    private static final String BODY = """
            {"elements":[{"type":"place","id":1,"tags":{"name":"Nigeria","name_en":"","parent":"","depth":"1"}},
             {"type":"place","id":2,"tags":{"name":"Kogi","name_en":"Kogi State","parent":"1","depth":"2"}}]}""";

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/interpreter", ex -> {
            int n = calls.incrementAndGet();
            byte[] body = (n <= busyFor ? "busy" : BODY).getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(n <= busyFor ? 502 : 200, body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
        server.start();
        CalendarProperties p = new CalendarProperties();
        p.getOsm().setOverpassUrl("http://127.0.0.1:" + server.getAddress().getPort() + "/api/interpreter");
        p.getOsm().setRetryWaitSeconds(0);
        client = new OsmClient(p, new ObjectMapper());
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void aBusyAnswerIsAskedAgain() {
        busyFor = 1;
        List<OsmClient.OsmPlace> places = client.fetch("NG", List.of(4));
        assertThat(calls.get()).isEqualTo(2);
        assertThat(places).extracting(OsmClient.OsmPlace::name).containsExactly("Nigeria", "Kogi");
        assertThat(places.get(1).parentId()).isEqualTo(1L);
    }

    @Test
    void afterThreeBusyAnswersItGivesUp() {
        busyFor = 10;
        assertThatThrownBy(() -> client.fetch("NG", List.of(4))).isInstanceOfSatisfying(CustomException.class, e -> {
            assertThat(e.getErrors()).containsKey(ErrorCodes.OSM_UNREACHABLE);
            assertThat(e.getErrors().get(ErrorCodes.OSM_UNREACHABLE)).contains("after 3 tries");
        });
        assertThat(calls.get()).isEqualTo(3);
    }
}
