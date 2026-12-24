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
    private Mdms mdms = new Mdms();
    private Cors cors = new Cors();

    /**
     * Time zone used to turn epoch dates into calendar days: campaign dates are stored and compared as whole
     * days in it, and it is used in calendar files and AI prompts. Set it to the zone HCM Console users work in.
     */
    private String timezone = "UTC";

    /**
     * Usage numbers from 1 up to this count are not shown (suppressed), so a small number cannot point to one
     * organisation or person. 0 shows every number.
     */
    private int telemetryMinCount = 5;

    private Feed feed = new Feed();

    private Mail mail = new Mail();

    private Auth auth = new Auth();

    private Connectors connectors = new Connectors();

    private Osm osm = new Osm();

    /**
     * The countries the calendar shows (GET /v1/areas with no parent) and loads from OpenStreetMap at start when they
     * have no places yet: names (india, nigeria) or ISO codes (IN, NG). Empty: every country in the area list.
     */
    private List<String> countries = new ArrayList<>();

    /** Fetching a country's area list from OpenStreetMap (Overpass API), once per country. */
    @Data
    public static class Osm {
        /** The Overpass API address. Only this address is ever called. */
        private String overpassUrl = "https://overpass-api.de/api/interpreter";
        /** Seconds to wait for Overpass. */
        private int timeoutSeconds = 180;
        /** The largest answer read, in megabytes. */
        private int maxResponseMb = 50;
        /** Seconds to wait before asking a busy server again (doubled on the third try). */
        private int retryWaitSeconds = 5;
        /** Load the countries in calendar.countries from OpenStreetMap at start, when they have no places yet. */
        private boolean loadOnStartup = true;
        /**
         * OSM admin levels to load per country (ISO code), with the country's own level names: IN=4:State,5:LGA.
         * Not listed: 4:Province,6:District.
         */
        private java.util.Map<String, String> levels = new java.util.LinkedHashMap<>();
    }

    /**
     * Shared key that settings changes must send in the X-Admin-Key header, until login exists.
     * Empty means settings cannot be changed through the API at all.
     */
    private String adminKey;

    /**
     * Reading campaigns from a partner's own platform (DHIS2). The partner's sign-in to that platform is used for
     * one request and never stored.
     */
    @Data
    public static class Connectors {
        /** Off: the connector endpoints answer 404 CONNECTOR_DISABLED. */
        private boolean enabled = true;
        /** Allow http:// addresses (only for a DHIS2 on the same network in testing). Default: https only. */
        private boolean allowHttp = false;
        /** Allow addresses on a private network or this machine (only for testing). */
        private boolean allowPrivateAddresses = false;
        /** When not empty, only these host names may be connected to. */
        private List<String> allowedHosts = new ArrayList<>();
        /** Seconds to wait for the platform, for each call. */
        private int timeoutSeconds = 30;
        /** The largest answer read from the platform, in megabytes. */
        private int maxResponseMb = 20;
        /** The most programs looked at or published in one request. */
        private int maxPrograms = 100;
        /** The DHIS2 organisation unit level a program's places are rolled up to (2 = district in most countries). */
        private int dhis2AreaLevel = 2;
    }

    /** Google sign-in for external partners. HCM / DIGIT calls need no sign-in. */
    @Data
    public static class Auth {
        /** OAuth client ids of the partner app (Google Cloud Console). Empty: Google sign-in is off. */
        private List<String> googleClientIds = new ArrayList<>();
        /** Google's public keys for checking its tokens. */
        private String googleJwksUrl = "https://www.googleapis.com/oauth2/v3/certs";
        /** Who may have issued a Google token. */
        private List<String> googleIssuers = new ArrayList<>(List.of("https://accounts.google.com", "accounts.google.com"));
        /** Secret for the calendar's own sign-in token (at least 32 characters). Empty: a random one per start. */
        private String tokenSecret;
        /** How long the calendar's sign-in token works. */
        private int tokenHours = 12;
    }

    /** Email over SMTP. The SMTP server itself is set with spring.mail.* (MAIL_HOST, MAIL_PORT, ...). */
    @Data
    public static class Mail {
        /** Off: emails are still written down (status SKIPPED) so nothing is sent later by surprise. */
        private boolean enabled = false;
        /** The From address. */
        private String from = "calendar@localhost";
        /** Where this service is reached from a reader's mail app, for links in emails. */
        private String publicBaseUrl = "http://localhost:8080/campaign-calendar";
        /** Secret for links in emails (unsubscribe, stop owner emails). Empty: a random one per start. */
        private String tokenSecret;
        /** The reminder goes this many days before the earlier start date. */
        private int reminderDaysBefore = 7;
        /** A sign-up confirmation link works this many hours. */
        private int verifyHours = 48;
        /** Tries before an email is marked FAILED. */
        private int maxAttempts = 5;
        /** Emails sent per run of the sender. */
        private int batchSize = 50;
        /** Sent and failed emails are deleted after this many days. */
        private int keepDays = 30;
        /** Most flags listed in one email (rule 10: up to 3, strongest first). */
        private int maxFlagsPerEmail = 3;
        /** Most confirmation emails to one address per day. */
        private int maxVerifyEmailsPerDay = 5;
        /** Most messages one partner can send to other campaigns' owners per day. */
        private int maxMessagesPerDay = 10;
    }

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

    /** The calendar's master lists, kept the DIGIT MDMS way in its own database (calendar_mdms_data). */
    @Data
    public static class Mdms {
        private String tenantId = "kb";
        private String moduleName = "campaign-calendar";
    }

    @Data
    public static class Ai {
        private boolean enabled = false;
        private String apiKey;
        private String model = "claude-sonnet-5-5";
        private int timeoutSeconds = 30;
        private int maxRetries = 1;
    }

    @Data
    public static class Cors {
        private List<String> allowedOrigins = new ArrayList<>(List.of("*"));
    }
}
