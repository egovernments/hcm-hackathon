package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** External partners who signed in with Google. */
@Repository
@RequiredArgsConstructor
public class UserRepository {

    private final JdbcTemplate jdbcTemplate;

    /**
     * @param organisationType the code of {@link org.egov.calendar.domain.OrganisationType}, or null when not given
     * @param uses             codes of {@link org.egov.calendar.domain.PartnerUse}; empty when not answered, never null
     */
    public record User(UUID id, String googleSub, String email, String name, String organisation, long createdTime,
                       long lastLoginTime, String organisationType, List<String> uses) {

        public User {
            uses = uses == null ? List.of() : List.copyOf(uses);
        }

        /** A partner who has not said what they use the calendar for. */
        public User(UUID id, String googleSub, String email, String name, String organisation, long createdTime,
                    long lastLoginTime, String organisationType) {
            this(id, googleSub, email, name, organisation, createdTime, lastLoginTime, organisationType, List.of());
        }

        /** A partner whose organisation type is not known. */
        public User(UUID id, String googleSub, String email, String name, String organisation, long createdTime,
                    long lastLoginTime) {
            this(id, googleSub, email, name, organisation, createdTime, lastLoginTime, null, List.of());
        }
    }

    /** Every column but the logo, which is read only when it is shown (PartnerLogoRepository). */
    private static final String COLS = "id, google_sub, email, name, organisation, created_time, last_login_time, "
            + "organisation_type, uses";

    private static final RowMapper<User> ROW = (rs, i) -> new User(rs.getObject("id", UUID.class), rs.getString("google_sub"),
            rs.getString("email"), rs.getString("name"), rs.getString("organisation"), rs.getLong("created_time"),
            rs.getLong("last_login_time"), rs.getString("organisation_type"), textArray(rs.getArray("uses")));

    private static List<String> textArray(java.sql.Array array) throws java.sql.SQLException {
        return array == null ? List.of() : java.util.Arrays.stream((Object[]) array.getArray()).map(String::valueOf).toList();
    }

    /** Adds the partner on first sign-in, else refreshes email, name and last sign-in. Returns the user. */
    public User signedIn(String googleSub, String email, String name, long now) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO calendar_user (id, google_sub, email, name, created_time, last_login_time) VALUES (?, ?, ?, ?, ?, ?) "
                        + "ON CONFLICT (google_sub) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, "
                        + "last_login_time = EXCLUDED.last_login_time RETURNING " + COLS,
                ROW, UUID.randomUUID(), googleSub, email, name, now, now);
    }

    public Optional<User> findById(UUID id) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_user WHERE id = ?", ROW, id).stream().findFirst();
    }

    public void setOrganisation(UUID id, String organisation) {
        jdbcTemplate.update("UPDATE calendar_user SET organisation = ? WHERE id = ?", organisation, id);
    }

    public void setUses(UUID id, List<String> uses) {
        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement("UPDATE calendar_user SET uses = ? WHERE id = ?");
            ps.setArray(1, con.createArrayOf("text", uses.toArray()));
            ps.setObject(2, id);
            return ps;
        });
    }

    public void setOrganisationType(UUID id, String organisationType) {
        jdbcTemplate.update("UPDATE calendar_user SET organisation_type = ? WHERE id = ?", organisationType, id);
    }
}
