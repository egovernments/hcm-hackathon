package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashSetting;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.List;

/**
 * The overlap rules per country. There is no list of which campaign types go together (sheet rule 4): only the
 * campaign type counts, same or different.
 */
@Repository
@RequiredArgsConstructor
public class ClashRuleRepository {

    public static final String DEFAULT_TENANT = "default";

    private final JdbcTemplate jdbcTemplate;
    private final CalendarProperties properties;

    private static final String SETTING_COLUMNS = "tenant_id, check_boundary_type, window_days, flag_from_pct, "
            + "strong_from_pct, busy_area_campaigns, place_weight, dates_weight, type_weight";

    private static final org.springframework.jdbc.core.RowMapper<ClashSetting> SETTING = (rs, i) -> new ClashSetting(
            rs.getString(1), rs.getString(2), rs.getInt(3), rs.getInt(4), rs.getInt(5), rs.getInt(6),
            rs.getInt(7), rs.getInt(8), rs.getInt(9));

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

    /** The country's own row, if it has one. */
    public java.util.Optional<ClashSetting> findOwnSetting(String tenantId) {
        return jdbcTemplate.query(
                "SELECT " + SETTING_COLUMNS + " FROM calendar_clash_setting WHERE tenant_id = ?",
                SETTING, tenantId).stream().findFirst();
    }

    public void saveSetting(ClashSetting s) {
        jdbcTemplate.update("INSERT INTO calendar_clash_setting (" + SETTING_COLUMNS + ") "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET "
                + "check_boundary_type = EXCLUDED.check_boundary_type, window_days = EXCLUDED.window_days, "
                + "flag_from_pct = EXCLUDED.flag_from_pct, strong_from_pct = EXCLUDED.strong_from_pct, "
                + "busy_area_campaigns = EXCLUDED.busy_area_campaigns, place_weight = EXCLUDED.place_weight, "
                + "dates_weight = EXCLUDED.dates_weight, type_weight = EXCLUDED.type_weight",
                s.tenantId(), s.checkBoundaryType(), s.windowDays(), s.flagFromPct(), s.strongFromPct(),
                s.busyAreaCampaigns(), s.placeWeight(), s.datesWeight(), s.typeWeight());
    }
}
