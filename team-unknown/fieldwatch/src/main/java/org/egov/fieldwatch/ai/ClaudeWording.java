package org.egov.fieldwatch.ai;

import java.time.Duration;
import org.springframework.stereotype.Component;

/** Asks Claude for the wording of one flag. A person is waiting, so there is one try and a short limit. */
@Component
class ClaudeWording implements WordingModel {
    static final Duration LIMIT = Duration.ofSeconds(5);
    private final Claude claude;
    private final Claude.Settings settings;

    ClaudeWording(AiProperties properties, Claude claude) {
        this.claude = claude;
        this.settings = new Claude.Settings(properties.model(), "low", 2_000, LIMIT, 0);
    }

    @Override
    public Answer word(String instructions, String facts) {
        Claude.Result<Text> result = claude.ask(Text.class, instructions, facts, settings);
        return new Answer(result.value().text(), result.model());
    }
}
