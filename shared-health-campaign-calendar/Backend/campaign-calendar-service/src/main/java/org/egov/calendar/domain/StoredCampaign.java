package org.egov.calendar.domain;

import lombok.Builder;
import lombok.Value;

import java.util.List;
import java.util.UUID;

/** A campaign row read from the database, with the shared boundaries of a check. Dates are whole days. */
@Value
@Builder(toBuilder = true)
public class StoredCampaign {
    UUID id;
    String tenantId;
    String sourceSystem;
    String externalId;
    String campaignNumber;
    String name;
    String projectType;
    String organisationName;
    String hierarchyType;
    /** Lower-case tags; never null. */
    List<String> tags;
    String planUrl;
    /** Never put in API output. Null when there is none. */
    String ownerEmail;
    /** The owner asked to stop emails about this campaign. */
    boolean ownerEmailOptout;
    /** The signed-in partner who added it (null for HCM and other unsigned calls). */
    java.util.UUID createdBy;
    java.util.UUID lastModifiedBy;
    /** Its campaign type from the fixed list (for example SMC), or its HCM project type when that is not listed. */
    String campaignType;
    /** PLANNED or CONFIRMED, as the owner chose. */
    String ownerStage;
    /** Rounds of one campaign share a series id. */
    String seriesId;
    /** The country it runs in (first part of its area path); null when its places are only HCM codes. */
    String countryKey;
    String status;
    long startDate;
    long endDate;
    long createdTime;
    long lastModifiedTime;
    int boundaryCount;
    /** What happens during the campaign, as its team told it, earliest first; null or empty when none was given. */
    List<Activity> activities;
    /** Filled only in a clash check: the boundary codes it shares with the checked campaign. */
    List<String> sharedBoundaryCodes;
}
