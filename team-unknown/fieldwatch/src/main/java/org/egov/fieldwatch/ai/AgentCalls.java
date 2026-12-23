package org.egov.fieldwatch.ai;

import java.time.Instant;

/**
 * The record of every call to the AI agent: which job, which model answered, how large it was and how it ended. It never holds what was
 * sent or answered. Campaign managers and the team can see from it how much the AI is used, and with which model.
 */
public interface AgentCalls {
    /**
     * @param outcome      OK, or the reason there was no answer, such as SENSITIVE_DATA or UNAVAILABLE
     * @param model        the model that answered, as the agent names it, or null
     */
    record Call(String job, String outcome, int status, int tries, long requestBytes, long answerBytes, String model, long inputTokens,
                long outputTokens, Instant startedAt, long millis) {}

    void record(Call call);

    /** For tests and tools that keep no record. */
    AgentCalls NONE = call -> { };
}
