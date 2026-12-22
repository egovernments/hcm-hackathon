package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/** Answer of addToCalendar and syncToCalendar. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignCalendarResponse {

    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    /** CREATED (it was not in the calendar) or UPDATED (an earlier copy was replaced). */
    private String action;

    @JsonProperty("Campaign")
    private CalendarCampaign campaign;

    /** Only for UPDATED: the dates before this change. */
    private Long previousStartDate;
    private Long previousEndDate;
    private String previousStatus;

    /** Saved clashes this change closed (for example because the dates moved apart). */
    private List<String> closedClashIds;

    /** Clash check of the saved campaign against the others (no AI). */
    @JsonProperty("ClashCheck")
    private ClashCheckResponse clashCheck;
}
