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

/**
 * The campaign being checked or saved. Same shape as HCM Console's (project-factory)
 * CampaignDetails, so workbench-ui can send the object it already has; unknown fields are ignored.
 * sourceSystem and organisationName are additions of this service and are optional.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class CampaignDetails {
    /** HCM campaign id. Required to save; on a check it excludes the campaign itself. */
    private String id;
    private String campaignNumber;
    private String tenantId;
    private String campaignName;
    private String projectType;
    /** Epoch milliseconds, as in HCM. */
    private Long startDate;
    private Long endDate;
    private String hierarchyType;
    private String status;
    private String action;
    private List<BoundaryRef> boundaries;
    private List<DeliveryRule> deliveryRules;
    private Map<String, Object> additionalDetails;

    /** HCM (default), DHIS2, CSV, MANUAL ... */
    private String sourceSystem;
    private String organisationName;
    /** Free labels such as a disease or a donor ("malaria", "Global Fund"). Stored in lower case. */
    private List<String> tags;
    /** Link to the full plan, microplan or checklists, which stay in the source tool. */
    private String planUrl;
    /**
     * Who to email about this campaign's flags. Accepted, never returned by the API; shown only in flag emails,
     * as the contact for the other team (overlap rules, step 10). Leave it out on sync to keep the saved one;
     * send "" to remove it.
     */
    @com.fasterxml.jackson.annotation.JsonProperty(access = com.fasterxml.jackson.annotation.JsonProperty.Access.WRITE_ONLY)
    private String ownerEmail;

    /**
     * Places by name, for campaigns not from HCM: [{"path": ["Nigeria", "Plateau", "Bassa"]}]. When given, these
     * are used instead of boundary codes. Names are checked against the area list.
     */
    private List<AreaPathInput> areas;
    /** PLANNED (dates may still change, the default) or CONFIRMED (dates settled). Ongoing and Completed follow the dates. */
    private String stage;
    /** Rounds of one campaign share a series id and are never compared with each other. */
    private String seriesId;
    /**
     * What happens during the campaign, as its team tells it, step by step with dates inside the campaign's dates
     * (at most 20). Mostly for non-digital campaigns. A sync replaces the list; leave it out to clear it.
     */
    private List<CampaignActivity> activities;
}
