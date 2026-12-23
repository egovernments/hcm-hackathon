package org.egov.calendar.domain;

import java.util.Arrays;
import java.util.Locale;
import java.util.Optional;

/**
 * What a partner wants to use the calendar for, as asked at sign-up ("Choose all that apply"). Stored and sent as
 * codes; the screens show the label in the reader's language (the English labels below are the UI prototype's).
 */
public enum PartnerUse {
    ADD("Add campaign to DIGIT Campaign Calendar"),
    FOLLOW("Get updates on upcoming campaigns"),
    SEE("See campaigns in my countries"),
    PLAN("Plan my campaign dates");

    public final String label;

    PartnerUse(String label) {
        this.label = label;
    }

    /** The use for a code, ignoring case and spaces ("add" is ADD); empty when there is none. */
    public static Optional<PartnerUse> of(String code) {
        if (code == null) {
            return Optional.empty();
        }
        String k = code.trim().toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]+", "_").replaceAll("^_+|_+$", "");
        return Arrays.stream(values()).filter(u -> u.name().equals(k)).findFirst();
    }

    public static String codes() {
        return String.join(", ", Arrays.stream(values()).map(Enum::name).toList());
    }
}
