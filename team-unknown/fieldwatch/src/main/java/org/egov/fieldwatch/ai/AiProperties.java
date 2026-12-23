package org.egov.fieldwatch.ai;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Set with FIELDWATCH_AI_ENABLED and so on. The AI itself is reached only through the AI agent (FIELDWATCH_AGENT_URL), so the engine
 * holds no model key and never calls a model. What supervisors wrote is never sent.
 *
 * @param enabled     ask the AI agent for insights, and do so on a schedule. When off, or without an agent, only standard insights are made.
 * @param everyMs     time between scheduled runs, in real time
 * @param historyDays how many campaign days to look back
 * @param maxFlags    the newest flags sent for one district. Counts still cover all of them.
 */
@ConfigurationProperties("fieldwatch.ai")
public record AiProperties(@DefaultValue("false") boolean enabled, @DefaultValue("1800000") long everyMs, @DefaultValue("30") int historyDays,
                           @DefaultValue("300") int maxFlags) {}
