package org.egov.calendar.domain;

import java.util.Locale;

/** Where a campaign comes from, which decides where its dates are changed (the overlap rules' "source"). */
public enum SourceKind {
    /** From HCM Console: its dates are changed only in HCM. */
    HCM("HCM"),
    /** From another platform (DHIS2, CommCare, Reveal, a file import): changed in that platform. */
    OTHER_PLATFORM("its own platform"),
    /** Entered by hand in the calendar: labelled self-reported, changed in the calendar. */
    PAPER("the calendar");

    /** Where its dates are changed, for "You can do this in ...". */
    public final String where;

    SourceKind(String where) {
        this.where = where;
    }

    public static SourceKind of(String sourceSystem) {
        String s = sourceSystem == null ? "" : sourceSystem.trim().toUpperCase(Locale.ROOT);
        return switch (s) {
            case "", "HCM" -> HCM;
            case "MANUAL", "PAPER", "FORM", "SELF_REPORTED", "CALENDAR" -> PAPER;
            default -> OTHER_PLATFORM;
        };
    }
}
