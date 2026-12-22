package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

/** A campaign's changes and the steps of its saved flags, newest first. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignHistoryResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    /** This service's id of the campaign, and its id in the system it came from. */
    private String campaignId;
    private String externalId;
    private String sourceSystem;

    @JsonProperty("History")
    private List<CampaignHistoryItem> history;

    /** Steps in all (the list may be cut to the limit asked for). */
    private Long totalCount;
}
