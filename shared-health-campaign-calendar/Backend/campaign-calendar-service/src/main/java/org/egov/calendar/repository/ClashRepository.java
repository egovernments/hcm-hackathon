package org.egov.calendar.repository;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashStatus;
import org.egov.calendar.web.models.ClashHistoryEntry;
import org.egov.calendar.web.models.ClashSearchCriteria;
import org.egov.calendar.web.models.ClashType;
import org.egov.calendar.web.models.MatchDetail;
import org.egov.calendar.web.models.OtherCampaign;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Saved clashes and their history. */
@Repository
public class ClashRepository {

    private final JdbcTemplate jdbcTemplate;
    private final ZoneId zone;

    public ClashRepository(JdbcTemplate jdbcTemplate, CalendarProperties properties) {
        this.jdbcTemplate = jdbcTemplate;
        this.zone = zoneOf(properties.getTimezone());
    }

    static ZoneId zoneOf(String timezone) {
        try {
            return ZoneId.of(timezone == null || timezone.isBlank() ? "UTC" : timezone.trim());
        } catch (java.time.DateTimeException e) {
            return ZoneId.of("UTC");
        }
    }

    /** The first moment of today in the calendar's time zone, in epoch milliseconds. */
    private long todayStart() {
        return java.time.LocalDate.now(zone).atStartOfDay(zone).toInstant().toEpochMilli();
    }

    /**
     * A flag's status as read: an open one whose campaign is over (its last day before today in the calendar's time
     * zone, or marked completed) reads as ENDED, so no timed job has to close it. The same test closes it for good
     * at the campaign's next save ({@link #resolveOthers}). Today is worked out here and written as a number, so the
     * database never has to know the time zone.
     */
    static String effectiveStatus(long todayStart) {
        return "(CASE WHEN c.status NOT IN ('RESOLVED', 'ENDED') AND (a.end_date < " + todayStart + " OR b.end_date < "
                + todayStart + " OR a.status = 'COMPLETED' OR b.status = 'COMPLETED') THEN 'ENDED' ELSE c.status END)";
    }

    /** The flag's status as read now. */
    private String status() {
        return effectiveStatus(todayStart());
    }

    private static String select(String status) {
        return "SELECT c.*, " + status + " effective_status, " + SELECT_REST;
    }

    /** A saved clash row. */
    public record ClashRecord(
            UUID id, String tenantId, UUID lowId, UUID highId, ClashType type, ClashStatus status,
            List<String> sharedBoundaries, int sharedBoundaryCount,
            Long overlapStart, Long overlapEnd, Integer overlapDays, Integer gapDays,
            String reason, String reasonCode, Map<String, Object> reasonParams,
            Integer matchScore, String strength, MatchDetail scoreDetail,
            UUID proposedByCampaignId, String resolutionNote,
            long createdTime, long lastModifiedTime, Long resolvedTime,
            OtherCampaign low, OtherCampaign high) {

        public UUID otherSide(UUID campaignId) {
            return lowId.equals(campaignId) ? highId : lowId;
        }
    }

    /** What the rules found for one pair, ready to save. */
    public record FoundClash(
            String tenantId, UUID lowId, UUID highId, ClashType type,
            List<String> sharedBoundaries, Long overlapStart, Long overlapEnd, Integer overlapDays,
            Integer gapDays, String reason, String reasonCode, Map<String, Object> reasonParams,
            Integer matchScore, String strength, MatchDetail scoreDetail) {
    }

    public record HistoryRow(UUID clashId, String action, UUID actingCampaignId, String actedBy, String note,
                             ClashStatus fromStatus, ClashStatus toStatus, long time) {
    }

    private static final String SELECT_REST = "a.external_id a_external_id, a.campaign_number a_campaign_number, a.source_system a_source_system, "
            + "a.name a_name, a.project_type a_project_type, a.organisation_name a_organisation_name, "
            + "a.status a_status, a.start_date a_start_date, a.end_date a_end_date, "
            + "b.external_id b_external_id, b.campaign_number b_campaign_number, b.source_system b_source_system, "
            + "b.name b_name, b.project_type b_project_type, b.organisation_name b_organisation_name, "
            + "b.status b_status, b.start_date b_start_date, b.end_date b_end_date "
            + "FROM calendar_clash c "
            + "JOIN calendar_campaign a ON a.id = c.campaign_low_id "
            + "JOIN calendar_campaign b ON b.id = c.campaign_high_id ";

