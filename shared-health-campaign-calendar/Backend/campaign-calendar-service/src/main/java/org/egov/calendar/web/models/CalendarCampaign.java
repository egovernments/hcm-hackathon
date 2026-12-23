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

/** A campaign as stored in the calendar. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CalendarCampaign {
    private String id;
    private String tenantId;
    private String sourceSystem;
    private String externalId;
    private String campaignNumber;
    private String campaignName;
    private String projectType;
    private String organisationName;
    private List<String> tags;
    private String planUrl;
    /** Its campaign type code from the fixed list, for example SMC. */
    private String campaignType;
    /** How the type is shown, for example "Seasonal malaria chemoprevention (SMC)". */
    private String campaignTypeName;
    /**
     * The disease its type addresses, for the disease tabs and colours: MALARIA, NTD, POLIO, MEASLES_RUBELLA, VITAMIN_A
     * or OTHER. Null when the type is not on the list (an HCM type nobody added yet).
     */
    private String disease;
    /** PLANNED or CONFIRMED (owner's choice), or ONGOING / COMPLETED worked out from the dates. */
    private String stage;
    private String seriesId;
    /** Country key, e.g. nigeria (null when its places are known only by HCM code). */
    private String country;
    /** HCM, OTHER_PLATFORM, FILE (an uploaded CSV or Excel file) or PAPER; PAPER campaigns are self-reported. */
    private String sourceKind;
    private Boolean selfReported;
    /** true when the signed-in partner asking added this campaign (only when someone is signed in). */
    private Boolean addedByMe;

    /** The logo of its organisation (a path of this service), when the partner of that organisation added it and set one. */
    private String organisationLogoUrl;
    private String hierarchyType;
    private String status;
    private Long startDate;
    private Long endDate;
    /** Number of calendar days from startDate to endDate. */
    private Integer days;
    private Integer boundaryCount;
    private Long createdTime;
    private Long lastModifiedTime;
    /** What happens during the campaign, as its team told it, earliest first. Empty when none was given. */
    private List<CampaignActivity> activities;
}
