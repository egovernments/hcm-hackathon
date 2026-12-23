package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/** The AI agent as the one that reads questions. The instructions live in the agent, next to the model. */
@Component
@RequiredArgsConstructor
class AgentQuestionModel implements QuestionModel {
    /** Everything that is sent. A field that is not here cannot reach the AI. */
    record Masked(String question, List<String> earlier, List<RuleName> rules) {}

    private final AgentClient agent;
    private final AskProperties properties;
    private final ObjectMapper json;

    @Override
    public boolean isOn() {
        return properties.typed() && agent.isOn();
    }

    @Override
    public Choice choose(String question, List<String> earlier, List<RuleName> rules) {
        try {
            String body = json.writeValueAsString(new Masked(question, earlier, rules));
            return agent.once("/fieldwatch-agent/question/v1/_interpret", body, Choice.class, properties.timeout());
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
