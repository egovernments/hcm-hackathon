package org.egov.fieldwatch.api;

import java.util.Arrays;
import java.util.List;
import java.util.Set;

/** The only place that knows which moves are allowed. */
public enum Move {
    START_REVIEW(Set.of("NEW"), "IN_REVIEW", null),
    CONFIRM(Set.of("IN_REVIEW"), "VALIDATED", "finding"),
    RECORD_ACTION(Set.of("VALIDATED"), "ACTION", "action_type"),
    CLOSE(Set.of("ACTION"), "CLOSED", "outcome"),
    DISMISS(Set.of("NEW", "IN_REVIEW", "VALIDATED"), "DISMISSED", null);

    public static final Set<String> FINAL = Set.of("CLOSED", "DISMISSED");

    final Set<String> from;
    final String to;
    final String requiredContext;

    Move(Set<String> from, String to, String requiredContext) {
        this.from = from;
        this.to = to;
        this.requiredContext = requiredContext;
    }

    static List<Move> allowedFrom(String status) {
        return Arrays.stream(values()).filter(m -> m.from.contains(status)).toList();
    }
}
