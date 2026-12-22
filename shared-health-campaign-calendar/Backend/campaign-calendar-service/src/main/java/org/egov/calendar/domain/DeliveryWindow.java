package org.egov.calendar.domain;

/** A delivery window in epoch milliseconds, both ends inclusive. */
public record DeliveryWindow(long start, long end) {

    public DeliveryWindow {
        if (end < start) {
            throw new IllegalArgumentException("end must not be before start");
        }
    }
}
