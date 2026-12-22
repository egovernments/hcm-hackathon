package org.egov.calendar.domain;

import java.util.Locale;

public enum CampaignStatus {
    DRAFT, PLANNED, ACTIVE, COMPLETED, CANCELLED, FAILED;

    /** Statuses whose campaigns take part in other campaigns' clash checks. */
    public static final String[] CHECKED = {PLANNED.name(), ACTIVE.name()};

    /**
     * Maps what HCM Console sends to a calendar status. The action decides first, because the console's final
     * Create sends {@code action: "create"} together with {@code status: "drafted"} (transformUpdateCreateData.js):
     * <ul>
     *   <li>action "draft": DRAFT (a saved draft, private to its owner);</li>
     *   <li>action "create": a real campaign, so "drafted" does not make it a draft; failed, cancelled and
     *       completed still count;</li>
     *   <li>no action (or another one, such as an edit): by status. drafted → DRAFT; creating, created → PLANNED;
     *       failed → FAILED; cancelled → CANCELLED; completed → COMPLETED.</li>
     * </ul>
     * Anything unknown counts as PLANNED.
     */
    public static CampaignStatus fromHcm(String status, String action) {
        String a = action == null ? "" : action.trim().toLowerCase(Locale.ROOT);
        String s = status == null ? "" : status.trim().toLowerCase(Locale.ROOT);
        if (a.equals("draft")) {
            return DRAFT;
        }
        CampaignStatus byStatus = switch (s) {
            case "drafted", "draft" -> DRAFT;
            case "cancelled", "canceled" -> CANCELLED;
            case "failed" -> FAILED;
            case "completed" -> COMPLETED;
            case "active", "started", "ongoing" -> ACTIVE;
            default -> PLANNED;
        };
        if (a.equals("create") && byStatus == DRAFT) {
            return PLANNED;
        }
        return byStatus;
    }
}
