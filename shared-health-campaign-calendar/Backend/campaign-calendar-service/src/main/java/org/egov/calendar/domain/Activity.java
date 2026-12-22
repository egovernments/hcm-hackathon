package org.egov.calendar.domain;

/**
 * One step of what happens during a campaign, as its team reported it (mostly for non-digital campaigns, which no
 * other system describes): "14-18 Dec: vaccination at health centres". Dates are whole days, like the campaign's.
 */
public record Activity(long startDate, long endDate, String what) {
}
