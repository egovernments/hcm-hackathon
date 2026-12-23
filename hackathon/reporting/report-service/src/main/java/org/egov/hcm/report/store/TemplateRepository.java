package org.egov.hcm.report.store;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class TemplateRepository {

    public record NewTemplate(
            String code, String tenantId, String contextId, UUID owner, String visibility, List<String> roleCodes,
            String scopeKey, String baseTemplateCode, String dataset, String name, JsonNode spec,
            String idempotencyKey, String requestHash, Instant createdAt) {
    }

    public record Template(
            UUID id, String code, int version, String tenantId, String contextId, UUID owner, String visibility,
            List<String> roleCodes, String scopeKey, String baseTemplateCode, String dataset, String name, JsonNode spec,
            String idempotencyKey, String requestHash, Instant createdAt) {

        public boolean visibleTo(UUID caller, String callerScopeKey) {
            return owner.equals(caller) || ("TEAM".equals(visibility) && callerScopeKey != null && callerScopeKey.equals(scopeKey));
        }
    }

    public record Inserted(Template template, boolean created, boolean sameBody) {
    }

    public record Area(String contextId, String scopeKey, List<String> baseTemplateCodes) {
    }

    public record Query(
            String tenantId, UUID caller, List<Area> areas,
            List<String> codes, List<String> visibilities, String dataset, int limit, int offset) {
    }

    private final JdbcClient jdbc;
    private final JsonMapper json;

    public TemplateRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public Inserted insertOrGetExisting(NewTemplate n) {
        int inserted = jdbc.sql("""
                INSERT INTO report_template (id, code, tenant_id, context_id, owner_uuid, visibility, role_codes, scope_key,
                    base_template_code, dataset, name, spec, idempotency_key, request_hash, created_at)
                VALUES (:id, :code, :tenant, :context, :owner, :visibility, CAST(:roles AS jsonb), :scopeKey,
                    :base, :dataset, :name, CAST(:spec AS jsonb), :key, :hash, :createdAt)
                ON CONFLICT (tenant_id, owner_uuid, idempotency_key) DO NOTHING
                """)
                .param("id", UUID.randomUUID()).param("code", n.code()).param("tenant", n.tenantId())
                .param("context", n.contextId()).param("owner", n.owner()).param("visibility", n.visibility())
                .param("roles", Db.json(json, n.roleCodes())).param("scopeKey", n.scopeKey())
                .param("base", n.baseTemplateCode()).param("dataset", n.dataset()).param("name", n.name())
                .param("spec", Db.json(json, n.spec())).param("key", n.idempotencyKey()).param("hash", n.requestHash())
                .param("createdAt", Db.ts(n.createdAt()))
                .update();
        Template t = jdbc.sql("SELECT * FROM report_template WHERE tenant_id = :tenant AND owner_uuid = :owner AND idempotency_key = :key")
                .param("tenant", n.tenantId()).param("owner", n.owner()).param("key", n.idempotencyKey())
                .query(this::map).single();
        return new Inserted(t, inserted == 1, inserted == 1 || n.requestHash().equals(t.requestHash()));
    }

    public Optional<Template> findByCode(String tenantId, String code) {
        return jdbc.sql("SELECT * FROM report_template WHERE tenant_id = :tenant AND code = :code")
                .param("tenant", tenantId).param("code", code).query(this::map).optional();
    }

    public Page<Template> search(Query q) {
        List<Area> areas = q.areas().stream().filter(area -> !area.baseTemplateCodes().isEmpty()).toList();
        if (areas.isEmpty()) {
            return new Page<>(List.of(), 0);
        }
        Map<String, Object> params = new HashMap<>();
        params.put("tenant", q.tenantId());
        params.put("caller", q.caller());
        List<String> visible = new ArrayList<>();
        for (int i = 0; i < areas.size(); i++) {
            visible.add("(context_id = :context" + i + " AND base_template_code IN (:bases" + i + ")"
                    + " AND (owner_uuid = :caller OR (visibility = 'TEAM' AND scope_key = :scopeKey" + i + ")))");
            params.put("context" + i, areas.get(i).contextId());
            params.put("bases" + i, areas.get(i).baseTemplateCodes());
            params.put("scopeKey" + i, areas.get(i).scopeKey());
        }
        StringBuilder where = new StringBuilder("tenant_id = :tenant AND (" + String.join(" OR ", visible) + ")");
        if (q.codes() != null && !q.codes().isEmpty()) {
            where.append(" AND code IN (:codes)");
            params.put("codes", q.codes());
        }
        if (q.visibilities() != null && !q.visibilities().isEmpty()) {
            where.append(" AND visibility IN (:visibilities)");
            params.put("visibilities", q.visibilities());
        }
        if (q.dataset() != null) {
            where.append(" AND dataset = :dataset");
            params.put("dataset", q.dataset());
        }
        long total = jdbc.sql("SELECT count(*) FROM report_template WHERE " + where).params(params).query(Long.class).single();
        List<Template> items = jdbc.sql("SELECT * FROM report_template WHERE " + where + " ORDER BY created_at DESC, id DESC LIMIT :limit OFFSET :offset")
                .params(params).param("limit", q.limit()).param("offset", q.offset()).query(this::map).list();
        return new Page<>(items, total);
    }

    private Template map(ResultSet rs, int row) throws SQLException {
        List<String> roles = json.readValue(rs.getString("role_codes"), new TypeReference<List<String>>() { });
        return new Template(
                Db.uuid(rs, "id"), rs.getString("code"), rs.getInt("version"), rs.getString("tenant_id"), rs.getString("context_id"),
                Db.uuid(rs, "owner_uuid"), rs.getString("visibility"), roles, rs.getString("scope_key"),
                rs.getString("base_template_code"), rs.getString("dataset"), rs.getString("name"), Db.tree(json, rs, "spec"),
                rs.getString("idempotency_key"), rs.getString("request_hash"), Db.instant(rs, "created_at"));
    }
}
