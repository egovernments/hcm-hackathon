package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** The campaign that was deleted, and how many of its overlap flags went with it. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignDeleteResponse {

    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    /** This service's id of the deleted campaign. */
    private String campaignId;
    /** Its id in the system it came from. */
    private String externalId;
    private String sourceSystem;
    private String campaignName;
    /** Overlap flags with other campaigns that were removed with it. */
    private Integer removedFlags;
}
