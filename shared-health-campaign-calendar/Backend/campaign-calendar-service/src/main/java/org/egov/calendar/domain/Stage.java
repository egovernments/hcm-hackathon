package org.egov.calendar.domain;

import java.time.LocalDate;

/**
 * Where a campaign stands (the overlap rules' "stage"): CONFIRMED before it starts, then ONGOING and COMPLETED,
 * worked out from the dates. Less settled campaigns have more room to change.
 */
public enum Stage {
    CONFIRMED(0), ONGOING(1), COMPLETED(2);

    public final int settled;

    Stage(int settled) {
        this.settled = settled;
    }

    /** Before it starts every campaign is CONFIRMED; a stage sent or stored as PLANNED (no longer used) counts too. */
    public static Stage ownerChoice(String given) {
        return CONFIRMED;
    }

    /** The stage on a day: ongoing between its first and last day, completed after, else the owner's choice. */
    public static Stage on(LocalDate today, LocalDate first, LocalDate last, Stage ownerChoice) {
        if (last.isBefore(today)) {
            return COMPLETED;
        }
        if (!first.isAfter(today)) {
            return ONGOING;
        }
        return CONFIRMED;
    }
}
