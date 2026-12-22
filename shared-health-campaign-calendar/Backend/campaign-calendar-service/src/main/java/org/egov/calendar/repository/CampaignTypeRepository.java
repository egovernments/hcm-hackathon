package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.sql.Array;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;

/** The fixed list of campaign types, with the other names each one goes by. */
@Repository
@RequiredArgsConstructor
public class CampaignTypeRepository {

    private final JdbcTemplate jdbcTemplate;

    public record CampaignTypeRow(String code, String name, List<String> aliases) {
    }

    private static final RowMapper<CampaignTypeRow> ROW = (rs, i) -> {
        Array a = rs.getArray("aliases");
        return new CampaignTypeRow(rs.getString("code"), rs.getString("name"),
                a == null ? List.of() : Arrays.stream((Object[]) a.getArray()).map(String::valueOf).toList());
    };

    public List<CampaignTypeRow> all() {
        return jdbcTemplate.query("SELECT code, name, aliases FROM calendar_campaign_type ORDER BY name", ROW);
    }

    /** The type whose code or one of whose aliases is this matching key. */
    public Optional<CampaignTypeRow> findByKey(String key) {
        return jdbcTemplate.query("SELECT code, name, aliases FROM calendar_campaign_type WHERE code = ? OR ? = ANY(aliases) "
                + "ORDER BY (code = ?) DESC LIMIT 1", ROW, key, key, key).stream().findFirst();
    }

    /** Adds a type or replaces its name and aliases. */
    public void upsert(String code, String name, List<String> aliases, long now) {
        jdbcTemplate.update("INSERT INTO calendar_campaign_type (code, name, aliases, created_time, last_modified_time) "
                        + "VALUES (?, ?, ?, ?, ?) ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, "
                        + "aliases = EXCLUDED.aliases, last_modified_time = EXCLUDED.last_modified_time",
                ps -> {
                    ps.setString(1, code);
                    ps.setString(2, name);
                    ps.setArray(3, ps.getConnection().createArrayOf("text", aliases.toArray()));
                    ps.setLong(4, now);
                    ps.setLong(5, now);
                });
    }

    /** Another type already uses one of these aliases. */
    public List<String> aliasesTakenByOthers(String code, List<String> aliases) {
        if (aliases.isEmpty()) {
            return List.of();
        }
        return jdbcTemplate.query("SELECT DISTINCT a FROM calendar_campaign_type t, unnest(t.aliases) a "
                        + "WHERE t.code <> ? AND (a = ANY(?) OR t.code = ANY(?))",
                ps -> {
                    ps.setString(1, code);
                    java.sql.Array arr = ps.getConnection().createArrayOf("text", aliases.toArray());
                    ps.setArray(2, arr);
                    ps.setArray(3, arr);
                }, (rs, i) -> rs.getString(1));
    }
}
