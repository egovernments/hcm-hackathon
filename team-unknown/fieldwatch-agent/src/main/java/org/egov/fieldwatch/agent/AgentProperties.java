package org.egov.fieldwatch.agent;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.util.unit.DataSize;

/**
 * @param tokens one token for each tenant, as tenant:token,tenant:token
 */
@ConfigurationProperties("agent")
public record AgentProperties(String tokens, DataSize maxRequestSize, int callsPerMinute, Model model) {
    /** The name is the model used when AGENT_MODEL_NAME is empty. */
    public enum Provider {
        OWN("qwen3.5:9b"), CLAUDE("claude-opus-5-6");

        private final String usualModel;

        Provider(String usualModel) {
            this.usualModel = usualModel;
        }
    }

    /** @param url only for OWN: our own model server */
    public record Model(Provider provider, String name, String url, String effort, Duration timeout) {
        public Model {
            if (name == null || name.isBlank()) name = provider.usualModel;
        }
    }
}
