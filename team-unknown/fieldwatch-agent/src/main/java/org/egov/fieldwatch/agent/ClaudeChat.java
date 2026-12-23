package org.egov.fieldwatch.agent;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.http.StreamResponse;
import com.anthropic.errors.AnthropicException;
import com.anthropic.errors.AnthropicInvalidDataException;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.helpers.BetaMessageAccumulator;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaRawMessageStreamEvent;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.MessageCreateParams;
import com.anthropic.models.beta.messages.StructuredMessage;
import com.anthropic.models.beta.messages.StructuredMessageCreateParams;
import java.util.function.Supplier;

/** Claude, an outside service. Use it with campaign data only when sending the masked fields to it has been approved. */
class ClaudeChat implements ChatModel {
    private static final long MAX_TOKENS = 32_000; // thinking counts towards this too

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
        StructuredMessageCreateParams<T> request = MessageCreateParams.builder()
                .model(settings.name()).maxTokens(MAX_TOKENS)
                .system(instructions)
                .addUserMessage(data)
                // If a safety check declines the request, the API tries it once on another Claude model.
                .addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01).fallbacksDefault()
                .outputConfig(format, BetaOutputConfig.Effort.of(settings.effort()))
                .build();
        BetaMessageAccumulator parts = BetaMessageAccumulator.create();
        try {
            try (StreamResponse<BetaRawMessageStreamEvent> stream = client().beta().messages().createStreaming(request)) {
                stream.stream().forEach(parts::accumulate);
            }
            return read(parts.message(format));
        } catch (AnthropicServiceException e) {
            boolean passing = e.statusCode() == 408 || e.statusCode() == 409 || e.statusCode() == 429 || e.statusCode() >= 500;
            String message = "Claude answered with error " + e.statusCode();
            throw passing ? AgentException.unavailable(message, e) : AgentException.refused(message, e);
        } catch (AnthropicInvalidDataException e) {
            throw AgentException.badAnswer("Claude's answer could not be read", e);
        } catch (AnthropicException e) {
            throw AgentException.unavailable("Claude could not be reached", e);
        } catch (IllegalStateException e) {
            throw AgentException.refused("Claude is not set up. Is the key set?", e);
        }
    }

    private static <T> T read(StructuredMessage<T> message) {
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
