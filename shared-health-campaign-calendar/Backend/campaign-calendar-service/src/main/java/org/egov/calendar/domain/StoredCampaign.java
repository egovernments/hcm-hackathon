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
    /** What it delivers (upper case); one campaign can deliver several. */
    List<String> interventions;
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
    /** Filled only in a clash check: the boundary codes it shares with the checked campaign. */
    List<String> sharedBoundaryCodes;
}
