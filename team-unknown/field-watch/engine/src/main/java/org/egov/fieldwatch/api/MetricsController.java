package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** How each rule is doing in the viewer's own areas. Counts are per rule only, never per worker or per supervisor. */
@RestController
@Tag(name = "3. Metrics")
class MetricsController {
    /** A median over fewer flags than this says little, so it is left empty. */
    private static final int MIN_FOR_MEDIAN = 5;

    // Times run from the moment the flag was raised (detected_at), in campaign time.
    // A flag dismissed straight from NEW was never reviewed, and a dismissed flag was never closed.
    private static final String SQL = """
            WITH handled AS (
              SELECT f.rule_id, f.status,
                     extract(epoch FROM e.reviewed_at - f.detected_at) / 60 AS review_minutes,
                     extract(epoch FROM e.closed_at - f.detected_at) / 60 AS close_minutes
              FROM flag f
              LEFT JOIN (
                SELECT flag_id, min(at) FILTER (WHERE to_status = 'IN_REVIEW') AS reviewed_at,
                       min(at) FILTER (WHERE to_status = 'CLOSED') AS closed_at
                FROM flag_event GROUP BY flag_id) e ON e.flag_id = f.id
              WHERE (:from::date IS NULL OR f.day >= :from::date)
                AND (:to::date IS NULL OR f.day <= :to::date)
                AND EXISTS (SELECT 1 FROM unnest(:areas::text[]) AS mine(path) WHERE starts_with(f.area_path, mine.path)))
            SELECT rule_id, count(*) AS raised,
                   count(*) FILTER (WHERE status NOT IN ('CLOSED', 'DISMISSED')) AS open,
                   count(*) FILTER (WHERE status IN ('VALIDATED', 'ACTION', 'CLOSED')) AS confirmed,
                   count(*) FILTER (WHERE status = 'DISMISSED') AS dismissed,
                   round(100.0 * count(*) FILTER (WHERE status = 'DISMISSED') / count(*), 1) AS dismissal_pct,
                   CASE WHEN count(review_minutes) >= :min THEN
                     round((percentile_cont(0.5) WITHIN GROUP (ORDER BY review_minutes))::numeric, 1) END AS review_median,
                   CASE WHEN count(close_minutes) >= :min THEN
                     round((percentile_cont(0.5) WITHIN GROUP (ORDER BY close_minutes))::numeric, 1) END AS close_median
            FROM handled GROUP BY rule_id ORDER BY rule_id""";

    /** confirmed counts VALIDATED, ACTION and CLOSED, so a confirmed flag that is not closed yet is also in open. */
    public record RuleMetrics(String ruleId, long raised, long open, long confirmed, long dismissed,
                              BigDecimal dismissalPct, BigDecimal medianMinutesToReview, BigDecimal medianMinutesToClose) {}

    private final JdbcClient db;

    MetricsController(JdbcClient db) {
        this.db = db;
    }

    @GetMapping("/api/metrics")
    @Operation(summary = "Counts, dismissal rate and median times per rule",
            description = "Covers the signed-in user's areas. from and to are campaign days, both included. dismissal_pct is the share of raised flags. "
                    + "A median is null when fewer than 5 flags have that time.")
    List<RuleMetrics> metrics(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
                              @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        if (from != null && to != null && from.isAfter(to)) {
            throw new ApiException(422, "INVALID", "The first day is after the last day.", "from", "to");
        }
        return db.sql(SQL).param("from", from).param("to", to).param("min", MIN_FOR_MEDIAN)
                .param("areas", viewer.areaArray())
                .query((rs, n) -> new RuleMetrics(rs.getString("rule_id"), rs.getLong("raised"), rs.getLong("open"),
                        rs.getLong("confirmed"), rs.getLong("dismissed"), rs.getBigDecimal("dismissal_pct"),
                        rs.getBigDecimal("review_median"), rs.getBigDecimal("close_median"))).list();
    }
}
