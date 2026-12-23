package org.egov.fieldwatch.agent.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;

/** An outside model starts only when sending to it has been approved. Every value comes from settings. */
class ChatModelsConfigTest {
    @Configuration
    @EnableConfigurationProperties(AgentProperties.class)
    static class Settings {}

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(JacksonAutoConfiguration.class))
            .withUserConfiguration(Settings.class, ChatModels.class)
            .withPropertyValues("agent.model.effort=medium", "agent.model.timeout=5s", "agent.model.connect-timeout=5s",
                    "agent.model.claude.key=made-up", "agent.model.claude.url=https://api.anthropic.com", "agent.model.claude.hosts=api.anthropic.com",
                    "agent.model.claude.model=claude-opus-5-5", "agent.model.claude.max-tokens=1000",
                    "agent.model.own.url=http://localhost:1", "agent.model.own.model=m", "agent.model.own.max-tokens=100");

    @Test
    void claudeWithoutApprovalDoesNotStart() {
        runner.withPropertyValues("agent.model.provider=CLAUDE", "agent.model.outside-approved=false")
                .run(context -> assertThat(context).hasFailed().getFailure().rootCause().hasMessageContaining("AGENT_OUTSIDE_MODEL_APPROVED"));
    }

    @Test
    void claudeWithApprovalStarts() {
        runner.withPropertyValues("agent.model.provider=CLAUDE", "agent.model.outside-approved=true").run(context -> assertThat(context).hasNotFailed());
    }

    @Test
    void claudeToAnotherHostDoesNotStart() {
        runner.withPropertyValues("agent.model.provider=CLAUDE", "agent.model.outside-approved=true", "agent.model.claude.url=https://example.com")
                .run(context -> assertThat(context).hasFailed());
    }

    @Test
    void ourOwnModelNeedsNoApproval() {
        runner.withPropertyValues("agent.model.provider=OWN").run(context -> assertThat(context).hasNotFailed());
    }
}
