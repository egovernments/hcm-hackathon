package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** People signed up for emails about a place. */
@Repository
@RequiredArgsConstructor
public class SubscriptionRepository {

    private final JdbcTemplate jdbcTemplate;

    public record Subscription(UUID id, String email, String place, String placeName, boolean verified,
                               String verifyTokenHash, Long verifyExpires, long createdTime) {
    }

    private static final String COLS = "id, email, place, place_name, verified, verify_token_hash, verify_expires, created_time";

    private static final RowMapper<Subscription> ROW = (rs, i) -> new Subscription(
            rs.getObject("id", UUID.class), rs.getString("email"), rs.getString("place"), rs.getString("place_name"),
            rs.getBoolean("verified"), rs.getString("verify_token_hash"),
            rs.getObject("verify_expires") == null ? null : rs.getLong("verify_expires"), rs.getLong("created_time"));

    public Optional<Subscription> find(String email, String place) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_subscription WHERE lower(email) = lower(?) AND place = ?",
                ROW, email, place).stream().findFirst();
    }

    public Optional<Subscription> findById(UUID id) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_subscription WHERE id = ?", ROW, id).stream().findFirst();
    }

    public Optional<Subscription> findByVerifyHash(String hash) {
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_subscription WHERE verify_token_hash = ?", ROW, hash)
                .stream().findFirst();
    }

    /** A new, unconfirmed sign-up, or a new confirmation token for an unconfirmed one. Returns its id. */
    public UUID saveUnverified(String email, String place, String placeName, String tokenHash, long expires, long now) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO calendar_subscription (id, email, place, place_name, verified, verify_token_hash, verify_expires, created_time) "
                        + "VALUES (?, ?, ?, ?, FALSE, ?, ?, ?) "
                        + "ON CONFLICT (lower(email), place) DO UPDATE SET verify_token_hash = EXCLUDED.verify_token_hash, "
                        + "verify_expires = EXCLUDED.verify_expires, place_name = EXCLUDED.place_name "
                        + "WHERE NOT calendar_subscription.verified RETURNING id",
                UUID.class, UUID.randomUUID(), email, place, placeName, tokenHash, expires, now);
    }

    public void markVerified(UUID id, long now) {
        jdbcTemplate.update("UPDATE calendar_subscription SET verified = TRUE, verified_time = ?, verify_token_hash = NULL, "
                + "verify_expires = NULL WHERE id = ?", now, id);
    }

    public boolean delete(UUID id) {
        return jdbcTemplate.update("DELETE FROM calendar_subscription WHERE id = ?", id) > 0;
    }

    /** Confirmed sign-ups for any of these places. */
    public List<Subscription> findVerifiedForPlaces(Collection<String> places) {
        if (places.isEmpty()) {
            return List.of();
        }
        return jdbcTemplate.query("SELECT " + COLS + " FROM calendar_subscription WHERE verified AND place = ANY(?) ORDER BY id",
                SqlArray.binder(List.of(SqlArray.ofText(List.copyOf(places)))), ROW);
    }

    /** Unconfirmed sign-ups whose link has expired are removed. */
    public int deleteExpired(long now) {
        return jdbcTemplate.update("DELETE FROM calendar_subscription WHERE NOT verified AND verify_expires < ?", now);
    }
}
