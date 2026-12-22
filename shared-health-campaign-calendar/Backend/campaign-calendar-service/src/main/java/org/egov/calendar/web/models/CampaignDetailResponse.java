package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/** One campaign with everything a campaign page shows. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignDetailResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("Campaign")
    private CalendarCampaign campaign;

    /** Every area of the campaign, at every level HCM sent. */
    @JsonProperty("Boundaries")
    private List<BoundaryRef> boundaries;
    /** The places the campaign covers by name, as area keys (nigeria/plateau/jos north); empty when known only by HCM code. */
    private List<String> areas;

    /** Its saved clashes that are not closed, most urgent first. */
    @JsonProperty("Clashes")
    private List<SavedClash> clashes;

    /** Path (under the service) of the campaign's calendar file, for an "Add to my calendar" link. */
    private String calendarFilePath;
}
