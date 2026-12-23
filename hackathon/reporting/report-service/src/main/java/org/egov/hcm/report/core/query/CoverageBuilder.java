package org.egov.hcm.report.core.query;

import java.util.Map;
import java.util.Set;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.spec.FilterSetting;
import org.egov.hcm.report.error.ReportException;

final class CoverageBuilder implements DatasetBuilder {

    static final String TARGETS = "coverage-targets";
    static final String REACHED = "coverage-reached";
    private static final String CYCLE_COLUMN = "cycle";
    private static final String COUNTED = """
             AND delivered_to = 'INDIVIDUAL' AND administration_status = 'ADMINISTRATION_SUCCESS' AND cycle_index > 0""";

    @Override
    public Set<String> tables() {
        return Set.of(TARGETS, REACHED);
    }

    @Override
    public Set<String> filters() {
        return Set.of("date_range", "cycle");
    }

    @Override
    public String relation(QueryBuilder.Build build) {
        String levels = String.join(", ", build.levels());
        String scope = build.scope("");
        FilterSetting cycle = build.filter(FilterType.CYCLE);
        boolean byCycle = build.sheet().column(CYCLE_COLUMN).isPresent();
        if (!byCycle && (cycle == null || cycle.values().size() != 1)) {
            throw ReportException.invalidSpec("Without the cycle column, choose exactly one cycle: targets are per cycle.",
                    Map.of("field", "filters.cycle"));
        }
        String cycles = cycle != null ? build.bind("Array(Int64)", cycle.values())
                : "(SELECT arraySort(groupUniqArray(toInt64(cycle_index))) FROM " + build.configuredTable(REACHED)
                        + " WHERE " + scope + COUNTED + ")";
        String reachedWhere = scope + COUNTED + " AND has(" + cycles + ", toInt64(cycle_index))"
                + build.dateRange("event_date");
        String joinOn = build.levels().stream().map(level -> "r." + level + " = t." + level)
                .reduce("r.cycle = c.cycle", (a, b) -> a + " AND " + b);
        return "SELECT t.tenant_id AS tenant_id, t.campaign_number AS campaign_number, "
                + String.join(", ", build.levels().stream().map(level -> "t." + level + " AS " + level).toList())
                + ", c.cycle AS cycle, t.target AS target, r.reached AS reached, r.quantity AS quantity"
                + "\nFROM (SELECT tenant_id, campaign_number, " + levels + ", sum(target_population) AS target"
                + " FROM " + build.configuredTable(TARGETS)
                + " WHERE " + scope + " AND target_type = 'INDIVIDUAL' AND node_level = "
                + build.bind("UInt8", build.sheet().boundaryLevel())
                + " GROUP BY tenant_id, campaign_number, " + levels + ") AS t"
                + "\nCROSS JOIN (SELECT arrayJoin(" + cycles + ") AS cycle) AS c"
                + "\nLEFT JOIN (SELECT " + levels + ", toInt64(cycle_index) AS cycle,"
                + " uniqExactMerge(administered_uniq) AS reached, sum(resource_quantity_sum) AS quantity"
                + " FROM " + build.configuredTable(REACHED) + " WHERE " + reachedWhere
                + " GROUP BY " + levels + ", cycle) AS r ON " + joinOn;
    }
}
