package org.egov.calendar.domain;

/** Clash rules of one tenant (country). */
public record ClashSetting(String tenantId, String checkBoundaryType, int windowDays, int flagFromPct,
                           int strongFromPct, int busyAreaCampaigns) {

    public ClashSetting(String tenantId, String checkBoundaryType, int windowDays) {
        this(tenantId, checkBoundaryType, windowDays, 60, 80, 5);
    }
}
