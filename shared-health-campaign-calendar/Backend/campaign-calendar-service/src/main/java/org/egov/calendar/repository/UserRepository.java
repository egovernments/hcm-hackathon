package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.util.Optional;
import java.util.UUID;

/** External partners who signed in with Google. */
@Repository
@RequiredArgsConstructor
public class UserRepository {

    private final JdbcTemplate jdbcTemplate;

    public record User(UUID id, String googleSub, String email, String name, String organisation, long createdTime,
                       long lastLoginTime) {
    }

    private static final RowMapper<User> ROW = (rs, i) -> new User(rs.getObject("id", UUID.class), rs.getString("google_sub"),
            rs.getString("email"), rs.getString("name"), rs.getString("organisation"), rs.getLong("created_time"),
            rs.getLong("last_login_time"));

    /** Adds the partner on first sign-in, else refreshes email, name and last sign-in. Returns the user. */
    public User signedIn(String googleSub, String email, String name, long now) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO calendar_user (id, google_sub, email, name, created_time, last_login_time) VALUES (?, ?, ?, ?, ?, ?) "
                        + "ON CONFLICT (google_sub) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, "
                        + "last_login_time = EXCLUDED.last_login_time RETURNING *",
                ROW, UUID.randomUUID(), googleSub, email, name, now, now);
    }

    public Optional<User> findById(UUID id) {
        return jdbcTemplate.query("SELECT * FROM calendar_user WHERE id = ?", ROW, id).stream().findFirst();
    }

    public void setOrganisation(UUID id, String organisation) {
        jdbcTemplate.update("UPDATE calendar_user SET organisation = ? WHERE id = ?", organisation, id);
    }
}
