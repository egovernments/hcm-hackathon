package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/** A partner's organisation logo: the logo columns of calendar_user, read only when the logo is shown. */
@Repository
@RequiredArgsConstructor
public class PartnerLogoRepository {

    public record Logo(String contentType, byte[] data, long updatedTime) {
    }

    private final JdbcTemplate jdbcTemplate;

    public void save(UUID userId, String contentType, byte[] data, long now) {
        jdbcTemplate.update("UPDATE calendar_user SET logo = ?, logo_content_type = ?, logo_updated_time = ? WHERE id = ?",
                data, contentType, now, userId);
    }

    /** Removes the logo; false when there was none. */
    public boolean delete(UUID userId) {
        return jdbcTemplate.update("UPDATE calendar_user SET logo = NULL, logo_content_type = NULL, logo_updated_time = NULL "
                + "WHERE id = ? AND logo IS NOT NULL", userId) > 0;
    }

    public Optional<Logo> find(UUID userId) {
        return jdbcTemplate.query("SELECT logo_content_type, logo, logo_updated_time FROM calendar_user "
                        + "WHERE id = ? AND logo IS NOT NULL",
                (rs, i) -> new Logo(rs.getString(1), rs.getBytes(2), rs.getLong(3)), userId).stream().findFirst();
    }

    /** When a partner's logo last changed, and the organisation it belongs to. */
    public record Owner(long updatedTime, String organisation) {
    }

    /** The logos of these partners, without the pictures; partners without one are left out. */
    public Map<UUID, Owner> owners(Collection<UUID> userIds) {
        Map<UUID, Owner> out = new HashMap<>();
        List<String> ids = userIds.stream().filter(java.util.Objects::nonNull).distinct().map(UUID::toString).toList();
        if (ids.isEmpty()) {
            return out;
        }
        jdbcTemplate.query("SELECT id, logo_updated_time, organisation FROM calendar_user WHERE id::text = ANY(?) AND logo IS NOT NULL",
                SqlArray.binder(List.of(SqlArray.ofText(ids))),
                rs -> {
                    out.put((UUID) rs.getObject(1), new Owner(rs.getLong(2), rs.getString(3)));
                });
        return out;
    }
}
