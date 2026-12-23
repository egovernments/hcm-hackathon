package org.egov.fieldwatch.agent;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.core.http.StreamResponse;
import com.anthropic.errors.AnthropicException;
import com.anthropic.errors.AnthropicInvalidDataException;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.helpers.BetaMessageAccumulator;
import com.anthropic.models.beta.messages.BetaJsonOutputFormat;
import com.anthropic.models.beta.messages.BetaMessage;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaRawMessageStreamEvent;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.MessageCreateParams;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.function.Supplier;

/**
 * Claude, an outside service. Use it with campaign data only when sending the masked fields to it has been approved. The request uses only
 * features that Anthropic lists for zero data retention, so no files, batches, code execution or fallback to another model.
 */
class ClaudeChat implements ChatModel {
    private static final long MAX_TOKENS = 32_000; // thinking counts towards this too

    private static final ObjectMapper JSON = new ObjectMapper();

    private final AgentProperties.Model settings;
    private final Supplier<AnthropicClient> connect;
    private AnthropicClient client;

    ClaudeChat(AgentProperties.Model settings) {
        // No tries of its own: the engine counts them, and each one costs money.
        this(settings, () -> AnthropicOkHttpClient.builder().fromEnv().timeout(settings.timeout()).maxRetries(0).build());
    }

    ClaudeChat(AgentProperties.Model settings, Supplier<AnthropicClient> connect) {
        this.settings = settings;
        this.connect = connect;
    }

    @Override
    public <T> T ask(Class<T> format, String instructions, String data) {
        BetaJsonOutputFormat.Schema.Builder schema = BetaJsonOutputFormat.Schema.builder();
        // Our own schema, because the client's sorts the fields by name.
        AnswerSchema.of(format).forEach((name, value) -> schema.putAdditionalProperty(name, JsonValue.from(value)));
        MessageCreateParams request = MessageCreateParams.builder()
                .model(settings.name()).maxTokens(MAX_TOKENS)
                .system(instructions)
                .addUserMessage(data)
                .outputConfig(BetaOutputConfig.builder().effort(BetaOutputConfig.Effort.of(settings.effort()))
                        .format(BetaJsonOutputFormat.builder().schema(schema.build()).build()).build())
                .build();
        BetaMessageAccumulator parts = BetaMessageAccumulator.create();
        try {
            try (StreamResponse<BetaRawMessageStreamEvent> stream = client().beta().messages().createStreaming(request)) {
                stream.stream().forEach(parts::accumulate);
            }
            return JSON.readValue(read(parts.message()), format);
        } catch (AnthropicServiceException e) {
            boolean passing = e.statusCode() == 408 || e.statusCode() == 409 || e.statusCode() == 429 || e.statusCode() >= 500;
            String message = "Claude answered with error " + e.statusCode();
            throw passing ? AgentException.unavailable(message, e) : AgentException.refused(message, e);
        } catch (JsonProcessingException e) {
            throw AgentException.badAnswer("Claude's answer could not be read", null); // its text would hold the answer
        } catch (AnthropicInvalidDataException e) {
            throw AgentException.badAnswer("Claude's answer could not be read", e);
        } catch (AnthropicException e) {
            throw AgentException.unavailable("Claude could not be reached", e);
        } catch (IllegalStateException e) {
            throw AgentException.refused("Claude is not set up. Is the key set?", e);
        }
    }

    private static String read(BetaMessage message) {
        BetaStopReason stop = message.stopReason().orElse(null);
        if (BetaStopReason.REFUSAL.equals(stop)) throw AgentException.refused("Claude declined to answer", null);
        if (!BetaStopReason.END_TURN.equals(stop)) throw AgentException.badAnswer("Claude gave no full answer", null);
        return message.content().stream().flatMap(block -> block.text().stream()).reduce((earlier, last) -> last).map(text -> text.text())
                .orElseThrow(() -> AgentException.badAnswer("Claude's answer was empty", null));
    }

    private synchronized AnthropicClient client() {
        if (client == null) client = connect.get();
        return client;
    }
}
