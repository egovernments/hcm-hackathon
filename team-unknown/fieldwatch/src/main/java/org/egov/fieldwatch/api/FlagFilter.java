package org.egov.fieldwatch.api;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Set;

/** Which flags to list. An empty set or a null means: any. changedSince is server time, not campaign time. */
public record FlagFilter(Set<Long> ids, Set<String> ruleIds, Set<String> status, Set<String> severity, String area, Boolean escalated,
                         LocalDate from, LocalDate to, Instant changedSince, Set<Long> analyses) {

    /** The conditions for a query that calls the flag table f, each starting with AND. Their values go into params. */
    public String conditions(Map<String, Object> params) {
        StringBuilder sql = new StringBuilder();
        if (!status.isEmpty()) add(sql, params, " AND f.status IN (:status)", "status", status);
        if (!severity.isEmpty()) add(sql, params, " AND f.severity IN (:severity)", "severity", severity);
        if (!ids.isEmpty()) add(sql, params, " AND f.id IN (:ids)", "ids", ids);
        if (!ruleIds.isEmpty()) add(sql, params, " AND f.rule_id IN (:rules)", "rules", ruleIds);
        if (!analyses.isEmpty()) add(sql, params, " AND f.analysis_id IN (:analyses)", "analyses", analyses);
        if (area != null) add(sql, params, " AND starts_with(f.area_path, :area)", "area", area);
        if (escalated != null) add(sql, params, " AND (f.level > 1) = :escalated", "escalated", escalated);
        if (from != null) add(sql, params, " AND f.day >= :from", "from", from);
        if (to != null) add(sql, params, " AND f.day <= :to", "to", to);
        if (changedSince != null) add(sql, params, " AND f.changed_at > :since", "since", changedSince.atOffset(ZoneOffset.UTC));
        return sql.toString();
    }

    private static void add(StringBuilder sql, Map<String, Object> params, String clause, String name, Object value) {
        sql.append(clause);
        params.put(name, value);
    }
}
