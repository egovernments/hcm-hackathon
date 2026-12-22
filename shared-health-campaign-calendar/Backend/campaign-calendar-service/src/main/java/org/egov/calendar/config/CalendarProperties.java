package org.egov.calendar.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.ArrayList;
import java.util.List;

/**
 * Settings under the {@code calendar.*} prefix. Per-tenant clash settings live in the
 * {@code calendar_clash_setting} table; the values here are only the fallback.
 */
@Data
@ConfigurationProperties(prefix = "calendar")
public class CalendarProperties {

    private Clash clash = new Clash();
    private Ai ai = new Ai();
    private Cors cors = new Cors();

    /**
     * Time zone used to turn epoch dates into calendar days: campaign dates are stored and compared as whole
     * days in it, and it is used in calendar files and AI prompts. Set it to the zone HCM Console users work in.
     */
    private String timezone = "UTC";

    private Feed feed = new Feed();

    /**
     * Shared key that settings changes must send in the X-Admin-Key header, until login exists.
     * Empty means settings cannot be changed through the API at all.
     */
    private String adminKey;

    /** Calendar files (.ics). Days are worked out in {@link #timezone}. */
    @Data
    public static class Feed {
        /** How often calendar apps are asked to fetch a feed again, in hours (apps may ignore it). */
        private int refreshHours = 6;
        /** Campaigns that ended longer ago than this are left out of area feeds. */
        private int pastDays = 180;
        /** Most campaigns in one area feed. */
        private int maxCampaigns = 1000;
        /** Most area codes listed in one entry's description. */
        private int maxAreasInDescription = 10;
    }

    @Data
    public static class Clash {
        /** Boundary type compared when a tenant has no row in calendar_clash_setting. */
        private String defaultCheckBoundaryType = "District";
        /** Days between two combinable campaigns that still count as "can combine". */
        private int defaultWindowDays = 14;
        /** Upper limit on boundaries accepted in one request. */
        private int maxBoundaries = 20000;
        /** Upper limit on other campaigns compared in one check. */
        private int maxCandidates = 500;
        /** Shared boundary codes listed per result; the full count is always returned. */
        private int maxSharedBoundariesInResponse = 50;
    }

    @Data
    public static class Ai {
        private boolean enabled = false;
        private String apiKey;
        private String model = "claude-sonnet-5-5";
        private long maxTokens = 2000;
        private int timeoutSeconds = 30;
        private int maxRetries = 1;
        /** Results explained per request; the rest are returned with aiStatus SKIPPED. */
        private int maxExplanationsPerRequest = 5;
        private int threadPoolSize = 4;
    }

    @Data
    public static class Cors {
        private List<String> allowedOrigins = new ArrayList<>(List.of("*"));
    }
}
