package org.egov.calendar.domain;

/** Where a saved clash stands. */
public enum ClashStatus {
    /** Found by the rules; nobody has decided anything yet. */
    OPEN,
    /** An owner agreed it is a real clash; one of them should move dates. */
    CONFIRMED_CLASH,
    /** One owner suggested running the two together; waiting for the other owner. */
    COMBINE_PROPOSED,
    /** Both owners agreed to run the two together. */
    COMBINED,
    /** Closed by the system: the two no longer meet (dates, areas, type or score changed, or one was cancelled). */
    RESOLVED,
    /** Closed because one of the two campaigns has ended (sheet: "its open flags become Ended"). */
    ENDED;

    /** RESOLVED or ENDED: nothing to decide any more. */
    public boolean closed() {
        return this == RESOLVED || this == ENDED;
    }
}
