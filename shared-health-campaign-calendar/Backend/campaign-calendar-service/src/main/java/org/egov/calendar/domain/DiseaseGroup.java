package org.egov.calendar.domain;

import java.util.Arrays;
import java.util.Locale;
import java.util.Optional;

/**
 * The disease a campaign type addresses: the calendar's disease tabs and colours, and how a campaign from another
 * platform that only names its disease is matched to types. Agreed grouping (WHO, WHO AFRO ESPEN, HCM): malaria is
 * SMC, bednets and IRS; NTDs are the five preventive-chemotherapy NTDs (LF, onchocerciasis, schistosomiasis,
 * soil-transmitted helminths = deworming, trachoma). Stored and sent as the code; the screens show the label.
 */
public enum DiseaseGroup {
    MALARIA("Malaria"),
    NTD("Neglected tropical diseases"),
    POLIO("Polio"),
    MEASLES_RUBELLA("Measles and rubella"),
    VITAMIN_A("Vitamin A"),
    OTHER("Other");

    public final String label;

    DiseaseGroup(String label) {
        this.label = label;
    }

    /** The group for a code, ignoring case, spaces and hyphens ("measles-rubella" is MEASLES_RUBELLA). */
    public static Optional<DiseaseGroup> of(String code) {
        if (code == null) {
            return Optional.empty();
        }
        String k = code.trim().toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]+", "_").replaceAll("^_+|_+$", "");
        return Arrays.stream(values()).filter(d -> d.name().equals(k)).findFirst();
    }

    public static String codes() {
        return String.join(", ", Arrays.stream(values()).map(Enum::name).toList());
    }
}
