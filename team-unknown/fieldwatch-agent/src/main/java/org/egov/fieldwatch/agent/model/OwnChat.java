package org.egov.fieldwatch.agent.model;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.agent.config.AgentProperties;

/** A model on our own network, through the OpenAI chat format. An address outside our network is refused. */
public class OwnChat implements ChatModel {
    private final AgentProperties.Model settings;
    private final ObjectMapper json;
    /** Reads the names of {@link AnswerSchema}, which are those of the records and not of our API. */
    private final ObjectMapper answers;
    private final HttpClient http;

    public OwnChat(AgentProperties.Model settings, ObjectMapper json) {
        this.settings = settings;
        this.json = json;
        this.answers = json.copy().setPropertyNamingStrategy(PropertyNamingStrategies.LOWER_CAMEL_CASE);
        this.http = HttpClient.newBuilder().connectTimeout(settings.connectTimeout()).followRedirects(HttpClient.Redirect.NEVER).build();
        String url = settings.own().url();
        if (url == null || !url.matches("https?://.+")) throw new IllegalStateException("Set AGENT_MODEL_URL to our own model server");
    }

    @Override
    public boolean ready() {
        return true;
    }

    @Override
    public <T> Answer<T> ask(Class<T> format, String instructions, String data) {
        URI address = URI.create(settings.own().url().replaceAll("/+$", "") + "/v1/chat/completions");
        try {
            requireOurNetwork(address.getHost());
            Map<String, Object> body = Map.of("model", settings.chosen(), "temperature", 0, "max_tokens", settings.own().maxTokens(), "reasoning_effort", "none",
                    "messages", List.of(Map.of("role", "system", "content", instructions), Map.of("role", "user", "content", data)),
                    "response_format", Map.of("type", "json_schema", "json_schema", Map.of("name", "answer", "strict", true, "schema", AnswerSchema.of(format))));
            HttpRequest request = HttpRequest.newBuilder(address).timeout(settings.timeout()).header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
            HttpResponse<String> answer = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (answer.statusCode() != 200) throw AgentException.unavailable("Our model answered with error " + answer.statusCode(), null);
            JsonNode reply = json.readTree(answer.body());
            T value = answers.readValue(reply.path("choices").path(0).path("message").path("content").asText(), format);
            if (value == null) throw AgentException.badAnswer("Our model's answer was empty", null);
            JsonNode usage = reply.path("usage");
            return new Answer<>(value, settings.chosen(), usage.path("prompt_tokens").asLong(), usage.path("completion_tokens").asLong());
        } catch (JsonProcessingException e) {
            throw AgentException.badAnswer("Our model's answer could not be read", null); // its text would hold the answer
        } catch (IOException e) {
            throw AgentException.unavailable("Our model could not be reached", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw AgentException.unavailable("The call was interrupted", e);
        }
    }

    private static void requireOurNetwork(String host) throws IOException {
        for (InetAddress address : InetAddress.getAllByName(host)) {
            if (!address.isLoopbackAddress() && !address.isSiteLocalAddress()) {
                throw AgentException.refused("The model's address is outside our network, so nothing was sent", null);
            }
        }
    }
}
