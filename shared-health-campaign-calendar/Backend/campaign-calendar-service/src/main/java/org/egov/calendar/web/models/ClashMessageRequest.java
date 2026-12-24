package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** POST /v1/clash/_message: a partner writes to the owner of a campaign that overlaps with theirs. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
public class ClashMessageRequest {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    /** The partner's campaign, as sent to _check. It need not be saved. */
    @JsonProperty("CampaignDetails")
    private CampaignDetails campaignDetails;

    @JsonProperty("Message")
    private Message message;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonIgnoreProperties(ignoreUnknown = true)
    public static class Message {
        /** otherCampaign.id of the _check result. */
        private String otherCampaignId;
        /** The partner's request or idea, optional. */
        private String note;
        /** The partner agreed to share their campaign's details. */
        private boolean shareCampaign;
        /** The partner agreed to share their name and email. */
        private boolean shareContact;
    }
}
