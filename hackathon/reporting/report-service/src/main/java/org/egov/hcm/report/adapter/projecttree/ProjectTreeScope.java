package org.egov.hcm.report.adapter.projecttree;

import com.clickhouse.client.api.data_formats.internal.BinaryStreamReader.ArrayValue;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.egov.hcm.report.port.AnalyticsStorePort.Caller;
import org.egov.hcm.report.port.AnalyticsStorePort.Lookup;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.port.UserDirectoryPort.Jurisdiction;
import org.springframework.stereotype.Component;

@Component
public class ProjectTreeScope implements ScopePort {

    private final UserDirectoryPort directory;
    private final AnalyticsStorePort store;
    private final ConfigPort config;
    private final String pathsSql;

    public ProjectTreeScope(UserDirectoryPort directory, AnalyticsStorePort store, ConfigPort config, ProjectTree tree) {
        this.directory = directory;
        this.store = store;
        this.config = config;
        store.register(Lookup.CONTEXTS, """
                SELECT r.id AS id, r.reference_id AS number, r.name AS name, r.project_type AS type, r.start_date AS start_ms, r.end_date AS end_ms,
                       a.codes AS codes
                FROM (SELECT id, reference_id, name, project_type, start_date, end_date FROM %1$s FINAL
                      WHERE tenant_id = {tenant_id:String} AND NOT is_deleted
                        AND (project_hierarchy = '' OR project_hierarchy = id)) AS r
                INNER JOIN (SELECT if(p.project_hierarchy = '', p.id, splitByChar('.', p.project_hierarchy)[1]) AS root, sum(k.n) AS n
                      FROM (SELECT id, project_hierarchy FROM %1$s FINAL WHERE tenant_id = {tenant_id:String}) AS p
                      INNER JOIN (SELECT project_id, count() AS n FROM %2$s
                            WHERE tenant_id = {tenant_id:String} GROUP BY project_id) AS k ON k.project_id = p.id
                      GROUP BY root) AS s ON s.root = r.id
                INNER JOIN %3$s AS a ON a.root = r.id
                ORDER BY s.n DESC, id, codes""".formatted(tree.tables().project(), tree.tables().task(),
                tree.areas("{whole:UInt8} = 1 AND length(ids) = 1 OR has({codes:Array(String)}, code)")));
        this.pathsSql = "SELECT codes[-1] AS code, codes FROM " + tree.projects() + """

                WHERE has({codes:Array(String)}, codes[-1])
                  AND has({scope_codes:Array(String)}, codes[{scope_level:UInt8}])
                ORDER BY code, codes
                LIMIT 1 BY code""";
    }

    @Override
    public List<Context> contexts(String tenantId, String userUuid) {
        List<Jurisdiction> areas = directory.jurisdictions(tenantId, userUuid);
        if (areas.isEmpty()) {
            return List.of();
        }
        boolean whole = areas.stream().anyMatch(area -> config.topLevel(area.boundaryType()));
        List<String> codes = whole ? List.of() : areas.stream().map(Jurisdiction::boundaryCode).toList();
        return contexts(new Caller(tenantId, userUuid, null), whole, codes);
    }

    @Override
    public List<Context> campaigns(String tenantId) {
        return contexts(new Caller(tenantId, null, null), true, List.of());
    }

    private List<Context> contexts(Caller caller, boolean whole, List<String> codes) {
        Map<Campaign, List<List<String>>> found = new LinkedHashMap<>();
        for (Map<String, Object> row : store.lookup(Lookup.CONTEXTS, caller,
                Map.of("whole", whole ? 1 : 0, "codes", codes))) {
            found.computeIfAbsent(new Campaign(row.get("id").toString(), row.get("number").toString(),
                    row.get("name").toString(), row.get("type").toString(),
                    date(row.get("start_ms")), date(row.get("end_ms"))), key -> new ArrayList<>()).add(path(row));
        }
        return found.entrySet().stream().map(entry -> new Context(entry.getKey(), entry.getValue())).toList();
    }

    @Override
    public Map<String, List<String>> paths(ResolvedScope scope, Collection<String> codes) {
        Map<String, List<String>> paths = new HashMap<>();
        for (Map<String, Object> row : store.list(scope, pathsSql, Map.of("codes", List.copyOf(codes)))) {
            paths.put(row.get("code").toString(), path(row));
        }
        return paths;
    }

    private static List<String> path(Map<String, Object> row) {
        return ((ArrayValue) row.get("codes")).asList().stream().map(Object::toString).toList();
    }

    private static LocalDate date(Object epochMillis) {
        long millis = ((Number) epochMillis).longValue();
        return millis <= 0 ? null : Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate();
    }
}
