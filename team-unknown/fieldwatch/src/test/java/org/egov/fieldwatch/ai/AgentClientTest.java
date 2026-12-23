package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalTime;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Deque;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class AgentClientTest {
    private static final Duration SHORT = Duration.ofMillis(1);
    private final Deque<Integer> statuses = new ArrayDeque<>();
    private HttpServer server;
    private int calls;
    private String token;
    private String retryAfter;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/fieldwatch-agent/rule/v1/_suggest", exchange -> {
            calls++;
            token = exchange.getRequestHeaders().getFirst("Authorization");
            exchange.getRequestBody().readAllBytes();
            byte[] body = "{\"rules\":[],\"later\":1}".getBytes(StandardCharsets.UTF_8);
            if (retryAfter != null) exchange.getResponseHeaders().add("Retry-After", retryAfter);
            exchange.sendResponseHeaders(statuses.isEmpty() ? 200 : statuses.poll(), body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private AgentClient client(String url) {
        return new AgentClient(new AgentProperties(url, "made-up", Duration.ofSeconds(5), List.of(SHORT, SHORT, SHORT), SHORT, true, LocalTime.of(6, 0), 9),
                new ObjectMapper());
    }

    private LearningModel.Picks ask() {
        return client("http://localhost:" + server.getAddress().getPort() + "/").ask("/fieldwatch-agent/rule/v1/_suggest", "{}", LearningModel.Picks.class);
    }

    @Test
    void aFailedCallIsTriedAgainThreeTimes() {
        statuses.addAll(List.of(503, 502, 429));
        assertThat(ask().rules()).isEmpty();
        assertThat(calls).isEqualTo(4);
        assertThat(token).isEqualTo("Bearer made-up");
        assertThat(TestSettings.get("fieldwatch.agent.retries", String[].class)).as("the real setting").hasSize(3);
    }

    @Test
    void afterTheThirdRetryItGivesUp() {
        statuses.addAll(Collections.nCopies(9, 503));
        assertThatThrownBy(this::ask).isInstanceOf(InsightModel.Unavailable.class).hasMessageContaining("tried 4 times");
        assertThat(calls).isEqualTo(4);
        server.stop(0);
        assertThatThrownBy(this::ask).hasMessageContaining("could not be reached (tried 4 times)");
    }

    @Test
    void whatWouldFailAgainIsNotRepeated() {
        for (int status : new int[] {400, 401, 413, 422}) {
            calls = 0;
            statuses.add(status);
            assertThatThrownBy(this::ask).isInstanceOf(InsightModel.Unavailable.class).hasMessageContaining(String.valueOf(status));
            assertThat(calls).as("status " + status).isEqualTo(1);
        }
    }

    @Test
    void aLongWaitIsLeftForTheNextRound() {
        statuses.addAll(List.of(429, 429));
        retryAfter = "3600";
        assertThatThrownBy(this::ask).hasMessageContaining("tried 1 time)");
        assertThat(calls).isEqualTo(1);
    }

    @Test
    void anAddressOutsideOurNetworkGetsNothing() {
        assertThatThrownBy(() -> client("https://8.8.8.8").ask("/", "{}", String.class)).hasMessageContaining("outside our network");
        for (String ours : new String[] {"127.0.0.1", "10.1.2.3", "192.168.1.5", "172.20.0.7"}) {
            assertThatCode(() -> AgentClient.requireOurNetwork(ours)).as(ours).doesNotThrowAnyException();
        }
        assertThatThrownBy(() -> client("agent:8080")).isInstanceOf(IllegalStateException.class);
        assertThat(client("").isOn()).isFalse();
    }
}
