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

    /** StoredCampaign.runBy in SQL, lower case: a campaign pulled in from another platform is that platform's. */
    private static final String RUN_BY = "lower(CASE WHEN upper(c.source_system) NOT IN ('HCM', 'MANUAL', 'PAPER', 'FORM', "
            + "'SELF_REPORTED', 'CALENDAR', 'CSV') AND starts_with(c.external_id, upper(c.source_system) || '-') "
            + "THEN c.source_system ELSE c.organisation_name END)";

    private static final String COLUMNS = "c.id, c.tenant_id, c.source_system, c.external_id, c.campaign_number, "
            + "c.name, c.project_type, c.organisation_name, c.hierarchy_type, c.status, c.start_date, c.end_date, "
            + "c.created_time, c.last_modified_time, c.tags, c.plan_url, c.campaign_type, c.owner_stage, c.series_id, "
            + "c.country_key, c.owner_email, c.owner_email_optout, c.created_by, c.last_modified_by, c.activities";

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
    /** Overlap flags this campaign is a side of. */
    public int countFlags(UUID campaignId) {
        Integer n = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM calendar_clash WHERE campaign_low_id = ? OR campaign_high_id = ?",
                Integer.class, campaignId, campaignId);
        return n == null ? 0 : n;
    }

    /**
     * Deletes the campaign. Its boundary codes, listed areas, lookup keys, flags and the flags' history go with it
     * (ON DELETE CASCADE). Returns false when it was already gone.
     */
    public boolean delete(UUID campaignId) {
        return jdbcTemplate.update("DELETE FROM calendar_campaign WHERE id = ?", campaignId) > 0;
    }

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
                        + "owner_stage, series_id, country_key, owner_email, created_by, last_modified_by, activities) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?, "
                        + "ARRAY(SELECT jsonb_array_elements_text(?::jsonb)), ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb) "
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
                        + "activities = EXCLUDED.activities, "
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
                c.getCountryKey(), c.getOwnerEmail(), c.getCreatedBy(), c.getLastModifiedBy(),
                activitiesJson(c.getActivities()));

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

    /**
     * "Runs in the whole of a place above": a listed area above it with nothing listed under that area. HCM lists the
     * country and the state of a district campaign too, and those do not make it run in the whole state.
     */
    private static final String ABOVE_PLACE = "EXISTS (SELECT 1 FROM calendar_campaign_area a WHERE a.campaign_id = c.id "
            + "AND a.area_key = ANY(?) AND NOT EXISTS (SELECT 1 FROM calendar_campaign_area d "
            + "WHERE d.campaign_id = a.campaign_id AND d.area_key LIKE a.area_key || '/%'))";

    /** The area keys above a place, nearest first: nigeria/kano/dala gives nigeria/kano and nigeria. */
    static List<String> placesAbove(String place) {
        List<String> above = new ArrayList<>();
        for (int i = place.lastIndexOf('/'); i > 0; i = place.lastIndexOf('/', i - 1)) {
            above.add(place.substring(0, i));
        }
        return above;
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
        List<String> countries = countryKeys(s);
        if (!countries.isEmpty()) {
            where.append(" AND c.country_key = ANY(?)");
            args.add(SqlArray.ofText(countries));
        }
        if (s.getShownCountries() != null && !s.getShownCountries().isEmpty()) {
            where.append(" AND c.country_key = ANY(?)");
            args.add(SqlArray.ofText(s.getShownCountries()));
        }
        if (s.getOrganisations() != null && s.getOrganisations().stream().anyMatch(StringUtils::hasText)) {
            where.append(" AND ").append(RUN_BY).append(" = ANY(?)");
            args.add(SqlArray.ofText(s.getOrganisations().stream().filter(StringUtils::hasText)
                    .map(o -> o.trim().toLowerCase(Locale.ROOT)).distinct().toList()));
        }
        for (String word : searchWords(s.getText())) {
            appendTextMatch(where, args, word);
        }
        if (StringUtils.hasText(s.getArea())) {
            String place = placeOf(s.getArea());
            boolean above = Boolean.TRUE.equals(s.getAreaAndAbove());
            where.append(" AND (").append(inPlace()).append(above ? " OR " + ABOVE_PLACE : "").append(")");
            args.addAll(inPlaceArgs(place));
            if (above) {
                args.add(SqlArray.ofText(placesAbove(place)));
            }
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
        List<String> sources = merged(s.getSourceSystem(), s.getSourceSystems()).stream()
                .map(v -> v.toUpperCase(Locale.ROOT)).distinct().toList();
        if (!sources.isEmpty()) {
            where.append(" AND c.source_system = ANY(?)");
            args.add(SqlArray.ofText(sources));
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

    /** At most this many words of free text are used. */
    public static final int MAX_SEARCH_WORDS = 10;

    /**
     * The words of a free-text search: split on spaces, at most {@link #MAX_SEARCH_WORDS}. One-letter words are left
     * out: they match nearly every campaign and no index can serve them ("vitamin a" searches for "vitamin").
     */
    public static List<String> searchWords(String text) {
        if (!StringUtils.hasText(text)) {
            return List.of();
        }
        return java.util.Arrays.stream(text.trim().split("\\s+")).filter(w -> w.codePointCount(0, w.length()) > 1)
                .distinct().limit(MAX_SEARCH_WORDS).toList();
    }

    /**
     * One word of a free-text search: found in any of the campaign's text fields, its type's name, its area names
     * or its HCM codes. Area and country keys are compared the way places are stored (lower case, no accents).
     */
    private static void appendTextMatch(StringBuilder where, List<Object> args, String word) {
        // the word as typed and without accents ("quelimáne" also finds "Quelimane"); backslash is LIKE's escape
        List<String> likes = textPatterns(word);
        String key = org.egov.calendar.service.area.AreaNames.nameKey(word);
        List<String> keyLikes = key.isEmpty() ? likes : List.of("%" + escapeLike(key) + "%");
        // Shaped for the trigram indexes (V20261223100000): one plain ILIKE per pattern (GIN cannot serve
        // ILIKE ANY), the campaign's own columns in one OR (combined as a BitmapOr), and each other table in its
        // own part of a UNION, so every part can use its index. IN (not "= ANY(ARRAY(...))") keeps the join
        // linear when a word matches most campaigns.
        where.append(" AND c.id IN (SELECT m.id FROM calendar_campaign m WHERE ");
        List<String> own = new ArrayList<>();
        for (String column : List.of("m.name", "m.external_id", "m.campaign_number", "m.project_type", "m.campaign_type",
                "m.organisation_name", "m.source_system", "calendar_tags_text(m.tags)")) {
            own.add(anyLike(column, "ILIKE", likes, args));
        }
        own.add(anyLike("m.country_key", "LIKE", keyLikes, args));
        where.append(String.join(" OR ", own));
        where.append(" UNION SELECT a.campaign_id FROM calendar_campaign_area a WHERE ")
                .append(anyLike("a.area_key", "LIKE", keyLikes, args));
        where.append(" UNION SELECT b.campaign_id FROM calendar_campaign_boundary b WHERE ")
                .append(anyLike("b.boundary_code", "ILIKE", likes, args));
        where.append(" UNION SELECT m.id FROM calendar_campaign m JOIN calendar_campaign_type t ON t.code = m.campaign_type"
                + " WHERE ").append(anyLike("t.name", "ILIKE", likes, args)).append(")");
    }

    /** "(column ILIKE ? OR column ILIKE ?)", one per pattern, with the patterns added to args. */
    private static String anyLike(String column, String op, List<String> patterns, List<Object> args) {
        List<String> parts = new ArrayList<>();
        for (String p : patterns) {
            parts.add(column + " " + op + " ?");
            args.add(p);
        }
        return "(" + String.join(" OR ", parts) + ")";
    }

    /** "%word%" as typed, and also without accents when it has any. */
    static List<String> textPatterns(String word) {
        String plain = java.text.Normalizer.normalize(word, java.text.Normalizer.Form.NFKD).replaceAll("\\p{M}", "");
        return java.util.stream.Stream.of(word, plain).distinct().map(w -> "%" + escapeLike(w) + "%").toList();
    }

    /** Escapes LIKE's own characters, so % and _ in a search are matched as typed. */
    static String escapeLike(String s) {
        return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    /** The countries of a search (country and countries together) as stored: "Burkina Faso" is "burkina faso". */
    public static List<String> countryKeys(CampaignSearchCriteria s) {
        return merged(s.getCountry(), s.getCountries()).stream()
                .map(org.egov.calendar.service.area.AreaNames::nameKey).filter(k -> !k.isEmpty()).distinct().toList();
    }

    /** A single value and a list of values for the same filter, trimmed and without blanks. */
    private static List<String> merged(String one, List<String> many) {
        List<String> out = new ArrayList<>();
        if (StringUtils.hasText(one)) {
            out.add(one.trim());
        }
        if (many != null) {
            many.stream().filter(StringUtils::hasText).map(String::trim).forEach(out::add);
        }
        return out;
    }

    /** Published campaigns (no drafts or failed ones) that match a search, for a calendar file. */
    public List<StoredCampaign> searchForFeed(CampaignSearchCriteria criteria, int limit) {
        List<Object> args = new ArrayList<>();
        String sql = "SELECT " + COLUMNS + ", 0 AS boundary_count FROM calendar_campaign c "
                + buildSearchWhere(criteria, args) + " AND c.status = ANY(?) ORDER BY c.start_date, c.id LIMIT ?";
        args.add(new SqlArray("text", FEED_STATUSES));
        args.add(limit);
        return jdbcTemplate.query(sql, SqlArray.binder(args), CAMPAIGN);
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
                .activities(activities(rs.getString("activities")))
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

    private static final com.fasterxml.jackson.core.type.TypeReference<List<org.egov.calendar.domain.Activity>> ACTIVITIES =
            new com.fasterxml.jackson.core.type.TypeReference<>() {
            };

    /** The activities as stored: a JSON array, never null. */
    static String activitiesJson(List<org.egov.calendar.domain.Activity> activities) {
        try {
            return JSON.writeValueAsString(activities == null ? List.of() : activities);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("The activities could not be written as JSON", e);
        }
    }

    static List<org.egov.calendar.domain.Activity> activities(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return JSON.readValue(json, ACTIVITIES);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("Stored activities are not valid JSON", e);
        }
    }

    private static List<String> textArray(Array array) throws SQLException {
        if (array == null) {
            return Collections.emptyList();
        }
        return Arrays.stream((Object[]) array.getArray()).map(String::valueOf).toList();
    }
}
