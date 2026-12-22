package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** The telemetry log: one row per thing that happened. */
@Repository
@RequiredArgsConstructor
public class TelemetryRepository {

    private final JdbcTemplate jdbcTemplate;

    public record EventRow(String tenantId, String event, UUID campaignId, UUID clashId, String sourceSystem,
                           String detailsJson, long time) {
    }

    public void insert(List<EventRow> rows) {
        if (rows.isEmpty()) {
            return;
        }
        jdbcTemplate.batchUpdate(
                "INSERT INTO calendar_telemetry_event (tenant_id, event, campaign_id, clash_id, source_system, details, "
                        + "created_time) VALUES (?, ?, ?, ?, ?, ?::jsonb, ?)",
                rows.stream().map(r -> new Object[]{r.tenantId(), r.event(), r.campaignId(), r.clashId(),
                        r.sourceSystem(), r.detailsJson(), r.time()}).toList());
    }

    /** Number of each event in the period. */
    public Map<String, Long> countByEvent(String tenantId, long from, long to) {
        Map<String, Long> out = new LinkedHashMap<>();
        jdbcTemplate.query("SELECT event, count(*) FROM calendar_telemetry_event "
                        + "WHERE tenant_id = ? AND created_time BETWEEN ? AND ? GROUP BY event ORDER BY event",
                rs -> {
                    out.put(rs.getString(1), rs.getLong(2));
                }, tenantId, from, to);
        return out;
    }

    /** Organisations that added or changed at least one campaign in the period. */
    public long countActiveOrganisations(String tenantId, long from, long to) {
        Long n = jdbcTemplate.queryForObject(
                "SELECT count(DISTINCT lower(c.organisation_name)) FROM calendar_telemetry_event t "
                        + "JOIN calendar_campaign c ON c.id = t.campaign_id "
                        + "WHERE t.tenant_id = ? AND t.created_time BETWEEN ? AND ? "
                        + "AND t.event IN ('CAMPAIGN_ADDED', 'CAMPAIGN_UPDATED') AND c.organisation_name IS NOT NULL",
                Long.class, tenantId, from, to);
        return n == null ? 0 : n;
    }

    /** Different clashes that an owner made a decision on in the period. */
    public long countClashesActedOn(String tenantId, long from, long to) {
        Long n = jdbcTemplate.queryForObject(
                "SELECT count(DISTINCT clash_id) FROM calendar_telemetry_event "
                        + "WHERE tenant_id = ? AND created_time BETWEEN ? AND ? AND event = 'CLASH_ACTED_ON'",
                Long.class, tenantId, from, to);
        return n == null ? 0 : n;
    }

    /** Campaigns now in the calendar (planned, active or completed), per source system. */
    public Map<String, Long> countCampaignsBySource(String tenantId) {
        Map<String, Long> out = new LinkedHashMap<>();
        jdbcTemplate.query("SELECT source_system, count(*) FROM calendar_campaign "
                        + "WHERE COALESCE(country_key, 'default') = ? AND status IN ('PLANNED', 'ACTIVE', 'COMPLETED') "
                        + "GROUP BY source_system ORDER BY source_system",
                rs -> {
                    out.put(rs.getString(1), rs.getLong(2));
                }, tenantId);
        return out;
    }
}
