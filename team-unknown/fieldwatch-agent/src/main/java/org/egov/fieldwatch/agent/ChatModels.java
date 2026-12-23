package org.egov.fieldwatch.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Connects the model that AGENT_MODEL_PROVIDER names. Another provider is one more class and one more line here. */
@Configuration
class ChatModels {
    @Bean
    ChatModel chatModel(AgentProperties properties, ObjectMapper json) {
        return switch (properties.model().provider()) {
            case CLAUDE -> new ClaudeChat(properties.model());
            case OWN -> new OwnChat(properties.model(), json);
        };
    }
}
