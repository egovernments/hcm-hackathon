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

    /** Who it is shown as run by; see {@link #runBy(String, String, String)}. */
    public String runBy() {
        return runBy(organisationName, sourceSystem, externalId);
    }

    /** Pulled in from a partner's platform (see ConnectorService), whose ids start with the platform's name. */
    public static boolean isPulledIn(String sourceSystem, String externalId) {
        return SourceKind.of(sourceSystem) == SourceKind.OTHER_PLATFORM && externalId != null
                && externalId.startsWith(sourceSystem.trim().toUpperCase(java.util.Locale.ROOT) + "-");
    }

    /**
     * A campaign pulled in from another platform is shown as that platform's: its organisationName is only the partner
     * who pulled it in (kept to compare campaigns), not who runs it. Any other campaign is its organisation's.
     */
    public static String runBy(String organisationName, String sourceSystem, String externalId) {
        return isPulledIn(sourceSystem, externalId) ? sourceSystem.trim().toUpperCase(java.util.Locale.ROOT) : organisationName;
    }
}
