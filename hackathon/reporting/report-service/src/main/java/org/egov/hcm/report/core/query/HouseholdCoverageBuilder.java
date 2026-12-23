package org.egov.hcm.report.core.query;

import java.util.Set;

final class HouseholdCoverageBuilder implements DatasetBuilder {

    static final String DISTRIBUTION = "household-distribution";

    @Override
    public Set<String> tables() {
        return Set.of(DISTRIBUTION);
    }

    @Override
    public Set<String> filters() {
        return Set.of("date_range");
    }

    @Override
    public String relation(QueryBuilder.Build build) {
        String levels = String.join(", ", build.levels());
        String scope = build.scope("");
        String joinOn = String.join(" AND ", build.levels().stream().map(level -> "d." + level + " = r." + level).toList());
        return "SELECT r.tenant_id AS tenant_id, r.campaign_number AS campaign_number, "
                + String.join(", ", build.levels().stream().map(level -> "r." + level + " AS " + level).toList())
                + ", r.household_registered AS household_registered, r.population_registered AS population_registered,"
                + " r.bednets_assigned AS bednets_assigned, d.household_distributed AS household_distributed,"
                + " d.population_distributed AS population_distributed, d.bednets_distributed AS bednets_distributed"
                + "\nFROM (SELECT tenant_id, campaign_number, " + levels + ", uniqExact(household_ref) AS household_registered,"
                + " sum(member_count) AS population_registered, sum(required_bednets) AS bednets_assigned"
                + " FROM " + build.mainTable() + " WHERE " + scope + build.dateRange("registration_date")
                + " GROUP BY tenant_id, campaign_number, " + levels + ") AS r"
                + "\nLEFT JOIN (SELECT " + levels + ", uniqExact(household_ref) AS household_distributed,"
                + " sum(member_count) AS population_distributed, sum(quantity) AS bednets_distributed"
                + " FROM " + build.configuredTable(DISTRIBUTION) + " WHERE " + scope
                + " AND administration_status = 'ADMINISTRATION_SUCCESS'" + build.dateRange("distribution_date")
                + " GROUP BY " + levels + ") AS d ON " + joinOn;
    }
}
