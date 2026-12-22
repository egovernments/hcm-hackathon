package org.egov.fieldwatch.ai;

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
import java.time.Duration;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/** Calls Claude through the official Java client, which already retries short outages. */
@Component
class ClaudeModel implements InsightModel {
    private static final long MAX_TOKENS = 32_000; // thinking counts towards this too

    private final AiProperties properties;
    private final Supplier<AnthropicClient> connect;
    private AnthropicClient client;

    @Autowired
    ClaudeModel(AiProperties properties) {
        this(properties, () -> AnthropicOkHttpClient.builder().fromEnv().timeout(Duration.ofMinutes(5)).build());
    }

    ClaudeModel(AiProperties properties, Supplier<AnthropicClient> connect) {
        this.properties = properties;
        this.connect = connect;
    }

    @Override
    public Answer analyse(String instructions, String facts) {
        StructuredMessageCreateParams<Reply> request = MessageCreateParams.builder()
                .model(properties.model()).maxTokens(MAX_TOKENS)
                .system(instructions)
                .addUserMessage(facts)
                // If a safety check declines the request, the API retries it once on another Claude model.
                .addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01).fallbacksDefault()
                .outputConfig(Reply.class, BetaOutputConfig.Effort.of(properties.effort()))
                .build();
        BetaMessageAccumulator parts = BetaMessageAccumulator.create();
        try {
            try (StreamResponse<BetaRawMessageStreamEvent> stream = client().beta().messages().createStreaming(request)) {
                stream.stream().forEach(parts::accumulate);
            }
            return read(parts.message(Reply.class));
        } catch (AnthropicServiceException e) {
            throw new Unavailable("Claude answered with error " + e.statusCode(), e);
        } catch (AnthropicInvalidDataException e) {
            throw new Unavailable("Claude's answer could not be read", e);
        } catch (AnthropicException | IllegalStateException e) {
            // Also a missing key. Only the kind of error is kept, never its text.
            throw new Unavailable("Claude could not be reached (" + e.getClass().getSimpleName() + ")", e);
        }
    }

    private static Answer read(StructuredMessage<Reply> message) {
        BetaStopReason stop = message.stopReason().orElse(null);
        if (!BetaStopReason.END_TURN.equals(stop)) throw new Unavailable("Claude gave no full answer: " + stop, null);
        Reply reply = message.content().stream().flatMap(block -> block.text().stream())
                .reduce((earlier, last) -> last).map(text -> text.text())
                .orElseThrow(() -> new Unavailable("Claude's answer was empty", null));
        return new Answer(reply, message.model().toString(), message.usage().inputTokens(), message.usage().outputTokens());
    }

    private synchronized AnthropicClient client() {
        if (client == null) client = connect.get();
        return client;
    }
}
