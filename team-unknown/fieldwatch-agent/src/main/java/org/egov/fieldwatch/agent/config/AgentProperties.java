package org.egov.fieldwatch.agent.config;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.util.unit.DataSize;

/**
 * Every value comes from application.properties, where each one can be set with an environment variable.
 *
 * @param tokens         one token for each tenant, as tenant:token,tenant:token
 * @param maxRequestSize the largest request the agent reads
 * @param callsPerMinute calls each tenant may make in one minute
 */
@ConfigurationProperties("agent")
public record AgentProperties(String tokens, DataSize maxRequestSize, int callsPerMinute, Model model) {

    /** OWN: a model on our own network. CLAUDE: an outside service, used only when outsideApproved is true. */
    public enum Provider { OWN, CLAUDE }

    /**
     * @param name            the model. Empty: the provider's usual model below.
     * @param timeout         the longest wait for one answer. Shorter than the engine's own wait.
     * @param connectTimeout  the longest wait to reach the model
     * @param outsideApproved sending masked data to an outside service has been approved. Without it CLAUDE does not start.
     */
    public record Model(Provider provider, String name, String effort, Duration timeout, Duration connectTimeout, boolean outsideApproved,
                        Claude claude, Own own) {

        /** The model that is asked: the one named, or else the provider's usual one. */
        public String chosen() {
            if (name != null && !name.isBlank()) return name.strip();
            return provider == Provider.CLAUDE ? claude.model() : own.model();
        }
    }

    /**
     * @param key       the API key. Set in the environment only, never in a file in Git.
     * @param url       Anthropic's address. Its host must be one of hosts.
     * @param hosts     the only hosts the agent may send to
     * @param model     the usual Claude model
     * @param maxTokens the longest answer, thinking included
     */
    public record Claude(String key, String url, List<String> hosts, String model, long maxTokens) {
        /** @throws IllegalStateException when the address is not https or not one of the allowed hosts */
        public URI checkedUrl() {
            URI address = URI.create(url == null ? "" : url.strip());
            String host = address.getHost();
            if (!"https".equals(address.getScheme()) || host == null || hosts == null || hosts.stream().noneMatch(h -> h.strip().equalsIgnoreCase(host))) {
                throw new IllegalStateException("AGENT_CLAUDE_URL must be https and its host one of AGENT_CLAUDE_HOSTS");
            }
            return address;
        }
    }

    /**
     * @param url       our own model server, in the OpenAI chat format
     * @param model     the usual model there
     * @param maxTokens the longest answer
     */
    public record Own(String url, String model, long maxTokens) {}
}
