package org.egov.fieldwatch.ai;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Set with FIELDWATCH_AI_ENABLED, FIELDWATCH_AI_SEND_NOTES and so on. The key is read by the Claude client itself, from
 * ANTHROPIC_API_KEY, so it never passes through our settings.
 *
 * @param enabled     call Claude, and do so on a schedule. When off, only standard insights are made, on request.
 * @param sendNotes   also send what supervisors wrote. Off by default: their words can hold names.
 * @param everyMs     time between scheduled runs, in real time
 * @param historyDays how many campaign days to look back
 * @param maxFlags    the newest flags sent for one district. Counts still cover all of them.
 * @param wording    also let Claude word the flag a supervisor opens. Needs enabled too.
 */
@ConfigurationProperties("fieldwatch.ai")
public record AiProperties(
        @DefaultValue("false") boolean enabled, @DefaultValue("false") boolean sendNotes,
        @DefaultValue("claude-opus-5-6") String model, @DefaultValue("medium") String effort,
        @DefaultValue("1800000") long everyMs, @DefaultValue("30") int historyDays, @DefaultValue("300") int maxFlags,
        @DefaultValue("false") boolean wording) {}
