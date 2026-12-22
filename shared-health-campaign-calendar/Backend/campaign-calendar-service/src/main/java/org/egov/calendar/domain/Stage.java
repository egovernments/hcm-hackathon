package org.egov.calendar.domain;

import java.time.LocalDate;
import java.util.Locale;

/**
 * Where a campaign stands (the overlap rules' "stage"). The owner chooses PLANNED or CONFIRMED; ONGOING and
 * COMPLETED are worked out from the dates. Less settled campaigns have more room to change.
 */
public enum Stage {
    PLANNED(0), CONFIRMED(1), ONGOING(2), COMPLETED(3);

    public final int settled;

    Stage(int settled) {
        this.settled = settled;
    }

    /** PLANNED or CONFIRMED as the owner gave it; anything else counts as PLANNED. */
    public static Stage ownerChoice(String given) {
        return given != null && given.trim().toUpperCase(Locale.ROOT).equals("CONFIRMED") ? CONFIRMED : PLANNED;
    }

    /** The stage on a day: ongoing between its first and last day, completed after, else the owner's choice. */
    public static Stage on(LocalDate today, LocalDate first, LocalDate last, Stage ownerChoice) {
        if (last.isBefore(today)) {
            return COMPLETED;
        }
        if (!first.isAfter(today)) {
            return ONGOING;
        }
        return ownerChoice == CONFIRMED ? CONFIRMED : PLANNED;
    }
}
