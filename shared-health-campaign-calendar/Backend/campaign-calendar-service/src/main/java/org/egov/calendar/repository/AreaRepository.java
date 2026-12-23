package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** The area list (places by name path) and the HCM codes that point to them. */
@Repository
@RequiredArgsConstructor
public class AreaRepository {

    private static final int BATCH = 1000;

    private final JdbcTemplate jdbcTemplate;

    public record AreaRow(String key, String name, int level, String levelName, String parentKey,
                          String countryKey, String displayPath) {
    }

    private static final String COLS = "area_key, name, level, level_name, parent_key, country_key, display_path";

    private static final RowMapper<AreaRow> AREA = (rs, i) -> new AreaRow(rs.getString("area_key"), rs.getString("name"),
            rs.getInt("level"), rs.getString("level_name"), rs.getString("parent_key"), rs.getString("country_key"),
            rs.getString("display_path"));

    public void upsertAreas(List<AreaRow> areas, long now) {
        for (int i = 0; i < areas.size(); i += BATCH) {
            List<Object[]> batch = areas.subList(i, Math.min(areas.size(), i + BATCH)).stream()
                    .map(a -> new Object[]{a.key(), a.name(), org.egov.calendar.service.area.AreaNames.nameKey(a.name()),
                            a.level(), a.levelName(), a.parentKey(), a.countryKey(), a.displayPath(), now})
                    .toList();
            jdbcTemplate.batchUpdate("INSERT INTO calendar_area (area_key, name, name_key, level, level_name, parent_key, "
                    + "country_key, display_path, created_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
                    + "ON CONFLICT (area_key) DO UPDATE SET name = EXCLUDED.name, display_path = EXCLUDED.display_path, "
                    + "level_name = COALESCE(NULLIF(EXCLUDED.level_name, ''), calendar_area.level_name)", batch);
        }
    }

    public void upsertAliases(String hierarchyType, Map<String, String> codeToArea) {
        List<Object[]> rows = codeToArea.entrySet().stream()
                .map(e -> new Object[]{hierarchyType, e.getKey(), e.getValue()}).toList();
        for (int i = 0; i < rows.size(); i += BATCH) {
            jdbcTemplate.batchUpdate("INSERT INTO calendar_area_alias (hierarchy_type, code, area_key) VALUES (?, ?, ?) "
                            + "ON CONFLICT (hierarchy_type, code) DO UPDATE SET area_key = EXCLUDED.area_key",
                    rows.subList(i, Math.min(rows.size(), i + BATCH)));
        }
    }

    /** The places some HCM codes of one hierarchy type point to (codes that are not known are left out). */
    public Map<String, AreaRow> findByCodes(String hierarchyType, List<String> codes) {
        Map<String, AreaRow> out = new HashMap<>();
        if (codes.isEmpty() || hierarchyType == null) {
            return out;
        }
        jdbcTemplate.query("SELECT al.code, a." + COLS.replace(", ", ", a.") + " FROM calendar_area_alias al "
                        + "JOIN calendar_area a ON a.area_key = al.area_key WHERE al.hierarchy_type = ? AND al.code = ANY(?)",
                SqlArray.binder(List.of(hierarchyType, SqlArray.ofText(codes))),
                rs -> {
                    out.put(rs.getString("code"), AREA.mapRow(rs, 0));
                });
        return out;
    }

    /** The areas an HCM code points to, in any hierarchy (a code can be shared by more than one). */
    public List<AreaRow> findByCodeAnyHierarchy(String code) {
        return jdbcTemplate.query("SELECT DISTINCT a." + COLS.replace(", ", ", a.") + " FROM calendar_area_alias al "
                + "JOIN calendar_area a ON a.area_key = al.area_key WHERE al.code = ?", AREA, code);
    }

    public List<AreaRow> findByKeys(List<String> keys) {
        if (keys.isEmpty()) {
            return List.of();
        }
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area WHERE area_key = ANY(?)",
                SqlArray.binder(List.of(SqlArray.ofText(keys))), AREA);
    }

    public List<AreaRow> countries() {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area WHERE parent_key IS NULL ORDER BY name", AREA);
    }

    public List<AreaRow> children(String parentKey) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area WHERE parent_key = ? ORDER BY name", AREA, parentKey);
    }

    /** Places of a country whose own name matches (case, spaces and punctuation ignored). */
    public List<AreaRow> findByName(String countryKey, String nameKey) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area WHERE country_key = ? AND name_key = ? "
                + "ORDER BY area_key", AREA, countryKey, nameKey);
    }

    /** Places of a country whose name starts with or contains the text, shortest path first. */
    public List<AreaRow> searchByName(String countryKey, String text, int limit) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area WHERE country_key = ? AND name_key LIKE ? "
                + "ORDER BY (name_key LIKE ?) DESC, level, name LIMIT ?", AREA, countryKey, "%" + text + "%", text + "%", limit);
    }

    /** Keys of the places at a level that lie under any of the given places. */
    public List<String> descendantKeysAtLevel(List<String> ancestorKeys, int level) {
        if (ancestorKeys.isEmpty()) {
            return List.of();
        }
        List<String> patterns = ancestorKeys.stream().map(k -> k + "/%").toList();
        return jdbcTemplate.query("SELECT area_key FROM calendar_area WHERE level = ? AND area_key LIKE ANY(?)",
                SqlArray.binder(List.of(level, SqlArray.ofText(patterns))), (rs, i) -> rs.getString(1));
    }

    /** The level number of a level name in a country (for example District = 3), or null. */
    public Integer levelOfName(String countryKey, String levelName) {
        List<Integer> l = jdbcTemplate.query("SELECT min(level) FROM calendar_area WHERE country_key = ? "
                + "AND lower(level_name) = lower(?)", (rs, i) -> (Integer) rs.getObject(1), countryKey, levelName);
        return l.isEmpty() ? null : l.get(0);
    }

    /** Every place of a country, top level first, for the list of valid names shared with partners. */
    public List<AreaRow> allOfCountry(String countryKey) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_area WHERE country_key = ? ORDER BY area_key",
                AREA, countryKey);
    }

    /** Level names of a country, by level number. */
    public Map<Integer, String> levelNames(String countryKey) {
        Map<Integer, String> out = new java.util.TreeMap<>();
        jdbcTemplate.query("SELECT level, min(level_name) FROM calendar_area WHERE country_key = ? GROUP BY level",
                rs -> {
                    out.put(rs.getInt(1), rs.getString(2));
                }, countryKey);
        return out;
    }

    /** Forgets what an HCM code means, so it is matched again. */
    public void deleteAlias(String hierarchyType, String code) {
        jdbcTemplate.update("DELETE FROM calendar_area_alias WHERE hierarchy_type = ? AND code = ?", hierarchyType, code);
    }

    /** Whether any place lies under this one. */
    public boolean hasChildren(String areaKey) {
        Integer n = jdbcTemplate.queryForObject("SELECT count(*) FROM (SELECT 1 FROM calendar_area WHERE parent_key = ? LIMIT 1) x",
                Integer.class, areaKey);
        return n != null && n > 0;
    }

    public boolean countryExists(String countryKey) {
        Integer n = jdbcTemplate.queryForObject("SELECT count(*) FROM calendar_area WHERE area_key = ? AND parent_key IS NULL",
                Integer.class, countryKey);
        return n != null && n > 0;
    }

    public static List<List<String>> chunks(List<String> list, int size) {
        List<List<String>> out = new ArrayList<>();
        for (int i = 0; i < list.size(); i += size) {
            out.add(list.subList(i, Math.min(list.size(), i + size)));
        }
        return out;
    }
}
