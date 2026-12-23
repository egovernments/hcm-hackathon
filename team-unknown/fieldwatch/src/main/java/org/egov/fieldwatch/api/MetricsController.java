package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The scoreboard: how flags in the viewer's own areas are handled, in total, per rule and per area.
 * Never per worker or per supervisor. Field names match what the dashboard's scoreboard reads (team-unknown/fieldwatch-ui).
 */
@RestController
@Tag(name = "3. Metrics")
class MetricsController {

    // Review and close times run from the moment the flag was raised (detected_at), in campaign time.
    // A flag dismissed straight from NEW was never reviewed, and a dismissed flag was never closed.
    // Grouping sets give the total, one row per rule and one row per area. The total is there even without flags.
    private static final String SQL = """
            WITH handled AS (
              SELECT f.rule_id, f.area_path, f.status, f.level,
                     extract(epoch FROM f.detected_at - f.event_at) / 60 AS flag_minutes,
                     extract(epoch FROM e.reviewed_at - f.detected_at) / 60 AS review_minutes,
                     extract(epoch FROM e.closed_at - f.detected_at) / 60 AS close_minutes
              FROM flag f
              LEFT JOIN (
                SELECT flag_id, min(at) FILTER (WHERE to_status = 'IN_REVIEW') AS reviewed_at,
                       min(at) FILTER (WHERE to_status = 'CLOSED') AS closed_at
                FROM flag_event GROUP BY flag_id) e ON e.flag_id = f.id
              WHERE (:from::date IS NULL OR f.day >= :from::date)
                AND (:to::date IS NULL OR f.day <= :to::date)
                AND EXISTS (SELECT 1 FROM unnest(:areas::text[]) AS mine(path) WHERE starts_with(f.area_path, mine.path))),
            counts AS (
              SELECT rule_id, area_path, count(*) AS raised,
                     count(*) FILTER (WHERE status NOT IN ('CLOSED', 'DISMISSED')) AS open,
                     count(*) FILTER (WHERE status IN ('VALIDATED', 'ACTION', 'CLOSED')) AS confirmed,
                     count(*) FILTER (WHERE status = 'CLOSED') AS closed,
                     count(*) FILTER (WHERE status = 'DISMISSED') AS dismissed,
                     count(*) FILTER (WHERE level > 1) AS escalated,
                     count(*) FILTER (WHERE rule_id = 'R-SKIP-01' AND status NOT IN ('CLOSED', 'DISMISSED')) AS coverage_gaps,
                     CASE WHEN count(flag_minutes) >= :min THEN
                       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY flag_minutes))::numeric, 1) END AS flag_median,
                     CASE WHEN count(review_minutes) >= :min THEN
                       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY review_minutes))::numeric, 1) END AS review_median,
                     CASE WHEN count(close_minutes) >= :min THEN
                       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY close_minutes))::numeric, 1) END AS close_median
              FROM handled GROUP BY GROUPING SETS ((), (rule_id), (area_path)))
            SELECT c.*, round(1.0 * dismissed / nullif(confirmed + dismissed, 0), 3) AS dismissal_rate,
                   newest.body->>'title' AS title, newest.body->>'severity' AS severity
            FROM counts c
            LEFT JOIN (
              SELECT DISTINCT ON (rule_id) rule_id, body FROM rule_version ORDER BY rule_id, version DESC) newest USING (rule_id)
            ORDER BY rule_id, area_path""";

    /**
     * confirmed counts VALIDATED, ACTION and CLOSED, so a confirmed flag that is not closed yet is also in open.
     * dismissalRate (0 to 1) is dismissed / (confirmed + dismissed): undecided flags are left out, and it is null when
     * none are decided.
     */
    public record Total(long flagsRaised, long open, long confirmed, long closed, long dismissed, long escalated,
                        BigDecimal dismissalRate, BigDecimal medianEventToFlagMin, BigDecimal medianFlagToReviewMin,
                        BigDecimal medianFlagToCloseMin) {}

    /** title and severity come from the newest version of the rule. */
    public record RuleRow(String ruleId, String title, String severity, long flags, long open, long confirmed, long closed,
                          long dismissed, BigDecimal dismissalRate, BigDecimal medianFlagToReviewMin,
                          BigDecimal medianFlagToCloseMin) {}

    /** coverageGaps counts open R-SKIP-01 flags. */
    public record AreaRow(String areaPath, long open, long confirmed, long closed, long dismissed, long escalated,
                          BigDecimal dismissalRate, long coverageGaps, BigDecimal medianFlagToCloseMin) {}

    public record Metrics(Instant asOf, Total current, List<RuleRow> byRule, List<AreaRow> byArea) {}

    private final JdbcClient db;
    private final CampaignDay day;
    /** A median over fewer flags than this says little, so it is left empty. */
    private final int minForMedian;

    MetricsController(JdbcClient db, CampaignDay day, @Value("${fieldwatch.metrics.min-for-median}") int minForMedian) {
        this.db = db;
        this.day = day;
        this.minForMedian = minForMedian;
    }

    @GetMapping("/api/metrics")
    @Operation(summary = "Counts, dismissal rate and median times: in total, per rule and per area",
            description = "Covers the signed-in user's areas. from and to are campaign days, both included. "
                    + "dismissal_rate is dismissed / (confirmed + dismissed), from 0 to 1, or null when no flag is decided. "
                    + "Medians are in minutes, and null when fewer than fieldwatch.metrics.min-for-median (5) flags have that time or while the replay clock stands still.")
    Metrics metrics(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
                    @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        if (from != null && to != null && from.isAfter(to)) {
            throw new ApiException(422, "INVALID", "The first day is after the last day.", "from", "to");
        }
        List<Total> total = new ArrayList<>();
        List<RuleRow> rules = new ArrayList<>();
        List<AreaRow> areas = new ArrayList<>();
        db.sql(SQL).param("from", from).param("to", to).param("min", day.standsStill() ? Integer.MAX_VALUE : minForMedian).param("areas", viewer.areaArray())
                .query(rs -> {
                    String rule = rs.getString("rule_id"), area = rs.getString("area_path");
                    long open = rs.getLong("open"), confirmed = rs.getLong("confirmed"), closed = rs.getLong("closed");
                    long raised = rs.getLong("raised"), dismissed = rs.getLong("dismissed"), escalated = rs.getLong("escalated");
                    BigDecimal rate = rs.getBigDecimal("dismissal_rate");
                    BigDecimal review = rs.getBigDecimal("review_median"), close = rs.getBigDecimal("close_median");
                    if (rule != null) {
                        rules.add(new RuleRow(rule, rs.getString("title"), rs.getString("severity"), raised, open, confirmed,
                                closed, dismissed, rate, review, close));
                    } else if (area != null) {
                        areas.add(new AreaRow(area, open, confirmed, closed, dismissed, escalated, rate,
                                rs.getLong("coverage_gaps"), close));
                    } else {
                        total.add(new Total(raised, open, confirmed, closed, dismissed, escalated, rate,
                                rs.getBigDecimal("flag_median"), review, close));
                    }
                });
        return new Metrics(day.now(), total.get(0), rules, areas);
    }
}
