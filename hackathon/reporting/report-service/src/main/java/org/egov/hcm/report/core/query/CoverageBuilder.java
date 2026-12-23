package org.egov.hcm.report.core.query;

import static org.egov.hcm.report.port.AnalyticsStorePort.CONTEXT;
import static org.egov.hcm.report.port.AnalyticsStorePort.SCOPE_CODES;
import static org.egov.hcm.report.port.AnalyticsStorePort.TENANT;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.egov.hcm.report.adapter.projecttree.ProjectTree;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.spec.FilterSetting;
import org.egov.hcm.report.error.ReportException;

final class CoverageBuilder implements DatasetBuilder {

    static final String TARGETS = "coverage-targets";
    static final String REACHED = "coverage-reached";
    static final String RESOURCES = "coverage-resources";
    private static final String QUANTITY_COLUMN = "quantity";
    private static final String CYCLE_COLUMN = "cycle";

    private final ProjectTree tree;
    private final QueryProperties.Coverage settings;

    CoverageBuilder(ProjectTree tree, QueryProperties.Coverage settings) {
        this.tree = tree;
        this.settings = settings;
    }

    @Override
    public Set<String> tables() {
        return Set.of(TARGETS, REACHED, RESOURCES);
    }

    @Override
    public Set<String> filters() {
        return Set.of("date_range", "cycle");
    }

    @Override
    public String campaign() {
        return CONTEXT;
    }

    @Override
    public String relation(QueryBuilder.Build build) {
        FilterSetting filter = build.filter(FilterType.CYCLE);
        if (build.sheet().column(CYCLE_COLUMN).isEmpty() && (filter == null || filter.values().size() != 1)) {
            throw ReportException.invalidSpec("Without the cycle column, choose exactly one cycle: targets are per cycle.",
                    Map.of("field", "filters.cycle"));
        }
        List<String> levels = build.levels();
        String chosen = filter == null ? null : build.bind("Array(Int64)", filter.values());
        String level = build.bind("UInt8", levels.size());
        String areas = "(SELECT project_id, codes FROM " + tree.projects() + " WHERE has(" + SCOPE_CODES + ", codes["
                + build.bind("UInt8", build.spec().scope().level()) + "]) AND length(codes) >= " + level + ")";
        String columns = IntStream.range(0, levels.size()).mapToObj(i -> "codes[" + (i + 1) + "] AS " + levels.get(i))
                .collect(Collectors.joining(", "));
        String cycle = "toInt64OrZero(extract(additional_details, " + build.bind("String",
                "\"key\"[ ]*:[ ]*\"" + settings.cycleField() + "\"[ ]*,[ ]*\"value\"[ ]*:[ ]*\"?([0-9]+)") + "))";
        String targets = "SELECT a.codes AS codes, sum(g.target_no) AS target FROM " + areas + " AS a"
                + "\nLEFT JOIN (SELECT project_id, target_no FROM " + build.configuredTable(TARGETS) + " FINAL"
                + " WHERE NOT is_deleted AND beneficiary_type = " + build.bind("String", settings.beneficiaryType())
                + " AND project_id IN (SELECT project_id FROM " + areas + ")) AS g ON g.project_id = a.project_id"
                + "\nWHERE length(a.codes) = " + level + " GROUP BY codes";
        String delivered = " FROM " + build.configuredTable(REACHED) + " FINAL WHERE tenant_id = " + TENANT
                + " AND NOT is_deleted AND has(" + build.bind("Array(String)", settings.deliveredStatuses()) + ", status)"
                + " AND project_id IN (SELECT project_id FROM " + areas + ")";
        String deliveries = "SELECT id, project_id, project_beneficiary_client_reference_id AS ref, " + cycle + " AS cycle, 1"
                + build.dateRange("fromUnixTimestamp64Milli(client_created_time)") + " AS in_range" + delivered;
        boolean withQuantity = build.sheet().column(QUANTITY_COLUMN).isPresent();
        String resources = !withQuantity ? "" : "\nLEFT JOIN (SELECT task_id, sum(quantity) AS quantity FROM "
                + build.configuredTable(RESOURCES) + " FINAL WHERE tenant_id = " + TENANT
                + " AND NOT is_deleted AND task_id IN (SELECT id" + delivered + ") GROUP BY task_id) AS q ON q.task_id = d.id";
        String reached = "SELECT codes, mapFromArrays(groupArray(cycle), groupArray(reached)) AS by_cycle,"
                + " mapFromArrays(groupArray(cycle), groupArray(quantity)) AS quantity_by_cycle"
                + "\nFROM (SELECT arraySlice(a.codes, 1, " + level + ") AS codes, d.cycle AS cycle,"
                + " uniqExactIf(d.ref, d.in_range) AS reached, "
                + (withQuantity ? "toInt64(sumIf(q.quantity, d.in_range))" : "0") + " AS quantity"
                + "\nFROM (" + deliveries + ") AS d INNER JOIN " + areas + " AS a ON a.project_id = d.project_id" + resources
                + "\nWHERE " + (chosen == null ? "d.cycle > 0" : "has(" + chosen + ", d.cycle)")
                + " GROUP BY codes, cycle) GROUP BY codes";
        return "SELECT " + TENANT + " AS tenant_id, " + CONTEXT + " AS campaign_number, " + columns
                + ", cycle, target, by_cycle[cycle] AS reached, "
                + (withQuantity ? "quantity_by_cycle[cycle]" : "CAST(NULL AS Nullable(Int64))") + " AS quantity"
                + "\nFROM (SELECT t.codes AS codes, t.target AS target, r.by_cycle AS by_cycle,"
                + " r.quantity_by_cycle AS quantity_by_cycle, "
                + (chosen == null ? "groupUniqArrayArray(mapKeys(r.by_cycle)) OVER ()" : chosen) + " AS cycles"
                + "\nFROM (" + targets + ") AS t\nLEFT JOIN (" + reached + ") AS r ON r.codes = t.codes)"
                + "\nARRAY JOIN cycles AS cycle";
    }
}
