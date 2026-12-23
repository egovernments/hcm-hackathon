package org.egov.hcm.report.core.query;

import static org.egov.hcm.report.port.AnalyticsStorePort.CAMPAIGN;
import static org.egov.hcm.report.port.AnalyticsStorePort.SCOPE_CODES;
import static org.egov.hcm.report.port.AnalyticsStorePort.TENANT;

import java.util.Map;
import java.util.Set;
import org.egov.hcm.report.core.spec.FilterSetting;
import org.egov.hcm.report.error.ReportException;

final class RegistrationAnomaliesBuilder implements DatasetBuilder {

    static final String CELLS = "registration-cells";
    private static final String THRESHOLD = "per_minute_threshold";
    private static final String RADIUS = "radius_m";

    @Override
    public Set<String> tables() {
        return Set.of(CELLS);
    }

    @Override
    public Set<String> filters() {
        return Set.of("date_range", THRESHOLD, RADIUS);
    }

    @Override
    public Set<String> notAdditive() {
        return Set.of("max_registrations_in_1_minute", "max_registrations_within_radius");
    }

    @Override
    public String relation(QueryBuilder.Build build) {
        FilterSetting radius = build.filter(RADIUS);
        if (radius != null && radius.explicit()) {
            throw ReportException.invalidSpec("The radius is fixed by the prepared table and cannot be chosen.",
                    Map.of("field", "filters." + RADIUS));
        }
        FilterSetting threshold = build.filter(THRESHOLD);
        if (threshold == null) {
            throw ReportException.invalidSpec("This report needs a per-minute threshold.", Map.of("field", "filters." + THRESHOLD));
        }
        String over = "households >= " + build.bind("UInt32", threshold.values().getFirst());
        String levels = String.join(", ", build.levels());
        String scope = build.scope("");
        String minutes = build.mainTable();
        int scopeLevel = build.spec().scope().level();
        String cellScope = scopeLevel == 1 ? ""
                : " AND has(" + SCOPE_CODES + ", "
                        + build.levels().get(scopeLevel - 1) + ")";
        return "SELECT m.tenant_id AS tenant_id, m.campaign_number AS campaign_number, "
                + String.join(", ", build.levels().stream().map(level -> "m." + level + " AS " + level).toList())
                + ", m.user_name AS user_name, m.max_per_minute AS max_registrations_in_1_minute,"
                + " m.minutes_over AS minutes_over_threshold, m.times_over AS times_over_threshold,"
                + " m.total AS total_registrations, c.max_in_cell AS max_registrations_within_radius, c.coordinates AS coordinates"
                + "\nFROM (SELECT tenant_id, campaign_number, user_id, " + levels + ", max(user_name) AS user_name,"
                + " max(households) AS max_per_minute, countIf(" + over + ") AS minutes_over,"
                + " arraySort(groupArrayIf(toTimeZone(minute, " + build.timezone() + "), " + over + ")) AS times_over,"
                + " sum(households) AS total FROM " + minutes + " WHERE " + scope + build.dateRange("minute")
                + " GROUP BY tenant_id, campaign_number, user_id, " + levels + ") AS m"
                + "\nLEFT JOIN (SELECT user_id, max(households) AS max_in_cell,"
                + " argMax(concat(toString(centre_latitude), ',', toString(centre_longitude)), households) AS coordinates"
                + " FROM " + build.configuredTable(CELLS)
                + " WHERE tenant_id = " + TENANT
                + " AND campaign_number = " + CAMPAIGN + cellScope
                + " AND user_id IN (SELECT user_id FROM " + minutes + " WHERE " + scope + ")"
                + " GROUP BY user_id) AS c ON c.user_id = m.user_id";
    }
}
