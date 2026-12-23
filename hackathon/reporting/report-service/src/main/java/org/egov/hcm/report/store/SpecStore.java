package org.egov.hcm.report.store;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.model.ReportSpec;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class SpecStore {

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public SpecStore(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public void save(String ref, String tenantId, String contextId, UUID owner, ReportSpec spec, Instant at) {
        jdbc.sql("""
                INSERT INTO stored_spec (ref, tenant_id, context_id, owner_uuid, spec, created_at)
                VALUES (:ref, :tenant, :context, :owner, CAST(:spec AS jsonb), :at)
                """)
                .param("ref", ref).param("tenant", tenantId).param("context", contextId).param("owner", owner)
                .param("spec", Db.json(json, spec)).param("at", Db.ts(at)).update();
    }

    public Optional<ReportSpec> find(String ref, String tenantId, String contextId, UUID caller) {
        return jdbc.sql("SELECT spec FROM stored_spec WHERE ref = :ref AND tenant_id = :tenant AND context_id = :context"
                        + " AND (owner_uuid IS NULL OR owner_uuid = :caller)")
                .param("ref", ref).param("tenant", tenantId).param("context", contextId).param("caller", caller)
                .query(String.class).optional().map(found -> json.readValue(found, ReportSpec.class));
    }

    public void delete(String ref, String tenantId) {
        jdbc.sql("DELETE FROM stored_spec WHERE ref = :ref AND tenant_id = :tenant").param("ref", ref).param("tenant", tenantId).update();
    }
}
