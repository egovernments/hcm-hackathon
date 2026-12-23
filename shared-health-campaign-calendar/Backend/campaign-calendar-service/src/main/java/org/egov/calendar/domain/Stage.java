package org.egov.calendar.domain;

import java.time.LocalDate;
import java.util.Locale;

/**
 * Where a campaign stands (the overlap rules' "stage"). Before it starts, the owner's answer to "What stage is your
 * campaign in?": PLANNED ("Planning") or CONFIRMED ("All planned"). ONGOING and COMPLETED are worked out from the
 * dates. Less settled campaigns have more room to change.
 */
public enum Stage {
    PLANNED(0), CONFIRMED(1), ONGOING(2), COMPLETED(3);

    public final int settled;

    Stage(int settled) {
        this.settled = settled;
    }

    /**
     * The owner's stage before the campaign starts. Only a campaign outside HCM can be PLANNED, and only when its
     * owner says so: every HCM campaign is CONFIRMED (HCM sends no stage), and so is one sent without a stage.
     */
    public static Stage ownerChoice(String given, SourceKind source) {
        if (source == SourceKind.HCM) {
            return CONFIRMED;
        }
        return given != null && given.trim().toUpperCase(Locale.ROOT).equals("PLANNED") ? PLANNED : CONFIRMED;
    }

    /** The stage on a day: ongoing between its first and last day, completed after, else the owner's choice. */
    public static Stage on(LocalDate today, LocalDate first, LocalDate last, Stage ownerChoice) {
        if (last.isBefore(today)) {
            return COMPLETED;
        }
        if (!first.isAfter(today)) {
            return ONGOING;
        }
        return ownerChoice == PLANNED ? PLANNED : CONFIRMED;
    }
}
