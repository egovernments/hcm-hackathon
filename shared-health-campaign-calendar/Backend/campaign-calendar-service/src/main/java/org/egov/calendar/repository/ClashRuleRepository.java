package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashSetting;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

@Repository
@RequiredArgsConstructor
public class ClashRuleRepository {

    public static final String DEFAULT_TENANT = "default";

    private final JdbcTemplate jdbcTemplate;
    private final CalendarProperties properties;

    private static final String SETTING_COLUMNS =
            "tenant_id, check_boundary_type, window_days, flag_from_pct, strong_from_pct, busy_area_campaigns";

    private static final org.springframework.jdbc.core.RowMapper<ClashSetting> SETTING = (rs, i) -> new ClashSetting(
            rs.getString(1), rs.getString(2), rs.getInt(3), rs.getInt(4), rs.getInt(5), rs.getInt(6));

    /**
     * The settings for a country (its key, e.g. "nigeria"): its own row, else the 'default' row, else the
     * application properties. A null or blank key means 'default'. (The column keeps its old name tenant_id.)
     */
    public ClashSetting findSetting(String countryKey) {
        String key = scope(countryKey);
        List<ClashSetting> rows = jdbcTemplate.query(
                "SELECT " + SETTING_COLUMNS + " FROM calendar_clash_setting "
                        + "WHERE tenant_id IN (?, ?) ORDER BY (tenant_id = ?) LIMIT 1",
                SETTING, key, DEFAULT_TENANT, DEFAULT_TENANT);
        if (!rows.isEmpty()) {
            return rows.get(0);
        }
        CalendarProperties.Clash clash = properties.getClash();
        return new ClashSetting(key, clash.getDefaultCheckBoundaryType(), clash.getDefaultWindowDays());
    }

    /** The key settings are stored under: the country key, or 'default'. */
    public static String scope(String countryKey) {
        return countryKey == null || countryKey.isBlank() ? DEFAULT_TENANT : countryKey.trim();
    }

    /** Combinable pairs of the tenant plus the 'default' ones, as normalised keys (see pairKey). */
    public Set<String> findCombinablePairs(String countryKey) {
        String tenantId = scope(countryKey);
        List<String> keys = jdbcTemplate.query(
                "SELECT type_a, type_b FROM calendar_combinable_pair WHERE tenant_id IN (?, ?)",
                (rs, i) -> pairKey(rs.getString(1), rs.getString(2)),
                tenantId, DEFAULT_TENANT);
        return new HashSet<>(keys);
    }

    /** The tenant's own row, if it has one. */
    public java.util.Optional<ClashSetting> findOwnSetting(String tenantId) {
        return jdbcTemplate.query(
                "SELECT " + SETTING_COLUMNS + " FROM calendar_clash_setting WHERE tenant_id = ?",
                SETTING, tenantId).stream().findFirst();
    }

    public void saveSetting(ClashSetting s) {
        jdbcTemplate.update("INSERT INTO calendar_clash_setting (" + SETTING_COLUMNS + ") "
                + "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET "
                + "check_boundary_type = EXCLUDED.check_boundary_type, window_days = EXCLUDED.window_days, "
                + "flag_from_pct = EXCLUDED.flag_from_pct, strong_from_pct = EXCLUDED.strong_from_pct, "
                + "busy_area_campaigns = EXCLUDED.busy_area_campaigns",
                s.tenantId(), s.checkBoundaryType(), s.windowDays(), s.flagFromPct(), s.strongFromPct(),
                s.busyAreaCampaigns());
    }

    /** Pairs of the tenant and of every tenant ('default'), each as {tenantId, typeA, typeB}. */
    public List<String[]> listPairs(String tenantId) {
        return jdbcTemplate.query("SELECT tenant_id, type_a, type_b FROM calendar_combinable_pair "
                        + "WHERE tenant_id IN (?, ?) ORDER BY (tenant_id = ?), lower(type_a), lower(type_b)",
                (rs, i) -> new String[]{rs.getString(1), rs.getString(2), rs.getString(3)},
                tenantId, DEFAULT_TENANT, DEFAULT_TENANT);
    }

    /** @return false when the pair was already there */
    public boolean addPair(String tenantId, String typeA, String typeB) {
        return jdbcTemplate.update("INSERT INTO calendar_combinable_pair (tenant_id, type_a, type_b) VALUES (?, ?, ?) "
                + "ON CONFLICT DO NOTHING", tenantId, typeA, typeB) > 0;
    }

    /** @return false when the tenant has no such pair */
    public boolean removePair(String tenantId, String typeA, String typeB) {
        String a = typeA.trim().toLowerCase(java.util.Locale.ROOT);
        String b = typeB.trim().toLowerCase(java.util.Locale.ROOT);
        // both orders, so it does not depend on how the database sorts text
        return jdbcTemplate.update("DELETE FROM calendar_combinable_pair WHERE tenant_id = ? AND "
                + "((lower(type_a) = ? AND lower(type_b) = ?) OR (lower(type_a) = ? AND lower(type_b) = ?))",
                tenantId, a, b, b, a) > 0;
    }

    /** Order-free, case-free key for a pair of campaign types. */
    public static String pairKey(String typeA, String typeB) {
        String a = typeA == null ? "" : typeA.trim().toLowerCase(Locale.ROOT);
        String b = typeB == null ? "" : typeB.trim().toLowerCase(Locale.ROOT);
        return a.compareTo(b) <= 0 ? a + "|" + b : b + "|" + a;
    }
}
