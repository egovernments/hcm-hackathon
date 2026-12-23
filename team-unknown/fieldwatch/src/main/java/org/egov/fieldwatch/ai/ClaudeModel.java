package org.egov.fieldwatch.ai;

import java.time.Duration;
import org.springframework.stereotype.Component;

/** Asks Claude for insights. It may take minutes, as nobody waits for it. */
@Component
class ClaudeModel implements InsightModel {
    private final Claude claude;
    private final Claude.Settings settings;

    ClaudeModel(AiProperties properties, Claude claude) {
        this.claude = claude;
        this.settings = new Claude.Settings(properties.model(), properties.effort(), 32_000, Duration.ofMinutes(5), 2);
    }

    @Override
    public Answer analyse(String instructions, String facts) {
        Claude.Result<Reply> result = claude.ask(Reply.class, instructions, facts, settings);
        return new Answer(result.value(), result.model(), result.inputTokens(), result.outputTokens());
    }
}
