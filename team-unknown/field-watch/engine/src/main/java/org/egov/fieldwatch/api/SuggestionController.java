package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.learn.LimitAdvisor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The rules in use, and better limits suggested from dismissed flags. */
@RestController
@Tag(name = "Rules and suggested limits")
class SuggestionController {
    /** Flags of this rule in the viewer's areas. dismissal_rate is dismissed out of checked (confirmed or dismissed) flags. */
    record Stats(int flags, int open, int closed, int dismissed, BigDecimal dismissalRate, Map<String, Integer> dismissReasons) {}

    /** tunable stays empty until a limit can be changed by hand, so the dashboard shows no edit button that would fail. */
    record RuleView(String ruleId, int version, String check, String title, String severity, boolean enabled, String explanation,
                    Map<String, Object> params, String thresholdParam, String unit, List<Object> tunable, String innocentReason,
                    String approvedBy, Instant approvedAt, Stats stats, int pendingSuggestions) {}

    record RuleList(int rulesVersion, List<RuleView> items) {}

    record DecisionRequest(@NotNull SuggestionService.Decision decision, @Size(max = 500) String note) {}

    record Decided(SuggestionService.Suggestion suggestion, RuleView rule) {}

    enum Show { PENDING, ALL }

    private record Approval(String by, Instant at) {}

    private final SuggestionService suggestions;
    private final RuleBook rules;
    private final JdbcClient db;

    SuggestionController(SuggestionService suggestions, RuleBook rules, JdbcClient db) {
        this.suggestions = suggestions;
        this.rules = rules;
        this.db = db;
    }

    @GetMapping("/api/rules")
    @Operation(summary = "The version of every rule in use now, with its dismissal history")
    RuleList rules(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        List<SuggestionService.Suggestion> pending = suggestions.list(false);
        List<RuleView> items = rules.active().stream().map(r -> view(r, pending, viewer)).toList();
        return new RuleList(items.stream().mapToInt(RuleView::version).max().orElse(0), items);
    }

    @GetMapping("/api/suggestions")
    @Operation(summary = "Better limits suggested from dismissed flags. Undecided ones only, unless decision=ALL")
    List<SuggestionService.Suggestion> suggestions(@RequestParam(defaultValue = "PENDING") Show decision) {
        return suggestions.list(decision == Show.ALL);
    }

    @PostMapping("/api/suggestions/{id}/decision")
    @Operation(summary = "Approve or reject a suggestion. Approving saves a new rule version. Needs level 2 or 3")
    Decided decide(@PathVariable long id, @Valid @RequestBody DecisionRequest request,
                   @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        SuggestionService.Suggestion decided = suggestions.decide(id, request.decision(), request.note(), viewer);
        if (request.decision() == SuggestionService.Decision.REJECT) return new Decided(decided, null);
        List<SuggestionService.Suggestion> pending = suggestions.list(false);
        return new Decided(decided, rules.active().stream().filter(r -> r.id().equals(decided.ruleId())).findFirst()
                .map(r -> view(r, pending, viewer)).orElseThrow());
    }

    private RuleView view(Rule r, List<SuggestionService.Suggestion> pending, Viewer viewer) {
        LimitAdvisor.Limit limit = LimitAdvisor.limitOf(r).orElse(new LimitAdvisor.Limit(null, null));
        Approval approval = db.sql("SELECT approved_by, approved_at FROM rule_version WHERE rule_id = ? AND version = ? AND approved_by IS NOT NULL")
                .params(r.id(), r.version()).query((rs, n) -> new Approval(rs.getString(1), rs.getTimestamp(2).toInstant()))
                .optional().orElse(new Approval(null, null));
        return new RuleView(r.id(), r.version(), r.check(), r.title(), r.severity(), r.enabled(), r.explanation(), r.params(),
                limit.param(), limit.unit(), List.of(), r.innocentReason(), approval.by(), approval.at(), stats(r.id(), viewer),
                (int) pending.stream().filter(s -> s.ruleId().equals(r.id())).count());
    }

    private Stats stats(String ruleId, Viewer viewer) {
        record Row(String status, String reason, int count) {}
        List<Row> rows = db.sql("""
                SELECT f.status, e.reason_code, count(*) FROM flag f
                LEFT JOIN flag_event e ON e.flag_id = f.id AND e.action = 'DISMISS'
                WHERE f.rule_id = :rule
                  AND EXISTS (SELECT 1 FROM unnest(:areas::text[]) AS mine(path) WHERE starts_with(f.area_path, mine.path))
                GROUP BY 1, 2""").param("rule", ruleId).param("areas", viewer.areaArray())
                .query((rs, n) -> new Row(rs.getString(1), rs.getString(2), rs.getInt(3))).list();
        Map<String, Integer> byStatus = new TreeMap<>(), reasons = new TreeMap<>();
        for (Row row : rows) {
            byStatus.merge(row.status(), row.count(), Integer::sum);
            if (row.reason() != null) reasons.merge(row.reason(), row.count(), Integer::sum);
        }
        int total = byStatus.values().stream().mapToInt(Integer::intValue).sum();
        int closed = byStatus.getOrDefault("CLOSED", 0), dismissed = byStatus.getOrDefault("DISMISSED", 0);
        int checked = closed + dismissed + byStatus.getOrDefault("VALIDATED", 0) + byStatus.getOrDefault("ACTION", 0);
        BigDecimal rate = checked == 0 ? null : BigDecimal.valueOf(dismissed).divide(BigDecimal.valueOf(checked), 3, RoundingMode.HALF_UP);
        return new Stats(total, total - closed - dismissed, closed, dismissed, rate, reasons);
    }
}
