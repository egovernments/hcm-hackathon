package org.egov.calendar.domain;

/** What a campaign owner can do with a saved clash. */
public enum ClashDecision {
    /** "Yes, this is a real problem." */
    MARK_CLASH,
    /** "Let's run these two together." Only for types that are allowed to be combined. */
    PROPOSE_COMBINE,
    /** The other owner says yes to the combine suggestion. */
    ACCEPT_COMBINE,
    /** Either owner says no to (or takes back) the combine suggestion. */
    DECLINE_COMBINE
}
