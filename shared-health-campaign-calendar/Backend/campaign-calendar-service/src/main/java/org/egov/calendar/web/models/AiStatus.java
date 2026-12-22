package org.egov.calendar.web.models;

public enum AiStatus {
    /** aiSuggestion holds Claude's advice. */
    OK,
    /** AI is switched off on this server (calendar.ai.enabled=false). */
    DISABLED,
    /** Over the per-request limit of explained results. */
    SKIPPED,
    /** The call failed, timed out or was declined; the rule result still stands. */
    UNAVAILABLE
}
