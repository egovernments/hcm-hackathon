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

/** The other campaign in a clash or combine result. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class OtherCampaign {
    /** This service's id for the campaign. */
    private String id;
    private String externalId;
    private String campaignNumber;
    private String sourceSystem;
    private String campaignName;
    private String projectType;
    private String organisationName;
    private String status;
    private Long startDate;
    private Long endDate;
    /** Its owner can be written to (POST /v1/clash/_message). The address itself is never given. */
    private Boolean contactable;
    /** True when the signed-in partner added it themselves. */
    private Boolean yours;
}
