package org.egov.fieldwatch.ai;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Ask FieldWatch. Typed questions need the AI agent; the ready-made ones never do.
 *
 * @param typed     let users type a question of their own, when there is an AI agent
 * @param timeout   the longest wait for the agent. Somebody is waiting, so it is asked once and not again.
 * @param perMinute questions one user may type in a minute
 */
@ConfigurationProperties("fieldwatch.ask")
public record AskProperties(boolean typed, Duration timeout, int perMinute) {}
