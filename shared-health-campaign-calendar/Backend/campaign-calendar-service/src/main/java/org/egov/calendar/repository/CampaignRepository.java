package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.CampaignStatus;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.service.match.PlaceResolver.Listed;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Campaigns of the shared calendar. A campaign is identified by its source system and its own id there (HCM
 * campaign ids are random UUIDs); tenant and cluster play no part in comparing or finding campaigns.
 */
@Repository
@RequiredArgsConstructor
public class CampaignRepository {

    private static final String COLUMNS = "c.id, c.tenant_id, c.source_system, c.external_id, c.campaign_number, "
            + "c.name, c.project_type, c.organisation_name, c.hierarchy_type, c.status, c.start_date, c.end_date, "
            + "c.created_time, c.last_modified_time, c.tags, c.plan_url, c.campaign_type, c.owner_stage, c.series_id, "
            + "c.country_key, c.owner_email, c.owner_email_optout, c.created_by, c.last_modified_by";

    private static final int BATCH = 1000;

    private final JdbcTemplate jdbcTemplate;

    /** What a check needs to find the campaigns that may meet the checked one. */
    public record CandidateQuery(List<String> indexKeys, long rangeStart, long rangeEnd, long endsOnOrAfter,
                                 String excludeSourceSystem, String excludeExternalId, int limit) {
    }

    /**
     * Planned or active campaigns that share at least one place at the check level, run between rangeStart and
     * rangeEnd and have not ended before endsOnOrAfter. Any tenant, cluster or partner.
     */
    public List<StoredCampaign> findCandidates(CandidateQuery q) {
        if (q.indexKeys().isEmpty()) {
            return List.of();
        }
        String sql = "SELECT " + COLUMNS + ", 0 AS boundary_count, "
                + "array_agg(i.index_key ORDER BY i.index_key) AS shared_codes "
                + "FROM calendar_campaign c "
                + "JOIN calendar_campaign_index i ON i.campaign_id = c.id "
                + "WHERE i.index_key = ANY(?) "
                + "AND c.status = ANY(?) "
                + "AND c.start_date <= ? AND c.end_date >= ? AND c.end_date >= ? "
                + "AND NOT (c.source_system = ? AND c.external_id = ?) "
                + "GROUP BY c.id "
                + "ORDER BY c.start_date, c.id "
                + "LIMIT ?";
        List<Object> args = List.of(
                SqlArray.ofText(q.indexKeys()),
                new SqlArray("text", CampaignStatus.CHECKED),
                q.rangeEnd(),
                q.rangeStart(),
                q.endsOnOrAfter(),
                q.excludeSourceSystem() == null ? "" : q.excludeSourceSystem(),
                q.excludeExternalId() == null ? "" : q.excludeExternalId(),
                q.limit());
        return jdbcTemplate.query(sql, SqlArray.binder(args), CAMPAIGN_WITH_SHARED_CODES);
    }

    /** One busy place in one month: the campaigns running there (not counting the checked one). */
    public record BusyArea(String indexKey, List<String> campaignNames) {
    }

    /**
     * Places (check-level keys) where at least {@code atLeast} other planned or active campaigns run some time
     * between monthStart and monthEnd.
     */
    public List<BusyArea> findBusyAreas(List<String> indexKeys, long monthStart, long monthEnd,
                                        String excludeSourceSystem, String excludeExternalId, int atLeast) {
        if (indexKeys.isEmpty()) {
            return List.of();
        }
        // a campaign whose only area is the country counts in every area of that country (rules, "Not checked")
        String sql = "SELECT k.key, array_agg(c.name ORDER BY c.start_date, c.id) AS names "
                + "FROM unnest(?) AS k(key) "
                + "JOIN calendar_campaign_index i ON i.index_key = k.key "
                + "  OR (k.key NOT LIKE 'code:%' AND i.index_key = 'country:' || split_part(k.key, '/', 1)) "
                + "JOIN calendar_campaign c ON c.id = i.campaign_id "
                + "WHERE c.status = ANY(?) AND c.start_date <= ? AND c.end_date >= ? "
                + "AND NOT (c.source_system = ? AND c.external_id = ?) "
                + "GROUP BY k.key HAVING count(DISTINCT c.id) >= ? ORDER BY k.key";
        List<Object> args = List.of(SqlArray.ofText(indexKeys), new SqlArray("text", CampaignStatus.CHECKED),
                monthEnd, monthStart,
                excludeSourceSystem == null ? "" : excludeSourceSystem,
                excludeExternalId == null ? "" : excludeExternalId, Math.max(1, atLeast));
        return jdbcTemplate.query(sql, SqlArray.binder(args),
                (rs, i) -> new BusyArea(rs.getString(1), textArray(rs.getArray(2))));
    }

