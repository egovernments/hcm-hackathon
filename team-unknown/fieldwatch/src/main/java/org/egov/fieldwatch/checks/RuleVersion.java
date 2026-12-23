package org.egov.fieldwatch.checks;

import java.time.Instant;
import lombok.Builder;

/** One saved version of a rule: its content, who suggested it and why, and who decided about it. */
@Builder(toBuilder = true)
public record RuleVersion(Rule rule, Status status, ProposedBy proposedBy, Integer basedOn, String reason, String createdBy, Instant createdAt,
                          String decidedBy, Instant decidedAt, String decisionNote) {
    /** Of each rule at most one version is ACTIVE or PAUSED. That is the current one. */
    public enum Status {
        DRAFT, ACTIVE, PAUSED, REPLACED, REJECTED;

        public boolean isCurrent() {
            return this == ACTIVE || this == PAUSED;
        }
    }

    public enum ProposedBy { PERSON, AI }
}
