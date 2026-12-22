package org.egov.calendar.domain;

/**
 * The overlap rules of one country: the area level compared, the window in days, the score cut-offs, the busy-area
 * count and the score's three weights (place, dates, campaign type; they add up to 100).
 */
public record ClashSetting(String tenantId, String checkBoundaryType, int windowDays, int flagFromPct,
                           int strongFromPct, int busyAreaCampaigns, int placeWeight, int datesWeight, int typeWeight) {

    public ClashSetting(String tenantId, String checkBoundaryType, int windowDays, int flagFromPct, int strongFromPct,
                        int busyAreaCampaigns) {
        this(tenantId, checkBoundaryType, windowDays, flagFromPct, strongFromPct, busyAreaCampaigns, 40, 30, 30);
    }

    public ClashSetting(String tenantId, String checkBoundaryType, int windowDays) {
        this(tenantId, checkBoundaryType, windowDays, 60, 80, 5);
    }
}
