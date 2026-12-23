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
import java.util.ArrayList;
import org.egov.fieldwatch.TestSettings;
import org.springframework.util.unit.DataSize;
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
    private String answer = "{\"rules\":[],\"later\":1}";
    private final List<AgentCalls.Call> recorded = new ArrayList<>();
    static final String TOKEN = "made-up-token-of-at-least-32-characters";

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/fieldwatch-agent/rule/v1/_suggest", exchange -> {
            calls++;
            token = exchange.getRequestHeaders().getFirst("Authorization");
            exchange.getRequestBody().readAllBytes();
            byte[] body = answer.getBytes(StandardCharsets.UTF_8);
            if (retryAfter != null) exchange.getResponseHeaders().add("Retry-After", retryAfter);
            exchange.getResponseHeaders().add("X-Agent-Model", "made-up-model");
            exchange.getResponseHeaders().add("X-Agent-Input-Tokens", "12");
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
        return client(url, TOKEN);
    }

    private AgentClient client(String url, String token) {
        return new AgentClient(new AgentProperties(url, token, Duration.ofSeconds(5), List.of(SHORT, SHORT, SHORT), SHORT, true, LocalTime.of(6, 0), 9,
                DataSize.ofKilobytes(1), Duration.ofDays(90)), new ObjectMapper(), recorded::add);
    }

    private LearningModel.Picks ask() {
        return client("http://localhost:" + server.getAddress().getPort() + "/").ask("/fieldwatch-agent/rule/v1/_suggest", "{}", LearningModel.Picks.class);
    }

    @Test
    void aFailedCallIsTriedAgainThreeTimes() {
        statuses.addAll(List.of(503, 502, 429));
        assertThat(ask().rules()).isEmpty();
        assertThat(calls).isEqualTo(4);
        assertThat(token).isEqualTo("Bearer " + TOKEN);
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

    /** Somebody who asked a question does not wait for a second try, and nothing but the question and the rule names is sent. */
    @Test
    void aQuestionIsAskedOnce() {
        List<String> bodies = new ArrayList<>();
        server.createContext("/fieldwatch-agent/question/v1/_interpret", exchange -> {
            bodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] body = "{\"show\":\"WORKERS\",\"rules\":[],\"state\":\"OPEN\",\"severity\":\"HIGH\",\"escalated\":true,\"days\":2,\"limit\":5,\"same\":false}"
                    .getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(statuses.isEmpty() ? 200 : statuses.poll(), body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        AgentClient client = client("http://localhost:" + server.getAddress().getPort());
        AgentQuestionModel model = new AgentQuestionModel(client, new AskProperties(true, Duration.ofSeconds(5), 9), new ObjectMapper());
        List<QuestionModel.RuleName> rules = List.of(new QuestionModel.RuleName("R-X-01", "A title"));
        List<QuestionModel.FigureName> figures = List.of(new QuestionModel.FigureName("refused", "Visits refused"));
        assertThat(model.choose("who?", List.of("before"), rules, figures)).isEqualTo(new QuestionModel.Choice(QuestionModel.Show.WORKERS, List.of(), QuestionModel.State.OPEN,
                QuestionModel.Severity.HIGH, true, false, 2, 0, 5, null, false, false)); // an agent from before, without the newer fields, still works
        assertThat(bodies).containsExactly("{\"question\":\"who?\",\"earlier\":[\"before\"],\"rules\":[{\"rule\":\"R-X-01\",\"title\":\"A title\"}],"
                + "\"figures\":[{\"code\":\"refused\",\"title\":\"Visits refused\"}]}");
        statuses.add(503);
        assertThatThrownBy(() -> model.choose("who?", List.of(), rules, figures)).isInstanceOf(InsightModel.Unavailable.class).hasMessageContaining("tried 1 time)");
        assertThat(bodies).hasSize(2);
        assertThat(recorded).hasSize(2);
        assertThat(recorded.toString()).doesNotContain("who?");
        assertThat(model.isOn()).isTrue();
        assertThat(new AgentQuestionModel(client, new AskProperties(false, Duration.ofSeconds(5), 9), new ObjectMapper()).isOn()).isFalse();
        assertThat(new AgentQuestionModel(client(""), new AskProperties(true, Duration.ofSeconds(5), 9), new ObjectMapper()).isOn()).isFalse();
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

    @Test
    void aShortTokenStopsTheStart() {
        assertThatThrownBy(() -> client("http://localhost:1", "short")).isInstanceOf(IllegalStateException.class).hasMessageContaining("32");
        assertThatThrownBy(() -> client("http://localhost:1", null)).isInstanceOf(IllegalStateException.class);
    }

    /** A huge answer is not read into memory or used. */
    @Test
    void aTooLargeAnswerIsNotUsed() {
        answer = "{\"rules\":[],\"x\":\"" + "y".repeat(2000) + "\"}";
        assertThatThrownBy(this::ask).isInstanceOf(InsightModel.Unavailable.class).hasMessageContaining("larger than");
    }

    /** Every call is recorded, with the model and its size, never with what was sent or answered. */
    @Test
    void everyCallIsRecordedWithoutItsData() {
        ask();
        statuses.add(422);
        answer = "{\"ResponseInfo\":{\"status\":\"failed\"},\"Errors\":[{\"code\":\"SENSITIVE_DATA\",\"message\":\"Field rules[0].title looks like personal data\"}]}";
        assertThatThrownBy(this::ask).hasMessageContaining("SENSITIVE_DATA");
        assertThat(recorded).hasSize(2);
        assertThat(recorded.get(0)).satisfies(c -> {
            assertThat(c.outcome()).isEqualTo("OK");
            assertThat(c.model()).isEqualTo("made-up-model");
            assertThat(c.inputTokens()).isEqualTo(12);
            assertThat(c.requestBytes()).isEqualTo(2);
        });
        assertThat(recorded.get(1).outcome()).isEqualTo("SENSITIVE_DATA");
        assertThat(recorded.get(1).toString()).doesNotContain("rules[0]", "personal");
    }
}
