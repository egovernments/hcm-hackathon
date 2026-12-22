package org.egov.calendar.web.models;

/** The kind of flag. Results are sorted by match score; this order breaks ties. */
public enum ClashType {
    /** The same intervention in the same area, with shared days or close dates (overlap rules, rule 4). */
    SAME_INTERVENTION,
    /** A combinable pair in the same area with shared days: "they can go together". */
    COMBINE,
    /** A combinable pair in the same area, no shared day, within the window (14 days by default). */
    COMBINE_WITHIN_WINDOW,
    /** Older rule (before the match score): overlap with nothing that pairs up. No longer raised. */
    CLASH
}
