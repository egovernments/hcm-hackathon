package org.egov.hcm.report.adapter.projecttree;

import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.springframework.stereotype.Component;

@Component
public class BoundaryChildren {

    private final AnalyticsStorePort store;
    private final String sql;
    private final String level;

    public BoundaryChildren(AnalyticsStorePort store, ProjectTree tree) {
        this.store = store;
        this.sql = """
                SELECT DISTINCT codes[{scope_level:UInt8} + 1] AS code
                FROM %s
                WHERE length(codes) > {scope_level:UInt8} AND has({scope_codes:Array(String)}, codes[{scope_level:UInt8}])
                ORDER BY code""".formatted(tree.projects());
        this.level = """
                SELECT DISTINCT codes[{level:UInt8}] AS code
                FROM %s
                WHERE length(codes) >= {level:UInt8} AND has({scope_codes:Array(String)}, codes[{scope_level:UInt8}])
                ORDER BY code""".formatted(tree.projects());
    }

    public List<String> at(ResolvedScope scope, int wanted) {
        return store.list(scope, level, Map.of("level", wanted)).stream().map(row -> row.get("code").toString()).toList();
    }

    public List<String> of(ResolvedScope parent) {
        return store.list(parent, sql, Map.of()).stream().map(row -> row.get("code").toString()).toList();
    }
}
