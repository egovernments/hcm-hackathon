package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.Builder;
import lombok.Value;

import java.util.List;

/** The programs found on a partner's platform and what the calendar did, or would do, with each. */
@Value
@Builder
@JsonInclude(JsonInclude.Include.NON_NULL)
public class ConnectorResult {

    /**
     * WOULD_ADD and ADDED: new to the calendar. ALREADY_IN_CALENDAR: added before. NEEDS_TYPE: the program name does
     * not say the campaign type, so the partner picks one of typeChoices. NEEDS_DATES: no events in the dates asked,
     * so the partner gives the dates. FAILED: see errors.
     */
    public enum Action { WOULD_ADD, ADDED, ALREADY_IN_CALENDAR, NEEDS_TYPE, NEEDS_DATES, FAILED }

    @JsonProperty("ResponseInfo")
    ResponseInfo responseInfo;
    /** DHIS2 */
    String platform;
    Server server;
    /** true: checked only (_find), nothing saved. */
    boolean dryRun;
    int programs;
    int added;
    int alreadyInCalendar;
    /** Programs waiting for the partner's choice of type or dates. */
    int needsChoice;
    int failed;
    List<Candidate> results;

    @Value
    @Builder
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public static class Server {
        String url;
        String name;
        String version;
    }

    @Value
    @Builder
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public static class Candidate {
        /** The program's id in the platform. */
        String programId;
        String programName;
        /** The name the campaign gets in the calendar. */
        String campaignName;
        /** EVENT or TRACKER */
        String programType;
        Long startDate;
        Long endDate;
        /** Its places, rolled up to districts, as name paths from the country down. */
        List<List<String>> areas;
        /** The campaign type: the partner's choice, or the one the program name says. */
        String campaignType;
        /** The disease group the program name points to (MALARIA, NTD, ...), when it names one. */
        String disease;
        /** The types the partner can pick from, when campaignType is not known yet. */
        List<String> typeChoices;
        Action action;
        /** This service's id and the campaign's external id, once saved. */
        String campaignId;
        String externalId;
        /** How many other campaigns it overlaps with. */
        Integer flags;
        List<String> notes;
        List<ErrorDetail> errors;
    }
}