    /** All saved clashes of one campaign, locked until the end of the transaction. */
    public List<ClashRecord> lockForCampaign(UUID campaignId) {
        return jdbcTemplate.query(select(status()) + "WHERE c.campaign_low_id = ? OR c.campaign_high_id = ? FOR UPDATE OF c",
                CLASH, campaignId, campaignId);
    }

    /** All saved clashes of one campaign, without locking. */
    public List<ClashRecord> findForCampaign(UUID campaignId) {
        return jdbcTemplate.query(select(status()) + "WHERE c.campaign_low_id = ? OR c.campaign_high_id = ?",
                CLASH, campaignId, campaignId);
    }

    /** Clashes of these campaigns that are not closed. */
    public List<ClashRecord> findOpenForCampaigns(List<UUID> campaignIds) {
        if (campaignIds.isEmpty()) {
            return List.of();
        }
        SqlArray ids = new SqlArray("uuid", campaignIds.toArray());
        String status = status();
        return jdbcTemplate.query(select(status) + "WHERE (c.campaign_low_id = ANY(?) OR c.campaign_high_id = ANY(?)) "
                        + "AND " + status + " NOT IN ('RESOLVED', 'ENDED') ORDER BY c.id",
                SqlArray.binder(List.of(ids, ids)), CLASH);
    }

    public List<ClashRecord> findByIds(List<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbcTemplate.query(select(status()) + "WHERE c.id = ANY(?) ORDER BY c.match_score DESC NULLS LAST, c.id",
                SqlArray.binder(List.of(new SqlArray("uuid", ids.toArray()))), CLASH);
    }

    /** Flags that are not closed and whose earlier campaign starts between two times (for reminders). */
    public List<ClashRecord> findOpenStartingBetween(long from, long to) {
        String status = status();
        return jdbcTemplate.query(select(status) + "WHERE " + status + " NOT IN ('RESOLVED', 'ENDED') AND LEAST(a.start_date, b.start_date) BETWEEN ? AND ? "
                + "AND a.status IN ('PLANNED', 'ACTIVE') AND b.status IN ('PLANNED', 'ACTIVE') "
                + "ORDER BY c.match_score DESC NULLS LAST, c.id", CLASH, from, to);
    }

    public ClashRecord lockById(UUID id) {
        List<ClashRecord> rows = jdbcTemplate.query(select(status()) + "WHERE c.id = ? FOR UPDATE OF c", CLASH, id);
        return rows.isEmpty() ? null : rows.get(0);
    }