    /** Whether any campaign lists this HCM code. */
    public boolean boundaryCodeExists(String code) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM calendar_campaign_boundary WHERE boundary_code = ?)", Boolean.class, code));
    }

    /** The campaign's type, after the type list changed. */
    public void setCampaignType(UUID campaignId, String campaignType) {
        jdbcTemplate.update("UPDATE calendar_campaign SET campaign_type = ? WHERE id = ?", campaignType, campaignId);
    }

    /** The owner asked to stop emails about this campaign. */
    public void stopOwnerEmails(UUID campaignId) {
        jdbcTemplate.update("UPDATE calendar_campaign SET owner_email_optout = TRUE WHERE id = ?", campaignId);
    }

    /** Makes saves wait for each other until the end of the transaction, so two campaigns saved together meet. */
    public void lockForSave() {
        jdbcTemplate.query("SELECT pg_advisory_xact_lock(hashtext(?))", rs -> {
        }, "campaign-calendar-save");
    }

    /**
     * Inserts the campaign or replaces it (same source system and id). Returns its id.
     *
     * @param ownerEmailGiven false keeps the saved owner email (the request did not mention it)
     */
    @Transactional
    public UUID upsert(StoredCampaign c, String additionalDetailsJson, List<String[]> boundaries, boolean ownerEmailGiven) {
        UUID id = jdbcTemplate.queryForObject(
                "INSERT INTO calendar_campaign (id, tenant_id, source_system, external_id, campaign_number, name, "
                        + "project_type, organisation_name, hierarchy_type, status, start_date, end_date, "
                        + "additional_details, created_time, last_modified_time, tags, plan_url, campaign_type, "
                        + "owner_stage, series_id, country_key, owner_email, created_by, last_modified_by) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, "
                        + "ARRAY(SELECT jsonb_array_elements_text(?::jsonb)), ?, ?, ?, ?, ?, ?, ?, ?) "
                        + "ON CONFLICT (source_system, external_id) DO UPDATE SET "
                        + "tenant_id = EXCLUDED.tenant_id, "
                        + "campaign_number = EXCLUDED.campaign_number, name = EXCLUDED.name, "
                        + "project_type = EXCLUDED.project_type, organisation_name = EXCLUDED.organisation_name, "
                        + "hierarchy_type = EXCLUDED.hierarchy_type, status = EXCLUDED.status, "
                        + "start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, "
                        + "additional_details = EXCLUDED.additional_details, "
                        + "tags = EXCLUDED.tags, plan_url = EXCLUDED.plan_url, campaign_type = EXCLUDED.campaign_type, "
                        + "owner_stage = EXCLUDED.owner_stage, series_id = EXCLUDED.series_id, "
                        + "country_key = EXCLUDED.country_key, last_modified_by = EXCLUDED.last_modified_by, "
                        + "owner_email = CASE WHEN " + ownerEmailGiven + " THEN EXCLUDED.owner_email "
                        + "  ELSE calendar_campaign.owner_email END, "
                        + "owner_email_optout = CASE WHEN " + ownerEmailGiven + " AND EXCLUDED.owner_email "
                        + "  IS DISTINCT FROM calendar_campaign.owner_email THEN FALSE "
                        + "  ELSE calendar_campaign.owner_email_optout END, "
                        + "last_modified_time = EXCLUDED.last_modified_time "
                        + "RETURNING id",
                UUID.class,
                c.getId(), c.getTenantId(), c.getSourceSystem(), c.getExternalId(), c.getCampaignNumber(),
                c.getName(), c.getProjectType(), c.getOrganisationName(), c.getHierarchyType(), c.getStatus(),
                c.getStartDate(), c.getEndDate(), additionalDetailsJson, c.getCreatedTime(), c.getLastModifiedTime(),
                json(c.getTags()), c.getPlanUrl(), c.getCampaignType(), c.getOwnerStage(), c.getSeriesId(),
                c.getCountryKey(), c.getOwnerEmail(), c.getCreatedBy(), c.getLastModifiedBy());

        jdbcTemplate.update("DELETE FROM calendar_campaign_boundary WHERE campaign_id = ?", id);
        batch("INSERT INTO calendar_campaign_boundary (campaign_id, boundary_code, boundary_type) VALUES (?, ?, ?)",
                boundaries.stream().map(b -> new Object[]{id, b[0], b[1]}).toList());
        return id;
    }

    /** Replaces the places a campaign covers and its lookup keys at the check level. */
    public void savePlaces(UUID campaignId, String countryKey, List<Listed> listed, List<String> indexKeys) {
        jdbcTemplate.update("UPDATE calendar_campaign SET country_key = ? WHERE id = ?", countryKey, campaignId);
        jdbcTemplate.update("DELETE FROM calendar_campaign_area WHERE campaign_id = ?", campaignId);
        jdbcTemplate.update("DELETE FROM calendar_campaign_index WHERE campaign_id = ?", campaignId);
        batch("INSERT INTO calendar_campaign_area (campaign_id, area_key, level) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
                listed.stream().filter(l -> l.level() > 0).map(l -> new Object[]{campaignId, l.key(), l.level()}).toList());
        batch("INSERT INTO calendar_campaign_index (campaign_id, index_key) VALUES (?, ?) ON CONFLICT DO NOTHING",
                indexKeys.stream().distinct().map(k -> new Object[]{campaignId, k}).toList());
    }

    /** The places each campaign listed (area keys and levels), for comparing place. */
    public Map<UUID, List<Listed>> findListedAreas(List<UUID> campaignIds) {
        Map<UUID, List<Listed>> out = new HashMap<>();
        if (campaignIds.isEmpty()) {
            return out;
        }
        jdbcTemplate.query("SELECT campaign_id, area_key, level FROM calendar_campaign_area WHERE campaign_id = ANY(?)",
                SqlArray.binder(List.of(new SqlArray("uuid", campaignIds.toArray()))),
                rs -> {
                    out.computeIfAbsent(rs.getObject(1, UUID.class), k -> new ArrayList<>())
                            .add(new Listed(rs.getString(2), rs.getInt(3)));
                });
        return out;
    }

    /** The lookup keys of each campaign (area keys at the check level, or code:CODE). */
    public Map<UUID, List<String>> findIndexKeys(List<UUID> campaignIds) {
        Map<UUID, List<String>> out = new HashMap<>();
        if (campaignIds.isEmpty()) {
            return out;
        }
        jdbcTemplate.query("SELECT campaign_id, index_key FROM calendar_campaign_index WHERE campaign_id = ANY(?)",
                SqlArray.binder(List.of(new SqlArray("uuid", campaignIds.toArray()))),
                rs -> {
                    out.computeIfAbsent(rs.getObject(1, UUID.class), k -> new ArrayList<>()).add(rs.getString(2));
                });
        return out;
    }

    /** Ids of every campaign that is checked (planned or active), oldest first, for a full re-check. */
    public List<UUID> findCheckedIds() {
        return jdbcTemplate.query("SELECT id FROM calendar_campaign WHERE status = ANY(?) ORDER BY created_time, id",
                SqlArray.binder(List.of(new SqlArray("text", CampaignStatus.CHECKED))), (rs, i) -> rs.getObject(1, UUID.class));
    }

    /** This service's id of a campaign, found by its source system id. */
    public Optional<UUID> findIdBySource(String sourceSystem, String externalId) {
        List<UUID> ids = jdbcTemplate.query(
                "SELECT id FROM calendar_campaign WHERE source_system = ? AND external_id = ?",
                (rs, i) -> rs.getObject(1, UUID.class), sourceSystem, externalId);
        return ids.stream().findFirst();
    }

    /**
     * Campaigns in a place or anywhere under it, for a calendar feed: planned, active, completed or cancelled
     * (never drafts or failed ones), still running on or after {@code endsOnOrAfter}, earliest first.
     * {@code place} is an area key (nigeria/plateau) or, for campaigns known only by code, an HCM code.
     */
    public List<StoredCampaign> findForArea(String place, long endsOnOrAfter, int limit) {
        String sql = "SELECT " + COLUMNS + ", 0 AS boundary_count "
                + "FROM calendar_campaign c "
                + "WHERE c.status = ANY(?) AND c.end_date >= ? AND " + inPlace() + " "
                + "ORDER BY c.start_date, c.id LIMIT ?";
        List<Object> args = new ArrayList<>(List.of(new SqlArray("text", FEED_STATUSES), endsOnOrAfter));
        args.addAll(inPlaceArgs(place));
        args.add(limit);
        return jdbcTemplate.query(sql, SqlArray.binder(args), CAMPAIGN);
    }

    /**
     * A place as given by a person: a name path (Nigeria/Plateau, or a single name such as Nigeria) becomes its
     * area key; an HCM code (upper case, no slash) stays as it is.
     */
    public static String placeOf(String given) {
        String g = given.trim();
        boolean code = !g.contains("/") && g.equals(g.toUpperCase(Locale.ROOT)) && !g.contains(" ");
        return code ? g : org.egov.calendar.service.area.AreaService.key(g);
    }

    /** "Runs in this place or under it": listed areas at or below it, or the exact HCM code. */
    private static String inPlace() {
        return "(EXISTS (SELECT 1 FROM calendar_campaign_area a WHERE a.campaign_id = c.id "
                + "AND (a.area_key = ? OR a.area_key LIKE ?)) "
                + "OR EXISTS (SELECT 1 FROM calendar_campaign_boundary b WHERE b.campaign_id = c.id AND b.boundary_code = ?))";
    }

    private static List<Object> inPlaceArgs(String place) {
        return List.of(place, place + "/%", place);
    }

    /** Statuses shown in calendar files. Cancelled ones are included so calendars that had them remove them. */
    public static final String[] FEED_STATUSES = {"PLANNED", "ACTIVE", "COMPLETED", "CANCELLED"};

    /** For each campaign, its places at one level: area paths when known, else boundary codes of that type. */
    public Map<UUID, List<String>> findBoundaryCodes(List<UUID> campaignIds, String boundaryType) {
        Map<UUID, List<String>> out = new HashMap<>();
        if (campaignIds.isEmpty()) {
            return out;
        }
        jdbcTemplate.query(
                "SELECT campaign_id, boundary_code FROM calendar_campaign_boundary "
                        + "WHERE campaign_id = ANY(?) AND lower(boundary_type) = lower(?) ORDER BY campaign_id, boundary_code",
                SqlArray.binder(List.of(new SqlArray("uuid", campaignIds.toArray()), boundaryType)),
                rs -> {
                    out.computeIfAbsent(rs.getObject(1, UUID.class), k -> new ArrayList<>()).add(rs.getString(2));
                });
        return out;
    }

    /**
     * Campaigns of this type (or saved before types were kept) that start on one day and end on another, each day
     * given as its first and last millisecond, oldest first. Cancelled and failed ones are left out: they can be added again.
     */
    public List<StoredCampaign> findByTypeAndDays(String campaignType, long startFrom, long startTo, long endFrom, long endTo) {
        return jdbcTemplate.query("SELECT " + COLUMNS + ", 0 AS boundary_count FROM calendar_campaign c "
                        + "WHERE (c.campaign_type = ? OR c.campaign_type IS NULL) AND c.start_date BETWEEN ? AND ? "
                        + "AND c.end_date BETWEEN ? AND ? AND c.status NOT IN ('CANCELLED', 'FAILED') ORDER BY c.created_time, c.id",
                CAMPAIGN, campaignType, startFrom, startTo, endFrom, endTo);
    }

    /** Every boundary of one campaign, as {code, type}, sorted by type then code. */
    public List<String[]> findBoundaries(UUID campaignId) {
        return jdbcTemplate.query("SELECT boundary_code, boundary_type FROM calendar_campaign_boundary "
                        + "WHERE campaign_id = ? ORDER BY boundary_type, boundary_code",
                (rs, i) -> new String[]{rs.getString(1), rs.getString(2)}, campaignId);
    }

    public StoredCampaign findById(UUID id) {
        String sql = "SELECT " + COLUMNS + ", "
                + "(SELECT count(*) FROM calendar_campaign_boundary b WHERE b.campaign_id = c.id) AS boundary_count "
                + "FROM calendar_campaign c WHERE c.id = ?";
        List<StoredCampaign> rows = jdbcTemplate.query(sql, CAMPAIGN, id);
        return rows.isEmpty() ? null : rows.get(0);
    }

    public List<StoredCampaign> findByIds(List<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbcTemplate.query("SELECT " + COLUMNS + ", 0 AS boundary_count FROM calendar_campaign c WHERE c.id = ANY(?)",
                SqlArray.binder(List.of(new SqlArray("uuid", ids.toArray()))), CAMPAIGN);
    }

    public List<StoredCampaign> search(CampaignSearchCriteria criteria, int limit, int offset) {
        List<Object> args = new ArrayList<>();
        String where = buildSearchWhere(criteria, args);
        String sql = "SELECT " + COLUMNS + ", "
                + "(SELECT count(*) FROM calendar_campaign_boundary b WHERE b.campaign_id = c.id) AS boundary_count "
                + "FROM calendar_campaign c " + where
                + " ORDER BY c.start_date, c.id LIMIT ? OFFSET ?";
        args.add(limit);
        args.add(offset);
        return jdbcTemplate.query(sql, SqlArray.binder(args), CAMPAIGN);
    }

    public long count(CampaignSearchCriteria criteria) {
        List<Object> args = new ArrayList<>();
        String sql = "SELECT count(*) FROM calendar_campaign c " + buildSearchWhere(criteria, args);
        List<Long> result = jdbcTemplate.query(sql, SqlArray.binder(args), (rs, i) -> rs.getLong(1));
        return result.isEmpty() ? 0 : result.get(0);
    }

    private static String buildSearchWhere(CampaignSearchCriteria s, List<Object> args) {
        StringBuilder where = new StringBuilder("WHERE TRUE");
        if (StringUtils.hasText(s.getTenantId())) {
            where.append(" AND c.tenant_id = ?");
            args.add(s.getTenantId().trim());
        }
        if (StringUtils.hasText(s.getCountry())) {
            where.append(" AND c.country_key = ?");
            args.add(org.egov.calendar.service.area.AreaNames.nameKey(s.getCountry()));
        }
        if (StringUtils.hasText(s.getArea())) {
            where.append(" AND ").append(inPlace());
            args.addAll(inPlaceArgs(placeOf(s.getArea())));
        }
        if (s.getAddedBy() != null) {
            where.append(" AND c.created_by = ?");
            args.add(s.getAddedBy());
        }
        if (s.getIds() != null && !s.getIds().isEmpty()) {
            where.append(" AND c.id::text = ANY(?)");
            args.add(SqlArray.ofText(s.getIds()));
        }
        if (s.getExternalIds() != null && !s.getExternalIds().isEmpty()) {
            where.append(" AND c.external_id = ANY(?)");
            args.add(SqlArray.ofText(s.getExternalIds()));
        }
        if (StringUtils.hasText(s.getSourceSystem())) {
            where.append(" AND c.source_system = ?");
            args.add(s.getSourceSystem().trim().toUpperCase(Locale.ROOT));
        }
        if (StringUtils.hasText(s.getStatus())) {
            where.append(" AND c.status = ?");
            args.add(s.getStatus().trim().toUpperCase(Locale.ROOT));
        }
        if (s.getFromDate() != null) {
            where.append(" AND c.end_date >= ?");
            args.add(s.getFromDate());
        }
        if (s.getToDate() != null) {
            where.append(" AND c.start_date <= ?");
            args.add(s.getToDate());
        }
        if (s.getProjectTypes() != null && !s.getProjectTypes().isEmpty()) {
            // a type by its code, any of its other names, or the project type as sent
            List<String> keys = s.getProjectTypes().stream().filter(StringUtils::hasText)
                    .map(org.egov.calendar.service.CampaignTypeService::key).distinct().toList();
            where.append(" AND (c.campaign_type = ANY(?) OR c.campaign_type IN (SELECT t.code FROM calendar_campaign_type t "
                    + "WHERE t.aliases && ?) OR lower(c.project_type) = ANY(?))");
            args.add(SqlArray.ofText(keys));
            args.add(SqlArray.ofText(keys));
            args.add(SqlArray.ofText(s.getProjectTypes().stream()
                    .filter(StringUtils::hasText).map(t -> t.trim().toLowerCase(Locale.ROOT)).toList()));
        }
        if (s.getTags() != null && !s.getTags().isEmpty()) {
            where.append(" AND c.tags && ?");
            args.add(SqlArray.ofText(org.egov.calendar.service.CampaignMapper.normaliseTags(s.getTags())));
        }
        if (s.getBoundaryCodes() != null && !s.getBoundaryCodes().isEmpty()) {
            where.append(" AND EXISTS (SELECT 1 FROM calendar_campaign_boundary b "
                    + "WHERE b.campaign_id = c.id AND b.boundary_code = ANY(?))");
            args.add(SqlArray.ofText(s.getBoundaryCodes()));
        }
        return where.toString();
    }

    private void batch(String sql, List<Object[]> rows) {
        for (int i = 0; i < rows.size(); i += BATCH) {
            jdbcTemplate.batchUpdate(sql, rows.subList(i, Math.min(rows.size(), i + BATCH)));
        }
    }

    private static final RowMapper<StoredCampaign> CAMPAIGN = (rs, i) -> baseRow(rs).build();

    private static final RowMapper<StoredCampaign> CAMPAIGN_WITH_SHARED_CODES =
            (rs, i) -> baseRow(rs).sharedBoundaryCodes(textArray(rs.getArray("shared_codes"))).build();

    private static StoredCampaign.StoredCampaignBuilder baseRow(ResultSet rs) throws SQLException {
        return StoredCampaign.builder()
                .id(rs.getObject("id", UUID.class))
                .tenantId(rs.getString("tenant_id"))
                .sourceSystem(rs.getString("source_system"))
                .externalId(rs.getString("external_id"))
                .campaignNumber(rs.getString("campaign_number"))
                .name(rs.getString("name"))
                .projectType(rs.getString("project_type"))
                .organisationName(rs.getString("organisation_name"))
                .hierarchyType(rs.getString("hierarchy_type"))
                .status(rs.getString("status"))
                .startDate(rs.getLong("start_date"))
                .endDate(rs.getLong("end_date"))
                .createdTime(rs.getLong("created_time"))
                .lastModifiedTime(rs.getLong("last_modified_time"))
                .boundaryCount(rs.getInt("boundary_count"))
                .tags(textArray(rs.getArray("tags")))
                .planUrl(rs.getString("plan_url"))
                .campaignType(rs.getString("campaign_type"))
                .ownerStage(rs.getString("owner_stage"))
                .seriesId(rs.getString("series_id"))
                .countryKey(rs.getString("country_key"))
                .ownerEmail(rs.getString("owner_email"))
                .ownerEmailOptout(rs.getBoolean("owner_email_optout"))
                .createdBy(rs.getObject("created_by", UUID.class))
                .lastModifiedBy(rs.getObject("last_modified_by", UUID.class))
                .sharedBoundaryCodes(Collections.emptyList());
    }

    private static final com.fasterxml.jackson.databind.ObjectMapper JSON = new com.fasterxml.jackson.databind.ObjectMapper();

    private static String json(List<String> list) {
        try {
            return JSON.writeValueAsString(list == null ? List.of() : list);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("A list could not be written as JSON", e);
        }
    }

    private static List<String> textArray(Array array) throws SQLException {
        if (array == null) {
            return Collections.emptyList();
        }
        return Arrays.stream((Object[]) array.getArray()).map(String::valueOf).toList();
    }
}
