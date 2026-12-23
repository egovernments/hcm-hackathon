package org.egov.calendar.domain;

import java.util.Arrays;
import java.util.Locale;
import java.util.Optional;

/**
 * The kind of organisation a partner works for, as asked at sign-up. Stored and sent as the code; the screens show
 * the label in the reader's language (the English labels below are the UI prototype's).
 */
public enum OrganisationType {
    NGO("NGO"),
    GOVERNMENT("Ministry of health or government"),
    UN_AGENCY("UN agency"),
    DONOR("Donor or foundation"),
    RESEARCH("Research or academic"),
    OTHER("Other");

    public final String label;

    OrganisationType(String label) {
        this.label = label;
    }

    /** The type for a code, ignoring case, spaces and hyphens ("un-agency" is UN_AGENCY); empty when there is none. */
    public static Optional<OrganisationType> of(String code) {
        if (code == null) {
            return Optional.empty();
        }
        String k = code.trim().toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]+", "_").replaceAll("^_+|_+$", "");
        return Arrays.stream(values()).filter(t -> t.name().equals(k)).findFirst();
    }

    public static String codes() {
        return String.join(", ", Arrays.stream(values()).map(Enum::name).toList());
    }
}