    public ClashRecord findById(UUID id) {
        List<ClashRecord> rows = jdbcTemplate.query(select(status()) + "WHERE c.id = ?", CLASH, id);
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Saves what the rules found for a pair. A new pair starts OPEN. For a known pair the details are
     * refreshed; it goes back to OPEN (and loses any waiting suggestion) when it had been closed or when
     * the kind of clash changed. Otherwise the owners' decision stays.
     */
    /** The saved clash id, and whether this call created the row (false when it already existed). */
    public record Saved(UUID id, boolean created) {
    }

    public Saved save(FoundClash f, long now) {
        List<Object> args = new ArrayList<>();
        args.add(UUID.randomUUID());
        args.add(f.tenantId());
        args.add(f.lowId());
        args.add(f.highId());
        args.add(f.type().name());
        args.add(SqlArray.ofText(f.sharedBoundaries()));
        args.add(f.sharedBoundaries().size());
        args.add(f.overlapStart());
        args.add(f.overlapEnd());
        args.add(f.overlapDays());
        args.add(f.gapDays());
        args.add(f.reason());
        args.add(now);
        args.add(now);
        args.add(f.reasonCode());
        args.add(json(f.reasonParams()));
        args.add(f.matchScore());
        args.add(f.strength());
        args.add(detailJson(f.scoreDetail()));
        List<Saved> ids = jdbcTemplate.query(
                "INSERT INTO calendar_clash (id, tenant_id, campaign_low_id, campaign_high_id, type, status, "
                        + "shared_boundaries, shared_boundary_count, overlap_start, overlap_end, overlap_days, gap_days, "
                        + "reason, created_time, last_modified_time, reason_code, reason_params, match_score, strength, "
                        + "score_detail) "
                        + "VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?::jsonb) "
                        + "ON CONFLICT (campaign_low_id, campaign_high_id) DO UPDATE SET "
                        + "status = CASE WHEN calendar_clash.status IN ('RESOLVED', 'ENDED') OR calendar_clash.type <> EXCLUDED.type "
                        + "  THEN 'OPEN' ELSE calendar_clash.status END, "
                        + "proposed_by_campaign_id = CASE WHEN calendar_clash.status IN ('RESOLVED', 'ENDED') "
                        + "  OR calendar_clash.type <> EXCLUDED.type THEN NULL ELSE calendar_clash.proposed_by_campaign_id END, "
                        + "type = EXCLUDED.type, shared_boundaries = EXCLUDED.shared_boundaries, "
                        + "shared_boundary_count = EXCLUDED.shared_boundary_count, overlap_start = EXCLUDED.overlap_start, "
                        + "overlap_end = EXCLUDED.overlap_end, overlap_days = EXCLUDED.overlap_days, "
                        + "gap_days = EXCLUDED.gap_days, reason = EXCLUDED.reason, "
                        + "reason_code = EXCLUDED.reason_code, reason_params = EXCLUDED.reason_params, "
                        + "match_score = EXCLUDED.match_score, strength = EXCLUDED.strength, "
                        + "score_detail = EXCLUDED.score_detail, tenant_id = EXCLUDED.tenant_id, "
                        + "resolution_note = NULL, resolved_time = NULL, last_modified_time = EXCLUDED.last_modified_time "
                        + "RETURNING id, (xmax = 0) AS created",
                SqlArray.binder(args),
                (rs, i) -> new Saved(rs.getObject(1, UUID.class), rs.getBoolean(2)));
        return ids.get(0);
    }

    /** A flag that was closed: ENDED when one of its campaigns is over, else RESOLVED. */
    public record Closed(UUID id, ClashStatus status) {
    }

    /**
     * Closes the campaign's flags that are not in keepIds. A flag whose campaigns include one that is over (its last
     * day before {@code endedBefore}, or marked completed) becomes ENDED, the others RESOLVED with {@code note}.
     */
    public List<Closed> resolveOthers(UUID campaignId, List<UUID> keepIds, String note, long now, long endedBefore) {
        String ended = "EXISTS (SELECT 1 FROM calendar_campaign x WHERE x.id IN (calendar_clash.campaign_low_id, "
                + "calendar_clash.campaign_high_id) AND (x.end_date < ? OR x.status = 'COMPLETED'))";
        List<Object> args = new ArrayList<>(List.of(endedBefore, endedBefore, ENDED_NOTE, note, now, now, campaignId, campaignId));
        args.add(new SqlArray("uuid", keepIds.toArray()));
        return jdbcTemplate.query(
                "UPDATE calendar_clash SET status = CASE WHEN " + ended + " THEN 'ENDED' ELSE 'RESOLVED' END, "
                        + "resolution_note = CASE WHEN " + ended + " THEN ? ELSE ? END, "
                        + "proposed_by_campaign_id = NULL, resolved_time = ?, last_modified_time = ? "
                        + "WHERE (campaign_low_id = ? OR campaign_high_id = ?) AND status NOT IN ('RESOLVED', 'ENDED') "
                        + "AND NOT (id = ANY(?)) RETURNING id, status",
                SqlArray.binder(args),
                (rs, i) -> new Closed(rs.getObject(1, UUID.class), ClashStatus.valueOf(rs.getString(2))));
    }

    public static final String ENDED_NOTE = "One of the two campaigns has ended.";

    public void updateDecision(UUID id, ClashStatus status, UUID proposedBy, long now) {
        jdbcTemplate.update("UPDATE calendar_clash SET status = ?, proposed_by_campaign_id = ?, last_modified_time = ? "
                + "WHERE id = ?", status.name(), proposedBy, now, id);
    }

    public void addHistory(List<HistoryRow> rows) {
        if (rows.isEmpty()) {
            return;
        }
        jdbcTemplate.batchUpdate(
                "INSERT INTO calendar_clash_history (clash_id, action, acting_campaign_id, acted_by, note, "
                        + "from_status, to_status, created_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                rows.stream().map(h -> new Object[]{h.clashId(), h.action(), h.actingCampaignId(), h.actedBy(),
                        h.note(), h.fromStatus() == null ? null : h.fromStatus().name(), h.toStatus().name(),
                        h.time()}).toList());
    }

    public Map<UUID, List<ClashHistoryEntry>> findHistory(List<UUID> clashIds) {
        Map<UUID, List<ClashHistoryEntry>> out = new HashMap<>();
        if (clashIds.isEmpty()) {
            return out;
        }
        jdbcTemplate.query(
                "SELECT clash_id, action, acting_campaign_id, acted_by, note, from_status, to_status, created_time "
                        + "FROM calendar_clash_history WHERE clash_id = ANY(?) ORDER BY clash_id, id",
                SqlArray.binder(List.of(new SqlArray("uuid", clashIds.toArray()))),
                rs -> {
                    UUID acting = rs.getObject("acting_campaign_id", UUID.class);
                    String from = rs.getString("from_status");
                    out.computeIfAbsent(rs.getObject("clash_id", UUID.class), k -> new ArrayList<>())
                            .add(ClashHistoryEntry.builder()
                                    .action(rs.getString("action"))
                                    .actingCampaignId(acting == null ? null : acting.toString())
                                    // who decided is kept but not shown while there is no login
                                    .actedBy("system".equals(rs.getString("acted_by")) ? "system" : null)
                                    .note(rs.getString("note"))
                                    .fromStatus(from == null ? null : ClashStatus.valueOf(from))
                                    .toStatus(ClashStatus.valueOf(rs.getString("to_status")))
                                    .time(rs.getLong("created_time"))
                                    .build());
                });
        return out;
    }

    public List<ClashRecord> search(ClashSearchCriteria criteria, int limit, int offset) {
        List<Object> args = new ArrayList<>();
        String status = status();
        String where = buildWhere(criteria, args, status);
        args.add(limit);
        args.add(offset);
        return jdbcTemplate.query(select(status) + where
                        + " ORDER BY CASE " + status + " WHEN 'COMBINE_PROPOSED' THEN 0 WHEN 'OPEN' THEN 1 "
                        + "WHEN 'CONFIRMED_CLASH' THEN 2 WHEN 'COMBINED' THEN 3 ELSE 4 END, "
                        + "c.match_score DESC NULLS LAST, "
                        + "COALESCE(c.overlap_start, LEAST(a.start_date, b.start_date)), c.id "
                        + "LIMIT ? OFFSET ?",
                SqlArray.binder(args), CLASH);
    }

    public long count(ClashSearchCriteria criteria) {
        List<Object> args = new ArrayList<>();
        String sql = "SELECT count(*) FROM calendar_clash c "
                + "JOIN calendar_campaign a ON a.id = c.campaign_low_id "
                + "JOIN calendar_campaign b ON b.id = c.campaign_high_id " + buildWhere(criteria, args, status());
        List<Long> rows = jdbcTemplate.query(sql, SqlArray.binder(args), (rs, i) -> rs.getLong(1));
        return rows.isEmpty() ? 0 : rows.get(0);
    }

    private static String buildWhere(ClashSearchCriteria s, List<Object> args, String status) {
        StringBuilder where = new StringBuilder("WHERE TRUE");
        if (s.getCountry() != null && !s.getCountry().isBlank()) {
            // a flag belongs to the country of its campaigns ("default" when only HCM codes are known)
            where.append(" AND COALESCE(c.tenant_id, 'default') = ?");
            args.add(s.getCountry().trim());
        }
        if (s.getTenantId() != null && !s.getTenantId().isBlank()) {
            where.append(" AND (a.tenant_id = ? OR b.tenant_id = ?)");
            args.add(s.getTenantId().trim());
            args.add(s.getTenantId().trim());
        }
        if (notEmpty(s.getClashIds())) {
            where.append(" AND c.id::text = ANY(?)");
            args.add(SqlArray.ofText(s.getClashIds()));
        }
        if (notEmpty(s.getCampaignIds())) {
            where.append(" AND (a.id::text = ANY(?) OR a.external_id = ANY(?) OR b.id::text = ANY(?) OR b.external_id = ANY(?))");
            SqlArray ids = SqlArray.ofText(s.getCampaignIds());
            args.addAll(List.of(ids, ids, ids, ids));
        }
        if (notEmpty(s.getStatuses())) {
            where.append(" AND ").append(status).append(" = ANY(?)");
            args.add(SqlArray.ofText(s.getStatuses().stream().map(Enum::name).toList()));
        }
        if (notEmpty(s.getTypes())) {
            where.append(" AND c.type = ANY(?)");
            args.add(SqlArray.ofText(s.getTypes().stream().map(Enum::name).toList()));
        }
        if (notEmpty(s.getBoundaryCodes())) {
            where.append(" AND c.shared_boundaries && ?");
            args.add(SqlArray.ofText(s.getBoundaryCodes()));
        }
        return where.toString();
    }

    private static boolean notEmpty(List<?> list) {
        return list != null && !list.isEmpty();
    }

    private static final RowMapper<ClashRecord> CLASH = (rs, i) -> new ClashRecord(
            rs.getObject("id", UUID.class),
            rs.getString("tenant_id"),
            rs.getObject("campaign_low_id", UUID.class),
            rs.getObject("campaign_high_id", UUID.class),
            ClashType.valueOf(rs.getString("type")),
            ClashStatus.valueOf(rs.getString("effective_status")),
            textArray(rs.getArray("shared_boundaries")),
            rs.getInt("shared_boundary_count"),
            nullableLong(rs, "overlap_start"),
            nullableLong(rs, "overlap_end"),
            nullableInt(rs, "overlap_days"),
            nullableInt(rs, "gap_days"),
            rs.getString("reason"),
            rs.getString("reason_code"),
            map(rs.getString("reason_params")),
            nullableInt(rs, "match_score"),
            rs.getString("strength"),
            detail(rs.getString("score_detail")),
            rs.getObject("proposed_by_campaign_id", UUID.class),
            rs.getString("resolution_note"),
            rs.getLong("created_time"),
            rs.getLong("last_modified_time"),
            nullableLong(rs, "resolved_time"),
            side(rs, "a_", rs.getObject("campaign_low_id", UUID.class)),
            side(rs, "b_", rs.getObject("campaign_high_id", UUID.class)));

    private static OtherCampaign side(ResultSet rs, String p, UUID id) throws SQLException {
        return OtherCampaign.builder()
                .id(id.toString())
                .externalId(rs.getString(p + "external_id"))
                .campaignNumber(rs.getString(p + "campaign_number"))
                .sourceSystem(rs.getString(p + "source_system"))
                .campaignName(rs.getString(p + "name"))
                .projectType(rs.getString(p + "project_type"))
                .organisationName(org.egov.calendar.domain.StoredCampaign.runBy(rs.getString(p + "organisation_name"),
                        rs.getString(p + "source_system"), rs.getString(p + "external_id")))
                .status(rs.getString(p + "status"))
                .startDate(rs.getLong(p + "start_date"))
                .endDate(rs.getLong(p + "end_date"))
                .build();
    }

    private static Long nullableLong(ResultSet rs, String col) throws SQLException {
        long v = rs.getLong(col);
        return rs.wasNull() ? null : v;
    }

    private static Integer nullableInt(ResultSet rs, String col) throws SQLException {
        int v = rs.getInt(col);
        return rs.wasNull() ? null : v;
    }

    private static final com.fasterxml.jackson.databind.ObjectMapper JSON = new com.fasterxml.jackson.databind.ObjectMapper()
            .setSerializationInclusion(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
            .configure(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);

    private static String json(Map<String, Object> value) {
        if (value == null) {
            return null;
        }
        try {
            return JSON.writeValueAsString(value);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            return null;
        }
    }

    private static String detailJson(MatchDetail d) {
        if (d == null) {
            return null;
        }
        try {
            return JSON.writeValueAsString(d);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            return null;
        }
    }

    private static MatchDetail detail(String json) {
        if (json == null) {
            return null;
        }
        try {
            return JSON.readValue(json, MatchDetail.class);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(String json) {
        if (json == null) {
            return null;
        }
        try {
            return JSON.readValue(json, java.util.LinkedHashMap.class);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            return null;
        }
    }

    private static List<String> textArray(Array array) throws SQLException {
        if (array == null) {
            return Collections.emptyList();
        }
        return Arrays.stream((Object[]) array.getArray()).map(String::valueOf).toList();
    }
}
