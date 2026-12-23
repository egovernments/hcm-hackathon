package org.egov.hcm.report.adapter.stafftable;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.egov.hcm.report.port.AnalyticsStorePort.Caller;
import org.egov.hcm.report.port.AnalyticsStorePort.Lookup;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.ScopePort;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class StaffTableScope implements ScopePort {

    private static final String FIXTURE = "report.scope.assignment-fixture-file";
    private static final Pattern IDENTIFIER = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)?");
    private static final List<String> LEVEL_COLUMNS = List.of("level_one_code", "level_two_code", "level_three_code",
            "level_four_code", "level_five_code", "level_six_code", "level_seven_code", "level_eight_code", "level_nine_code");
    private static final String LEVELS = "[" + String.join(", ", LEVEL_COLUMNS) + "]";

    record FixtureEntry(String tenantId, String userUuid, String contextId, List<String> boundaryCodes) {
    }

    private final AnalyticsStorePort store;
    private final ConfigPort config;
    private final Map<List<String>, List<String>> fixture = new HashMap<>();
    private final String scopedPathsSql;

    public StaffTableScope(AnalyticsStorePort store, ConfigPort config,
            @Value("${report.scope.staff-table}") String staffTable,
            @Value("${report.scope.staff-user-column}") String userColumn,
            @Value("${report.scope.project-table}") String projectTable,
            @Value("${report.scope.hierarchy-table}") String hierarchyTable,
            @Value("${" + FIXTURE + "}") String fixtureFile) {
        this.store = store;
        this.config = config;
        for (String identifier : List.of(staffTable, userColumn, projectTable, hierarchyTable)) {
            if (!IDENTIFIER.matcher(identifier).matches()) {
                throw new IllegalStateException("report.scope: " + identifier + " is not a table or column name");
            }
        }
        String userAssignments = """
                FROM %s FINAL
                WHERE tenant_id = {tenant_id:String} AND %s = {user_id:String} AND NOT is_deleted"""
                .formatted(staffTable, userColumn);
        store.register(Lookup.CONTEXTS, """
                SELECT DISTINCT campaign_number AS context_id %s AND campaign_number != ''
                ORDER BY context_id""".formatted(userAssignments));
        store.register(Lookup.ASSIGNMENTS, """
                SELECT s.project_id AS project_id, s.role AS role, s.boundary_code AS boundary_code,
                       s.project_type AS project_type, c.start_ms AS start_ms, c.end_ms AS end_ms
                FROM (SELECT project_id, role, boundary_code, project_type %s
                        AND campaign_number = {context_id:String}) AS s
                CROSS JOIN (SELECT minIf(start_date, start_date > 0) AS start_ms, maxIf(end_date, end_date > 0) AS end_ms
                        FROM %s FINAL
                        WHERE tenant_id = {tenant_id:String} AND campaign_number = {context_id:String}) AS c
                ORDER BY project_id, boundary_code""".formatted(userAssignments, projectTable));
        String paths = """
                SELECT code, %s FROM %s
                ARRAY JOIN arrayIntersect(%s, {codes:Array(String)}) AS code
                WHERE tenant_id = {tenant_id:String} AND campaign_number = {context_id:String}
                  AND hierarchy_type = {hierarchy_type:String}"""
                .formatted(String.join(", ", LEVEL_COLUMNS), hierarchyTable, LEVELS);
        String pick = """

                ORDER BY code, %s
                LIMIT 1 BY code""".formatted(String.join(", ", LEVEL_COLUMNS));
        store.register(Lookup.BOUNDARY_PATHS, paths + """

                  AND {context_id:String} IN (SELECT campaign_number %s)""".formatted(userAssignments) + pick);
        scopedPathsSql = paths + """

                  AND has({scope_codes:Array(String)}, %s[{scope_level:UInt8}])""".formatted(LEVELS) + pick;
        if (fixtureFile != null && !fixtureFile.isBlank()) {
            List<FixtureEntry> entries = ConfigFileAdapter.read(fixtureFile, FIXTURE, ConfigFileAdapter.listOf(FixtureEntry.class));
            for (FixtureEntry entry : entries) {
                if (entry.tenantId() == null || entry.userUuid() == null || entry.contextId() == null
                        || entry.boundaryCodes() == null || entry.boundaryCodes().isEmpty()) {
                    throw new IllegalStateException(FIXTURE + ": every entry needs tenantId, userUuid, contextId and boundaryCodes");
                }
                if (fixture.put(List.of(entry.tenantId(), entry.userUuid(), entry.contextId()), List.copyOf(entry.boundaryCodes())) != null) {
                    throw new IllegalStateException(FIXTURE + ": duplicate entry for one tenant, user and context");
                }
            }
        }
    }

    @Override
    public List<String> contexts(String tenantId, String userUuid) {
        return store.lookup(Lookup.CONTEXTS, new Caller(tenantId, userUuid, null), Map.of()).stream()
                .map(row -> text(row, "context_id"))
                .toList();
    }

    @Override
    public Assignments assignments(String tenantId, String userUuid, String contextId) {
        Caller caller = new Caller(tenantId, userUuid, contextId);
        List<Map<String, Object>> rows = store.lookup(Lookup.ASSIGNMENTS, caller, Map.of());
        if (rows.isEmpty()) {
            return new Assignments(List.of(), null);
        }
        List<String> fixtureCodes = fixture.getOrDefault(List.of(tenantId, userUuid, contextId), List.of());
        Set<String> codes = new LinkedHashSet<>();
        for (Map<String, Object> row : rows) {
            String code = text(row, "boundary_code");
            codes.addAll(code.isBlank() ? fixtureCodes : List.of(code));
        }
        Map<String, List<String>> paths = codes.isEmpty() ? Map.of()
                : paths(store.lookup(Lookup.BOUNDARY_PATHS, caller, pathParams(codes)));
        List<Assignment> assignments = new ArrayList<>();
        String type = null;
        for (Map<String, Object> row : rows) {
            String code = text(row, "boundary_code");
            List<String> rowCodes = code.isBlank() ? fixtureCodes : List.of(code);
            if (rowCodes.isEmpty()) {
                assignments.add(new Assignment(text(row, "project_id"), text(row, "role"), null, List.of()));
            }
            for (String rowCode : rowCodes) {
                assignments.add(new Assignment(text(row, "project_id"), text(row, "role"), rowCode,
                        paths.getOrDefault(rowCode, List.of())));
            }
            if (type == null && !text(row, "project_type").isBlank()) {
                type = text(row, "project_type");
            }
        }
        Map<String, Object> first = rows.getFirst();
        return new Assignments(assignments, new Campaign(type, date(first.get("start_ms")), date(first.get("end_ms"))));
    }

    @Override
    public Map<String, List<String>> paths(ResolvedScope scope, Collection<String> codes) {
        return paths(store.list(scope, scopedPathsSql, pathParams(codes)));
    }

    private Map<String, Object> pathParams(Collection<String> codes) {
        return Map.of("codes", List.copyOf(codes), "hierarchy_type", config.hierarchyType());
    }

    private static Map<String, List<String>> paths(List<Map<String, Object>> rows) {
        Map<String, List<String>> paths = new HashMap<>();
        for (Map<String, Object> row : rows) {
            String code = text(row, "code");
            List<String> path = new ArrayList<>();
            for (String column : LEVEL_COLUMNS) {
                path.add(text(row, column));
                if (code.equals(path.getLast())) {
                    paths.put(code, List.copyOf(path));
                    break;
                }
            }
        }
        return paths;
    }

    private static String text(Map<String, Object> row, String column) {
        Object value = row.get(column);
        return value == null ? "" : value.toString();
    }

    private static LocalDate date(Object epochMillis) {
        long millis = epochMillis instanceof Number number ? number.longValue() : 0;
        return millis <= 0 ? null : Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate();
    }
}
