package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** The AI agent as the one that finds insights. The instructions live in the agent, next to the model. */
@Component
class AgentInsightModel implements InsightModel {
    /** The agent's answer. Its supervisor is empty instead of missing, because a fixed answer format has no optional fields. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    record Found(List<Item> insights) {
        @JsonIgnoreProperties(ignoreUnknown = true)
        record Item(Reply.Type type, String title, String summary, String likelyCause, String suggestedAction, String coaching,
                    Reply.Confidence confidence, List<String> flags, String supervisor) {}
    }

    private final AgentClient agent;

    AgentInsightModel(AgentClient agent) {
        this.agent = agent;
    }

    @Override
    public boolean isOn() {
        return agent.isOn();
    }

    @Override
    public Answer analyse(String facts) {
        AgentClient.Answer<Found> found = agent.call("/fieldwatch-agent/insight/v1/_create", facts, Found.class);
        if (found.value().insights() == null) throw new Unavailable("The AI agent's answer was empty", null);
        List<Reply.Item> items = found.value().insights().stream().map(i -> new Reply.Item(i.type(), i.title(), i.summary(), i.likelyCause(),
                i.suggestedAction(), i.coaching(), i.confidence(), i.flags(),
                Optional.ofNullable(i.supervisor()).filter(s -> !s.isBlank()))).toList();
        return new Answer(new Reply(items), found.model() == null ? "fieldwatch-agent" : found.model(), found.inputTokens(), found.outputTokens());
    }
}
