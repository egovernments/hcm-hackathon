package org.egov.fieldwatch.agent;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.constraints.NotEmpty;
import java.io.IOException;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A model on our own network, through the OpenAI chat format. An address outside our network is refused. */
class OwnChat implements ChatModel {
    private final AgentProperties.Model settings;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();

    OwnChat(AgentProperties.Model settings, ObjectMapper json) {
        this.settings = settings;
        this.json = json;
        if (!settings.url().matches("https?://.+")) throw new IllegalStateException("Set AGENT_MODEL_URL to our own model server");
    }

    @Override
    public <T> T ask(Class<T> format, String instructions, String data) {
        URI address = URI.create(settings.url().replaceAll("/+$", "") + "/v1/chat/completions");
        try {
            requireOurNetwork(address.getHost());
            Map<String, Object> body = Map.of("model", settings.name(), "temperature", 0, "max_tokens", 4000, "reasoning_effort", "none",
                    "messages", List.of(Map.of("role", "system", "content", instructions), Map.of("role", "user", "content", data)),
                    "response_format", Map.of("type", "json_schema", "json_schema", Map.of("name", "answer", "strict", true, "schema", schema(format))));
            HttpRequest request = HttpRequest.newBuilder(address).timeout(settings.timeout()).header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
            HttpResponse<String> answer = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (answer.statusCode() != 200) throw AgentException.unavailable("Our model answered with error " + answer.statusCode(), null);
            T value = json.readValue(json.readTree(answer.body()).path("choices").path(0).path("message").path("content").asText(), format);
            if (value == null) throw AgentException.badAnswer("Our model's answer was empty", null);
            return value;
        } catch (JsonProcessingException e) {
            throw AgentException.badAnswer("Our model's answer could not be read", null); // its text would hold the answer
        } catch (IOException e) {
            throw AgentException.unavailable("Our model could not be reached", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw AgentException.unavailable("The call was interrupted", e);
        }
    }

    /** The JSON schema of a record made of texts, whole numbers, enums, lists and other records. */
    static Map<String, Object> schema(Type type) {
        if (type instanceof ParameterizedType list) return Map.of("type", "array", "items", schema(list.getActualTypeArguments()[0]));
        Class<?> c = (Class<?>) type;
        if (c == String.class) return Map.of("type", "string");
        if (c == Integer.class) return Map.of("type", "integer");
        if (c.isEnum()) return Map.of("type", "string", "enum", Arrays.stream(c.getEnumConstants()).map(Object::toString).toList());
        Map<String, Object> fields = new LinkedHashMap<>();
        for (RecordComponent part : c.getRecordComponents()) {
            Map<String, Object> schema = new LinkedHashMap<>(schema(part.getGenericType()));
            // A small model likes to answer with an empty list, because that is the shortest answer.
            if (part.getAccessor().isAnnotationPresent(NotEmpty.class)) schema.put("minItems", 1);
            fields.put(part.getName(), schema);
        }
        return Map.of("type", "object", "additionalProperties", false, "required", List.copyOf(fields.keySet()), "properties", fields);
    }

    private static void requireOurNetwork(String host) throws IOException {
        for (InetAddress address : InetAddress.getAllByName(host)) {
            if (!address.isLoopbackAddress() && !address.isSiteLocalAddress()) {
                throw AgentException.refused("The model's address is outside our network, so nothing was sent", null);
            }
        }
    }
}
