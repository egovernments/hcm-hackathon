package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.Builder;
import lombok.Value;

import java.util.List;

/** What happened to each row of an uploaded campaign file. */
@Value
@Builder
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignImportResult {

    public enum Action { ADDED, WOULD_ADD, ALREADY_IN_CALENDAR, FAILED }

    @JsonProperty("ResponseInfo")
    ResponseInfo responseInfo;
    /** true: the file was only checked and nothing was saved. */
    boolean dryRun;
    int rows;
    int added;
    int alreadyInCalendar;
    int failed;
    List<Row> results;

    @Value
    @Builder
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public static class Row {
        /** The row number as the spreadsheet shows it (the header is row 1). */
        int row;
        String campaignName;
        Action action;
        /** This service's id, once saved. */
        String campaignId;
        /** How many other campaigns it overlaps with. */
        Integer flags;
        List<ErrorDetail> errors;
    }
}
