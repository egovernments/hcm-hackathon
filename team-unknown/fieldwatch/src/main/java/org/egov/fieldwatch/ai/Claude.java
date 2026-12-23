package org.egov.fieldwatch.ai;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.RequestOptions;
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

/** Asks Claude for an answer in a fixed format, through the official Java client. */
@Component
class Claude {
    /**
     * @param maxTokens thinking counts towards this too
     * @param limit     time for one try
     * @param retries   extra tries after a short outage
     */
    record Settings(String model, String effort, long maxTokens, Duration limit, int retries) {}

    record Result<T>(T value, String model, long inputTokens, long outputTokens) {}

    private final Supplier<AnthropicClient> connect;
    private AnthropicClient client;

    @Autowired
    Claude() {
        this(() -> AnthropicOkHttpClient.builder().fromEnv().build());
    }

    Claude(Supplier<AnthropicClient> connect) {
        this.connect = connect;
    }

    /** @throws InsightModel.Unavailable when there is no usable answer */
    <T> Result<T> ask(Class<T> format, String instructions, String facts, Settings settings) {
        StructuredMessageCreateParams<T> request = MessageCreateParams.builder()
                .model(settings.model()).maxTokens(settings.maxTokens())
                .system(instructions)
                .addUserMessage(facts)
                // If a safety check declines the request, the API retries it once on another Claude model.
                .addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01).fallbacksDefault()
                .outputConfig(format, BetaOutputConfig.Effort.of(settings.effort()))
                .build();
        BetaMessageAccumulator parts = BetaMessageAccumulator.create();
        try {
            AnthropicClient patient = client().withOptions(o -> o.maxRetries(settings.retries()));
            try (StreamResponse<BetaRawMessageStreamEvent> stream = patient.beta().messages()
                    .createStreaming(request, RequestOptions.builder().timeout(settings.limit()).build())) {
                stream.stream().forEach(parts::accumulate);
            }
            return read(parts.message(format));
        } catch (AnthropicServiceException e) {
            throw new InsightModel.Unavailable("Claude answered with error " + e.statusCode(), e);
        } catch (AnthropicInvalidDataException e) {
            throw new InsightModel.Unavailable("Claude's answer could not be read", e);
        } catch (AnthropicException | IllegalStateException e) {
            // Also a missing key. Only the kind of error is kept, never its text.
            throw new InsightModel.Unavailable("Claude could not be reached (" + e.getClass().getSimpleName() + ")", e);
        }
    }

    private static <T> Result<T> read(StructuredMessage<T> message) {
        BetaStopReason stop = message.stopReason().orElse(null);
        if (!BetaStopReason.END_TURN.equals(stop)) throw new InsightModel.Unavailable("Claude gave no full answer: " + stop, null);
        T value = message.content().stream().flatMap(block -> block.text().stream())
                .reduce((earlier, last) -> last).map(text -> text.text())
                .orElseThrow(() -> new InsightModel.Unavailable("Claude's answer was empty", null));
        return new Result<>(value, message.model().toString(), message.usage().inputTokens(), message.usage().outputTokens());
    }

    private synchronized AnthropicClient client() {
        if (client == null) client = connect.get();
        return client;
    }
}
