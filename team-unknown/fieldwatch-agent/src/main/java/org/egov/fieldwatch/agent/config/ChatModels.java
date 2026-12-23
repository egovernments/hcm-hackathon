package org.egov.fieldwatch.agent.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.fieldwatch.agent.model.ChatModel;
import org.egov.fieldwatch.agent.model.ClaudeChat;
import org.egov.fieldwatch.agent.model.OwnChat;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Connects the model that AGENT_MODEL_PROVIDER names. Another provider is one more class and one more line here. */
@Configuration
public class ChatModels {
    @Bean
    ChatModel chatModel(AgentProperties properties, ObjectMapper json) {
        AgentProperties.Model model = properties.model();
        return switch (model.provider()) {
            case CLAUDE -> {
                // Data leaves our network only after a person has said yes, in the environment of this service.
                if (!model.outsideApproved()) {
                    throw new IllegalStateException("AGENT_MODEL_PROVIDER=CLAUDE sends masked data outside our network."
                            + " Set AGENT_OUTSIDE_MODEL_APPROVED=true once that is approved.");
                }
                yield new ClaudeChat(model);
            }
            case OWN -> new OwnChat(model, json);
        };
    }
}
