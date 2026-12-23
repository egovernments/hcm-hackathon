package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Iterator;
import java.util.List;
import org.egov.fieldwatch.config.Limits;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * The engine's only way to the AI agent, and so the only way any data reaches an AI. A call that fails for a passing reason is tried again
 * after a while. This is the only place that tries again, so one failure never turns into many calls to the model. Call it from a
 * background thread: it can take minutes. Only {@link #once} is for somebody who is waiting. Every call is recorded in {@link AgentCalls}, without what was sent or answered.
 */
@Component
class AgentClient {
    private static final Logger log = LoggerFactory.getLogger(AgentClient.class);
    /** An agent that asks for a longer wait than this is asked again at the next round instead. */
    /** Headers of the agent's answer. They name the model and the size of the call, never data. */
    private static final String MODEL = "X-Agent-Model", INPUT_TOKENS = "X-Agent-Input-Tokens", OUTPUT_TOKENS = "X-Agent-Output-Tokens";

    /** An answer, with the model that gave it and how large the call was. */
    record Answer<T>(T value, String model, long inputTokens, long outputTokens) {}

    /** asked: the wait that the agent asked for, or null. */
    private record Passing(String problem, int status, Duration asked) {}

    private final AgentProperties properties;
    private final ObjectMapper json;
    private final AgentCalls calls;
    private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    @Autowired
    AgentClient(AgentProperties properties, ObjectMapper json, AgentCalls calls) {
        this.properties = properties;
        this.json = json;
        this.calls = calls;
        if (isOn() && (!properties.url().matches("https?://.+") || properties.token() == null || properties.token().strip().length() < Limits.current().ai().agentMinToken())) {
            throw new IllegalStateException("FIELDWATCH_AGENT_URL needs http:// or https://, and FIELDWATCH_AGENT_TOKEN at least "
                    + Limits.current().ai().agentMinToken() + " characters");
        }
    }

    AgentClient(AgentProperties properties, ObjectMapper json) {
        this(properties, json, AgentCalls.NONE);
    }

    boolean isOn() {
        return properties.url() != null && !properties.url().isBlank();
    }

    /**
     * @param body masked data only, as JSON
     * @throws InsightModel.Unavailable when there is still no answer after the last try
     */
    <T> T ask(String path, String body, Class<T> format) {
        return call(path, body, format).value();
    }

    /** For somebody who is waiting: a short wait, and no second try. */
    <T> T once(String path, String body, Class<T> format, Duration timeout) {
        return call(path, body, format, timeout, List.of()).value();
    }

    /** Like {@link #ask}, with the model that answered and the size of the call. */
    <T> Answer<T> call(String path, String body, Class<T> format) {
        return call(path, body, format, properties.timeout(), properties.retries());
    }

    private <T> Answer<T> call(String path, String body, Class<T> format, Duration timeout, List<Duration> retries) {
        URI address = URI.create(properties.url().replaceAll("/+$", "") + path);
        Instant started = Instant.now();
        long requestBytes = body.getBytes(StandardCharsets.UTF_8).length;
        int[] tries = {0};
        int[] status = {0};
        String[] code = {null};
        try {
            requireOurNetwork(address.getHost());
            HttpRequest request = HttpRequest.newBuilder(address).timeout(timeout).header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + properties.token().strip()).POST(HttpRequest.BodyPublishers.ofString(body)).build();
            Answer<T> answer = send(request, format, retries.iterator(), tries, status, code);
            calls.record(new AgentCalls.Call(path, "OK", status[0], tries[0], requestBytes, answerBytes(answer), answer.model(), answer.inputTokens(),
                    answer.outputTokens(), started, Duration.between(started, Instant.now()).toMillis()));
            return answer;
        } catch (InsightModel.Unavailable e) {
            calls.record(new AgentCalls.Call(path, code[0] != null ? code[0] : outcome(status[0]), status[0], tries[0], requestBytes, 0, null, 0, 0, started,
                    Duration.between(started, Instant.now()).toMillis()));
            throw e;
        }
    }

    private <T> Answer<T> send(HttpRequest request, Class<T> format, Iterator<Duration> waits, int[] tries, int[] status, String[] code) {
        while (true) {
            tries[0]++;
            Passing failure;
            try {
                HttpResponse<InputStream> answer = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
                status[0] = answer.statusCode();
                String text = read(answer.body());
                if (status[0] == 200) {
                    T value = json.readValue(text, format);
                    if (value == null) throw new InsightModel.Unavailable("The AI agent's answer was empty", null);
                    return new Answer<>(value, answer.headers().firstValue(MODEL).orElse(null), number(answer, INPUT_TOKENS), number(answer, OUTPUT_TOKENS));
                }
                code[0] = errorCode(text);
                String problem = "The AI agent answered with error " + status[0] + (code[0] == null ? "" : " " + code[0]);
                if (status[0] != 408 && status[0] != 429 && status[0] < 500) throw new InsightModel.Unavailable(problem, null); // the same again would fail again
                failure = new Passing(problem, status[0], answer.headers().firstValue("Retry-After").filter(s -> s.matches("\\d{1,6}"))
                        .map(s -> Duration.ofSeconds(Long.parseLong(s))).orElse(null));
            } catch (JsonProcessingException e) {
                throw new InsightModel.Unavailable("The AI agent's answer could not be read", null); // its text would hold the answer
            } catch (IOException e) {
                failure = new Passing("The AI agent could not be reached", 0, null);
            } catch (InterruptedException e) {
                throw interrupted(e);
            }
            boolean tooLong = failure.asked() != null && failure.asked().compareTo(Limits.current().ai().longestWait()) > 0;
            int done = tries[0];
            if (!waits.hasNext() || tooLong) throw new InsightModel.Unavailable(failure.problem() + " (tried " + done + (done == 1 ? " time)" : " times)"), null);
            Duration wait = waits.next();
            if (failure.asked() != null && failure.asked().compareTo(wait) > 0) wait = failure.asked();
            log.info("{}. Trying again in {} s", failure.problem(), wait.toSeconds());
            pause(wait);
        }
    }

    /** Reads at most FIELDWATCH_AGENT_MAX_ANSWER_SIZE. A larger answer is not used. */
    private String read(InputStream body) throws IOException {
        long most = properties.maxAnswerSize().toBytes();
        try (InputStream in = body) {
            byte[] bytes = in.readNBytes((int) Math.min(Integer.MAX_VALUE - 1L, most + 1));
            if (bytes.length > most) throw new InsightModel.Unavailable("The AI agent's answer was larger than " + properties.maxAnswerSize(), null);
            return new String(bytes, StandardCharsets.UTF_8);
        }
    }

    /** The code of the agent's error, such as SENSITIVE_DATA. Only a code: the message is not kept. */
    private String errorCode(String text) {
        try {
            String found = json.readTree(text).path("Errors").path(0).path("code").asText("");
            return found.matches("[A-Z_]{1,40}") ? found : null;
        } catch (JsonProcessingException e) {
            return null;
        }
    }

    private static long number(HttpResponse<?> answer, String header) {
        return answer.headers().firstValue(header).filter(s -> s.matches("\\d{1,12}")).map(Long::parseLong).orElse(0L);
    }

    private long answerBytes(Answer<?> answer) {
        try {
            return json.writeValueAsBytes(answer.value()).length;
        } catch (JsonProcessingException e) {
            return 0;
        }
    }

    private static String outcome(int status) {
        return switch (status) {
            case 0 -> "UNREACHABLE";
            case 200 -> "BAD_ANSWER";
            case 400 -> "BAD_REQUEST";
            case 401 -> "UNAUTHORIZED";
            case 413 -> "TOO_LARGE";
            case 422 -> "REFUSED";
            case 429 -> "BUSY";
            default -> status >= 500 ? "UNAVAILABLE" : "FAILED";
        };
    }

    private static void pause(Duration wait) {
        try {
            Thread.sleep(wait.toMillis());
        } catch (InterruptedException e) {
            throw interrupted(e);
        }
    }

    private static InsightModel.Unavailable interrupted(InterruptedException e) {
        Thread.currentThread().interrupt();
        return new InsightModel.Unavailable("The call to the AI agent was interrupted", e);
    }

    static void requireOurNetwork(String host) {
        try {
            for (InetAddress address : InetAddress.getAllByName(host)) {
                if (!address.isLoopbackAddress() && !address.isSiteLocalAddress()) {
                    throw new InsightModel.Unavailable("The AI agent's address is outside our network, so nothing was sent", null);
                }
            }
        } catch (IOException e) {
            throw new InsightModel.Unavailable("The AI agent's address is unknown", e);
        }
    }
}
