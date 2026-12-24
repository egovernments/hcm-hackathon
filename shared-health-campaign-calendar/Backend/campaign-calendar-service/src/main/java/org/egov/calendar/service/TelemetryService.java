package org.egov.calendar.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.TelemetryRepository;
import org.egov.calendar.repository.TelemetryRepository.EventRow;
import org.egov.calendar.web.models.RequestInfo;
import org.egov.calendar.web.models.TelemetrySummary;
import org.egov.calendar.web.models.TelemetrySummaryRequest;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Plain logged events, kept in the calendar's own database (no outside service). They hold no personal
 * data: no names, emails or user ids.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class TelemetryService {

    public static final String CAMPAIGN_ADDED = "CAMPAIGN_ADDED";
    public static final String CAMPAIGN_UPDATED = "CAMPAIGN_UPDATED";
    public static final String CAMPAIGN_DELETED = "CAMPAIGN_DELETED";
    public static final String CLASH_FLAGGED = "CLASH_FLAGGED";
    public static final String CLASH_CLOSED = "CLASH_CLOSED";
    public static final String CLASH_ACTED_ON = "CLASH_ACTED_ON";
    public static final String CALENDAR_FILE_DOWNLOADED = "CALENDAR_FILE_DOWNLOADED";
    public static final String CALENDAR_FEED_FETCHED = "CALENDAR_FEED_FETCHED";
    public static final String SUBSCRIBED = "SUBSCRIBED";
    public static final String UNSUBSCRIBED = "UNSUBSCRIBED";
    public static final String OWNER_EMAILS_STOPPED = "OWNER_EMAILS_STOPPED";
    public static final String EMAIL_SENT = "EMAIL_SENT";
    public static final String PARTNER_SIGNED_IN = "PARTNER_SIGNED_IN";
    public static final String SETTINGS_CHANGED = "SETTINGS_CHANGED";

    private static final long DEFAULT_PERIOD_MS = 30L * ClashRuleEngine.DAY_MS;

    private final TelemetryRepository repository;
    private final ObjectMapper objectMapper;
    private final org.egov.calendar.config.CalendarProperties properties;

    /** The key events are counted under: the campaign's country, or "default" when it is not known. */
    public static String scope(String countryKey) {
        return org.egov.calendar.repository.ClashRuleRepository.scope(countryKey);
    }

    /** One event that belongs to a larger change: it is saved in the same transaction. */
    public void record(String tenantId, String event, UUID campaignId, UUID clashId, String sourceSystem,
                       Map<String, Object> details) {
        repository.insert(List.of(row(tenantId, event, campaignId, clashId, sourceSystem, details)));
    }

    /** Several events at once, in the caller's transaction. */
    public void recordAll(List<EventRow> rows) {
        repository.insert(rows);
    }

    public EventRow row(String tenantId, String event, UUID campaignId, UUID clashId, String sourceSystem,
                        Map<String, Object> details) {
        return new EventRow(tenantId, event, campaignId, clashId, sourceSystem, json(details), System.currentTimeMillis());
    }

    /** For reads (calendar files): a failure is logged and never stops the reader. */
    public void recordQuietly(String tenantId, String event, UUID campaignId, Map<String, Object> details) {
        try {
            record(tenantId, event, campaignId, null, null, details);
        } catch (RuntimeException e) {
            log.warn("Telemetry event {} not saved: {}", event, e.getMessage());
        }
    }

    public TelemetrySummary summary(RequestInfo requestInfo, TelemetrySummaryRequest request) {
        String scope = request == null ? null
                : SettingsService.countryKey(SettingsService.either(request.getCountry(), request.getTenantId()));
        if (scope == null) {
            throw new CustomException(ErrorCodes.INVALID_COUNTRY, "country is required: a country name such as Nigeria, "
                    + "or \"default\" for campaigns whose country is not known (HCM codes without an area list)");
        }
        long to = request.getToDate() != null ? request.getToDate() : System.currentTimeMillis();
        long from = request.getFromDate() != null ? request.getFromDate() : to - DEFAULT_PERIOD_MS;
        if (to < from) {
            throw new CustomException(ErrorCodes.INVALID_DATES, "toDate must not be before fromDate");
        }
        String tenantId = scope;

        Map<String, Long> events = repository.countByEvent(tenantId, from, to);
        Map<String, Long> bySource = repository.countCampaignsBySource(tenantId);
        long total = bySource.values().stream().mapToLong(Long::longValue).sum();
        long outside = total - bySource.getOrDefault(CampaignMapper.DEFAULT_SOURCE_SYSTEM, 0L);
        Small small = new Small(Math.max(0, properties.getTelemetryMinCount()));

        return TelemetrySummary.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .tenantId(tenantId)
                .country(tenantId)
                .fromDate(from)
                .toDate(to)
                .events(small.map("events", events))
                .activeOrganisations(small.of("activeOrganisations", repository.countActiveOrganisations(tenantId, from, to)))
                .campaignsAdded(small.of("campaignsAdded", events.getOrDefault(CAMPAIGN_ADDED, 0L)))
                .campaignsUpdated(small.of("campaignsUpdated", events.getOrDefault(CAMPAIGN_UPDATED, 0L)))
                .clashesFlagged(small.of("clashesFlagged", events.getOrDefault(CLASH_FLAGGED, 0L)))
                .clashesActedOn(small.of("clashesActedOn", repository.countClashesActedOn(tenantId, from, to)))
                .calendarFileDownloads(small.of("calendarFileDownloads", events.getOrDefault(CALENDAR_FILE_DOWNLOADED, 0L)))
                .calendarFeedFetches(small.of("calendarFeedFetches", events.getOrDefault(CALENDAR_FEED_FETCHED, 0L)))
                .subscriptionsConfirmed(small.of("subscriptionsConfirmed", events.getOrDefault(SUBSCRIBED, 0L)))
                .unsubscribes(small.of("unsubscribes", events.getOrDefault(UNSUBSCRIBED, 0L)))
                .emailsSent(small.of("emailsSent", events.getOrDefault(EMAIL_SENT, 0L)))
                .campaignsInCalendarBySource(small.map("campaignsInCalendarBySource", bySource))
                // the share would give away a small count of campaigns from outside HCM (or from HCM)
                .shareFromOutsideHcm(total == 0 ? Double.valueOf(0.0)
                        : small.isSmall(outside) || small.isSmall(total - outside) ? small.hide("shareFromOutsideHcm")
                        : Double.valueOf(Math.round(outside * 1000.0 / total) / 1000.0))
                .smallCountsBelow(small.below() > 0 ? small.below() : null)
                .suppressed(small.suppressed().isEmpty() ? null : small.suppressed())
                .build();
    }

    /**
     * Responsible data use: a count from 1 up to {@code below} is left out and named in {@code suppressed}, so a
     * small number cannot point to one organisation or person. Zero is shown: it points to nobody.
     */
    static final class Small {
        private final int below;
        private final List<String> suppressed = new java.util.ArrayList<>();

        Small(int below) {
            this.below = below;
        }

        int below() {
            return below;
        }

        List<String> suppressed() {
            return suppressed;
        }

        boolean isSmall(long n) {
            return n > 0 && n < below;
        }

        <T> T hide(String name) {
            suppressed.add(name);
            return null;
        }

        Long of(String name, long n) {
            return isSmall(n) ? hide(name) : Long.valueOf(n);
        }

        Map<String, Long> map(String name, Map<String, Long> counts) {
            Map<String, Long> out = new LinkedHashMap<>();
            counts.forEach((k, v) -> {
                if (v != null && isSmall(v)) {
                    suppressed.add(name + "." + k);
                } else {
                    out.put(k, v);
                }
            });
            return out;
        }
    }

    private String json(Map<String, Object> details) {
        if (details == null || details.isEmpty()) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(new LinkedHashMap<>(details));
        } catch (JsonProcessingException e) {
            return null;
        }
    }
}
