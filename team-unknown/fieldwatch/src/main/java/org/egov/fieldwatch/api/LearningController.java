package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.egov.fieldwatch.ai.RuleLearning;
import org.egov.fieldwatch.ai.RuleMemory.Learned;
import org.egov.fieldwatch.ai.RuleSuggestions.Run;
import org.egov.fieldwatch.ai.RuleSuggestions.Suggestion;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Rules learned from a campaign, for a campaign manager to accept or reject. */
@RestController
@Tag(name = "5. Learning rules")
class LearningController {
    enum Decision { ACCEPT, REJECT }

    /** limit: one of the options, when the manager prefers another one than the suggested. */
    record DecisionRequest(@NotNull Decision decision, Integer limit, @Size(max = 500) String note) {}

    /**
     * agent: whether the AI agent is connected. Without it the engine picks by counting.
     * suggestions are this campaign's own. memory is what earlier campaigns of the same state decided.
     */
    record Learning(String campaign, boolean ready, boolean agent, Run lastRun, List<Suggestion> suggestions, List<Learned> memory) {}

    private final RuleLearning learning;

    LearningController(RuleLearning learning) {
        this.learning = learning;
    }

    @GetMapping("/api/learning")
    @Operation(summary = "Suggested rules and what was decided (campaign managers)",
            description = "An accepted rule is used when the engine runs another campaign than the one it was learned from.")
    Learning get(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        managersOnly(viewer);
        return new Learning(learning.campaign(), learning.isReady(), learning.hasAgent(), learning.lastRun().orElse(null), learning.suggestions(),
                learning.memory());
    }

    @PostMapping("/api/learning/run")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @Operation(summary = "Start the end-of-campaign analysis (campaign managers)", description = "Returns at once. The analysis runs in the "
            + "background: ask GET /api/learning until last_run.status is DONE or FAILED. Replaces suggestions nobody has decided on.")
    Learning run(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        managersOnly(viewer);
        if (!learning.isReady()) throw new ApiException(409, "NOT_READY", "The campaign data is not loaded yet.");
        if (!learning.start(viewer)) throw new ApiException(409, "BUSY", "An analysis is already running. Please wait for it.");
        return get(viewer);
    }

    @PostMapping("/api/learning/{id}/decision")
    @Operation(summary = "Accept or reject a suggested rule (campaign managers)", description = "A rejection needs a note.")
    Suggestion decide(@PathVariable long id, @Valid @RequestBody DecisionRequest request,
                      @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        managersOnly(viewer);
        Suggestion s = find(id);
        boolean accept = request.decision() == Decision.ACCEPT;
        if (!accept && (request.note() == null || request.note().isBlank())) {
            throw new ApiException(422, "MISSING_FIELD", "Say why you reject this rule.", "note");
        }
        int limit = request.limit() == null ? s.limitValue() : request.limit();
        if (s.options().stream().noneMatch(o -> o.limit() == limit)) {
            throw new ApiException(422, "BAD_LIMIT", "Choose one of the limits that were checked.", "limit");
        }
        if (!learning.decide(s, accept, limit, viewer, request.note())) {
            throw new ApiException(409, "CHANGED", "This suggestion was already decided. Reload the page.");
        }
        return find(id);
    }

    private Suggestion find(long id) {
        return learning.suggestions().stream().filter(s -> s.id() == id).findFirst()
                .orElseThrow(() -> new ApiException(404, "NOT_FOUND", "Suggestion not found."));
    }

    private static void managersOnly(Viewer viewer) {
        if (!RuleLearning.mayDecide(viewer)) throw new ApiException(403, "NOT_ALLOWED", "Only campaign managers can do this.");
    }
}
