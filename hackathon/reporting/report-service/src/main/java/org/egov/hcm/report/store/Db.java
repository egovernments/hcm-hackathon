package org.egov.hcm.report.store;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

final class Db {

    private Db() {
    }

    static OffsetDateTime ts(Instant instant) {
        return instant == null ? null : instant.atOffset(ZoneOffset.UTC);
    }

    static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    static UUID uuid(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, UUID.class);
    }

    static Long longOrNull(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, Long.class);
    }

    static Integer intOrNull(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, Integer.class);
    }

    static Boolean boolOrNull(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, Boolean.class);
    }

    static String json(JsonMapper mapper, Object value) {
        return value == null ? null : mapper.writeValueAsString(value);
    }

    static JsonNode tree(JsonMapper mapper, ResultSet rs, String column) throws SQLException {
        String value = rs.getString(column);
        return value == null ? null : mapper.readTree(value);
    }
}
