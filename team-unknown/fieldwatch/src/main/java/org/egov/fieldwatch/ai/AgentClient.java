package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Iterator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * The engine's only way to the AI agent. A call that fails for a passing reason is tried again after a while. This is the only place
 * that tries again, so one failure never turns into many calls to the model. Call it from a background thread: it can take minutes.
 */
@Component
class AgentClient {
    private static final Logger log = LoggerFactory.getLogger(AgentClient.class);
    /** An agent that asks for a longer wait than this is asked again at the next round instead. */
    private static final Duration LONGEST_WAIT = Duration.ofMinutes(1);

    /** asked: the wait that the agent asked for, or null. */
    private record Passing(String problem, Duration asked) {}

    private final AgentProperties properties;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    AgentClient(AgentProperties properties, ObjectMapper json) {
        this.properties = properties;
        this.json = json;
        if (isOn() && (!properties.url().matches("https?://.+") || properties.token().isBlank())) {
            throw new IllegalStateException("FIELDWATCH_AGENT_URL needs http:// or https://, and FIELDWATCH_AGENT_TOKEN");
        }
    }

    boolean isOn() {
        return !properties.url().isBlank();
    }

    /**
     * @param body masked data only, as JSON
     * @throws InsightModel.Unavailable when there is still no answer after the last try
     */
    <T> T ask(String path, String body, Class<T> format) {
        URI address = URI.create(properties.url().replaceAll("/+$", "") + path);
        requireOurNetwork(address.getHost());
        HttpRequest request = HttpRequest.newBuilder(address).timeout(properties.timeout()).header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + properties.token()).POST(HttpRequest.BodyPublishers.ofString(body)).build();
        Iterator<Duration> waits = properties.retries().iterator();
        for (int tries = 1; ; tries++) {
            Passing failure;
            try {
                HttpResponse<String> answer = http.send(request, HttpResponse.BodyHandlers.ofString());
                int status = answer.statusCode();
                if (status == 200) {
                    T value = json.readValue(answer.body(), format);
                    if (value == null) throw new InsightModel.Unavailable("The AI agent's answer was empty", null);
                    return value;
                }
                String problem = "The AI agent answered with error " + status;
                if (status != 408 && status != 429 && status < 500) throw new InsightModel.Unavailable(problem, null); // the same again would fail again
                failure = new Passing(problem, answer.headers().firstValue("Retry-After").filter(s -> s.matches("\\d{1,6}"))
                        .map(s -> Duration.ofSeconds(Long.parseLong(s))).orElse(null));
            } catch (JsonProcessingException e) {
                throw new InsightModel.Unavailable("The AI agent's answer could not be read", null); // its text would hold the answer
            } catch (IOException e) {
                failure = new Passing("The AI agent could not be reached", null);
            } catch (InterruptedException e) {
                throw interrupted(e);
            }
            boolean tooLong = failure.asked() != null && failure.asked().compareTo(LONGEST_WAIT) > 0;
            if (!waits.hasNext() || tooLong) throw new InsightModel.Unavailable(failure.problem() + " (tried " + tries + (tries == 1 ? " time)" : " times)"), null);
            Duration wait = waits.next();
            if (failure.asked() != null && failure.asked().compareTo(wait) > 0) wait = failure.asked();
            log.info("{}. Trying again in {} s", failure.problem(), wait.toSeconds());
            pause(wait);
        }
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
