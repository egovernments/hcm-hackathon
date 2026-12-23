package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * How place names from campaigns were matched to the area list (calendar_area_match), and which country lists were
 * fetched from an open source (calendar_area_import).
 */
@Repository
@RequiredArgsConstructor
public class AreaMatchRepository {

    /** HCM boundary codes, read as names. */
    public static final String SOURCE_HCM_CODE = "HCM_CODE";
    /** Name paths from partners, files and other platforms. */
    public static final String SOURCE_NAME = "NAME";

    public record AreaMatch(UUID id, String countryKey, String source, String hierarchyType, String given, String givenName,
                            String parentKey, String areaKey, String method, String status, long createdTime,
                            long lastModifiedTime) {
    }

    public record AreaImport(String countryKey, String source, String countryCode, String levels, int places, long fetchedTime) {
    }

    private static final String COLS = "id, country_key, source, hierarchy_type, given, given_name, parent_key, area_key, "
            + "method, status, created_time, last_modified_time";

    private static final RowMapper<AreaMatch> MATCH = (rs, i) -> new AreaMatch((UUID) rs.getObject("id"),
            rs.getString("country_key"), rs.getString("source"), rs.getString("hierarchy_type"), rs.getString("given"),
            rs.getString("given_name"), rs.getString("parent_key"), rs.getString("area_key"), rs.getString("method"),
            rs.getString("status"), rs.getLong("created_time"), rs.getLong("last_modified_time"));

    private final JdbcTemplate jdbcTemplate;

    /** Saves the match for this code or name; an earlier one for it is replaced, keeping its id and first time. */
    public void save(AreaMatch m) {
        jdbcTemplate.update("INSERT INTO calendar_area_match (" + COLS + ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                        + "ON CONFLICT (source, hierarchy_type, given) DO UPDATE SET country_key = EXCLUDED.country_key, "
                        + "given_name = EXCLUDED.given_name, parent_key = EXCLUDED.parent_key, area_key = EXCLUDED.area_key, "
                        + "method = EXCLUDED.method, status = EXCLUDED.status, last_modified_time = EXCLUDED.last_modified_time",
                m.id(), m.countryKey(), m.source(), m.hierarchyType() == null ? "" : m.hierarchyType(), m.given(), m.givenName(),
                m.parentKey(), m.areaKey(), m.method(), m.status(), m.createdTime(), m.lastModifiedTime());
    }

    public Optional<AreaMatch> find(String source, String hierarchyType, String given) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area_match WHERE source = ? AND hierarchy_type = ? AND given = ?",
                MATCH, source, hierarchyType == null ? "" : hierarchyType, given).stream().findFirst();
    }

    public Optional<AreaMatch> findById(UUID id) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area_match WHERE id = ?", MATCH, id).stream().findFirst();
    }

    /** The matches of a country with one of these statuses, newest first. */
    public List<AreaMatch> search(String countryKey, List<String> statuses, int limit, int offset) {
        if (countryKey == null) {
            return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area_match WHERE status = ANY(?) "
                            + "ORDER BY last_modified_time DESC, given LIMIT ? OFFSET ?",
                    SqlArray.binder(List.of(SqlArray.ofText(statuses), limit, offset)), MATCH);
        }
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area_match WHERE country_key = ? AND status = ANY(?) "
                        + "ORDER BY last_modified_time DESC, given LIMIT ? OFFSET ?",
                SqlArray.binder(List.of(countryKey, SqlArray.ofText(statuses), limit, offset)), MATCH);
    }

    public Optional<AreaImport> findImport(String countryKey, String source) {
        return jdbcTemplate.query("SELECT country_key, source, country_code, levels, places, fetched_time FROM calendar_area_import "
                        + "WHERE country_key = ? AND source = ?",
                (rs, i) -> new AreaImport(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getInt(5),
                        rs.getLong(6)), countryKey, source).stream().findFirst();
    }

    public Optional<AreaImport> findImportByCode(String countryCode, String source) {
        return jdbcTemplate.query("SELECT country_key, source, country_code, levels, places, fetched_time FROM calendar_area_import "
                        + "WHERE country_code = ? AND source = ?",
                (rs, i) -> new AreaImport(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getInt(5),
                        rs.getLong(6)), countryCode, source).stream().findFirst();
    }

    public void saveImport(AreaImport i) {
        jdbcTemplate.update("INSERT INTO calendar_area_import (country_key, source, country_code, levels, places, fetched_time) "
                        + "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (country_key, source) DO UPDATE SET country_code = EXCLUDED.country_code, "
                        + "levels = EXCLUDED.levels, places = EXCLUDED.places, fetched_time = EXCLUDED.fetched_time",
                i.countryKey(), i.source(), i.countryCode(), i.levels(), i.places(), i.fetchedTime());
    }
}
