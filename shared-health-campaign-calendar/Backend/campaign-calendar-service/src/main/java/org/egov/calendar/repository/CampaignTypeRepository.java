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

    /** @param disease the code of {@link org.egov.calendar.domain.DiseaseGroup} */
    public record CampaignTypeRow(String code, String name, List<String> aliases, String disease) {

        /** A type in the OTHER disease group. */
        public CampaignTypeRow(String code, String name, List<String> aliases) {
            this(code, name, aliases, "OTHER");
        }
    }

    private static final RowMapper<CampaignTypeRow> ROW = (rs, i) -> {
        Array a = rs.getArray("aliases");
        return new CampaignTypeRow(rs.getString("code"), rs.getString("name"),
                a == null ? List.of() : Arrays.stream((Object[]) a.getArray()).map(String::valueOf).toList(),
                rs.getString("disease"));
    };

    public List<CampaignTypeRow> all() {
        return jdbcTemplate.query("SELECT code, name, aliases, disease FROM calendar_campaign_type ORDER BY name", ROW);
    }

    /** The type whose code or one of whose aliases is this matching key. */
    public Optional<CampaignTypeRow> findByKey(String key) {
        return jdbcTemplate.query("SELECT code, name, aliases, disease FROM calendar_campaign_type WHERE code = ? OR ? = ANY(aliases) "
                + "ORDER BY (code = ?) DESC LIMIT 1", ROW, key, key, key).stream().findFirst();
    }

    /** Adds a type or replaces its name and aliases; keeps its disease group. */
    public void upsert(String code, String name, List<String> aliases, long now) {
        upsert(code, name, aliases, null, now);
    }

    /**
     * Adds a type or replaces its name and aliases, and its disease group when one is given (a new type without one is
     * in OTHER).
     */
    public void upsert(String code, String name, List<String> aliases, String disease, long now) {
        jdbcTemplate.update("INSERT INTO calendar_campaign_type (code, name, aliases, disease, created_time, last_modified_time) "
                        + "VALUES (?, ?, ?, COALESCE(?, 'OTHER'), ?, ?) ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, "
                        + "aliases = EXCLUDED.aliases, disease = COALESCE(?, calendar_campaign_type.disease), "
                        + "last_modified_time = EXCLUDED.last_modified_time",
                ps -> {
                    ps.setString(1, code);
                    ps.setString(2, name);
                    ps.setArray(3, ps.getConnection().createArrayOf("text", aliases.toArray()));
                    ps.setString(4, disease);
                    ps.setLong(5, now);
                    ps.setLong(6, now);
                    ps.setString(7, disease);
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
