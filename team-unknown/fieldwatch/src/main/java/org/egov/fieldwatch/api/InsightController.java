package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import org.egov.fieldwatch.ai.Insights;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** AI insights: patterns across flags, for a supervisor to accept or reject. An insight never changes a flag by itself. */
@RestController
@Tag(name = "4. AI insights")
class InsightController {
    enum Status { OPEN, ACCEPTED, REJECTED }

    enum Decision { ACCEPT, REJECT }

    enum RejectReason { NOT_USEFUL, WRONG_CAUSE, ALREADY_KNOWN, NOT_A_PROBLEM, OTHER }

    record DecisionRequest(@NotNull Decision decision, RejectReason reasonCode, @Size(max = 500) String note) {}

    /** aiOn is false when only standard insights are made. When running turns false and lastRun is the same run, no flag had changed. */
    record InsightList(Instant asOf, boolean aiOn, boolean mayRun, boolean running, Insights.Run lastRun, List<Insights.Insight> items) {}

    record Started(int started) {}

    private final Insights insights;

    InsightController(Insights insights) {
        this.insights = insights;
    }

    @GetMapping("/api/insights")
    @Operation(summary = "Insights in the signed-in user's areas, most important first",
            description = "source is CLAUDE or STANDARD. SUPPORT_NEEDED is shown only to levels 2 and 3, and never to the supervisor it is about.")
    InsightList list(@RequestParam(defaultValue = "OPEN") Status status,
                     @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return new InsightList(insights.now(), insights.usesClaude(), insights.mayRun(viewer), insights.isRunning(viewer), insights.lastRun(viewer).orElse(null),
                insights.list(viewer, status.name()));
    }

    @PostMapping("/api/insights/run")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @Operation(summary = "Analyse the user's districts now (levels 2 and 3)",
            description = "Returns at once. GET /api/insights shows running: true until it is done. Nothing runs when no flag has changed.")
    Started run(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        if (!insights.mayRun(viewer)) throw new ApiException(403, "NOT_ALLOWED", "Only district supervisors and campaign managers can start this.");
        return new Started(insights.run(viewer));
    }

    @PostMapping("/api/insights/{id}/decision")
    @Operation(summary = "Accept or reject an insight. The next run learns from it.", description = "A rejection needs a reason_code.")
    Insights.Insight decide(@PathVariable long id, @Valid @RequestBody DecisionRequest request,
                            @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        insights.find(id, viewer).orElseThrow(InsightController::notFound);
        boolean accepted = request.decision() == Decision.ACCEPT;
        if (!accepted && request.reasonCode() == null) {
            throw new ApiException(422, "MISSING_FIELD", "Fill in the missing fields first.", "reason_code");
        }
        if (!insights.decide(id, accepted, request.reasonCode() == null ? null : request.reasonCode().name(), request.note(), viewer)) {
            throw new ApiException(409, "CHANGED", "This insight was already decided or replaced. Reload the list.");
        }
        return insights.find(id, viewer).orElseThrow(InsightController::notFound);
    }

    private static ApiException notFound() {
        return new ApiException(404, "NOT_FOUND", "Insight not found.");
    }
}
