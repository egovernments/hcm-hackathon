package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * {"RequestInfo": {...}, "Campaign": {"id": "...", "sourceSystem": "MANUAL"}}. {@code id} is this service's campaign id,
 * or the campaign's id in the system it came from together with {@code sourceSystem}.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignDeleteRequest {

    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Campaign")
    private Target campaign;

    /** Why it is being deleted, as the person chose it (optional, at most 200 characters); kept in its history. */
    private String reason;

    /** Which campaign to delete. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonIgnoreProperties(ignoreUnknown = true)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public static class Target {
        private String id;
        private String sourceSystem;
    }
}
