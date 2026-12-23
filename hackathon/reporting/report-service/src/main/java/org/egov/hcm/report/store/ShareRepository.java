package org.egov.hcm.report.store;

import java.time.Instant;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class ShareRepository {

    private final JdbcClient jdbc;

    public ShareRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public void add(UUID shareId, String tenantId, UUID runId, UUID recipient, UUID sharedBy, Instant at) {
        jdbc.sql("""
                INSERT INTO report_share (id, tenant_id, run_id, recipient_uuid, shared_by, created_at)
                VALUES (:id, :tenant, :run, :recipient, :sharedBy, :at)
                ON CONFLICT (id, recipient_uuid) DO NOTHING
                """)
                .param("id", shareId).param("tenant", tenantId).param("run", runId).param("recipient", recipient)
                .param("sharedBy", sharedBy).param("at", Db.ts(at)).update();
    }

    public boolean sharedWith(String tenantId, UUID runId, UUID recipient) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM report_share WHERE tenant_id = :tenant AND run_id = :run AND recipient_uuid = :recipient)")
                .param("tenant", tenantId).param("run", runId).param("recipient", recipient).query(Boolean.class).single();
    }
}
