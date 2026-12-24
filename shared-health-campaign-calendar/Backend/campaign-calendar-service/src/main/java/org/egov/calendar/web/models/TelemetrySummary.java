package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Map;

/** The numbers the brief asks telemetry to show, for one tenant and period. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class TelemetrySummary {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;
    /** Older name of country. */
    private String tenantId;
    /** The country counted (its key), or "default". */
    private String country;
    private Long fromDate;
    /** Area sign-ups confirmed in the period. */
    private Long subscriptionsConfirmed;
    private Long unsubscribes;
    /** Emails sent over SMTP in the period. */
    private Long emailsSent;
    private Long toDate;
    /** Every event name with how often it happened in the period. */
    private Map<String, Long> events;
    /** Organisations that added or changed a campaign in the period. */
    private Long activeOrganisations;
    private Long campaignsAdded;
    private Long campaignsUpdated;
    private Long clashesFlagged;
    /** Different clashes an owner decided on in the period. */
    private Long clashesActedOn;
    private Long calendarFileDownloads;
    private Long calendarFeedFetches;
    /** Campaigns now in the calendar (planned, active, completed) per source: HCM, DHIS2, CSV ... */
    private Map<String, Long> campaignsInCalendarBySource;
    /** Share of those not from HCM, 0 to 1. */
    private Double shareFromOutsideHcm;
    /** Counts from 1 up to this number are not shown. */
    private Integer smallCountsBelow;
    /** The numbers left out because they were small (for example "activeOrganisations", "events.EMAIL_SENT"). */
    private java.util.List<String> suppressed;
}
