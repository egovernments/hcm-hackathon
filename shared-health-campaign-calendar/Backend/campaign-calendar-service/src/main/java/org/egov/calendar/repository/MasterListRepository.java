package org.egov.calendar.repository;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.List;

/** The calendar's master lists in its own database, kept the way DIGIT MDMS keeps them (calendar_mdms_data). */
@Repository
@RequiredArgsConstructor
public class MasterListRepository {

    private final JdbcTemplate jdbcTemplate;

    /** The active records of one list (schema code "campaign-calendar.Languages"), as JSON text, oldest first. */
    public List<String> records(String tenantId, String schemaCode) {
        return jdbcTemplate.queryForList("SELECT data::text FROM calendar_mdms_data WHERE tenant_id = ? AND schema_code = ? "
                + "AND is_active ORDER BY created_time, unique_identifier", String.class, tenantId, schemaCode);
    }
}
