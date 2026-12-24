package org.egov.fieldwatch.api;

import java.util.List;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.RuleLearning;
import org.egov.fieldwatch.ai.RuleOptions;
import org.egov.fieldwatch.ai.RuleSuggestions.Suggestion;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.stereotype.Service;

/** Starting the end-of-campaign analysis, and the campaign manager's decision about what it suggests. */
@Service
@RequiredArgsConstructor
public class SuggestionService {
    public enum Decision { ACCEPT, REJECT }

    private final RuleLearning learning;

    public void start(Viewer viewer) {
        if (!learning.isReady()) throw new ApiException(503, "NOT_READY", "The campaign data is not loaded yet.");
        if (!learning.start(viewer)) throw new ApiException(503, "BUSY", "An analysis is already running. Please wait for it.");
    }

    /**
     * @param limit one of the options, when the manager prefers another one than the suggested. Null: the suggested one
     * @param areas where to use it. Null or empty: in every area. Each one must have enough answers and keep every confirmed flag
     */
    public Suggestion decide(long id, Decision decision, Integer limit, List<String> areas, String note, Viewer viewer) {
        Suggestion s = find(id);
        boolean accept = decision == Decision.ACCEPT;
        if (!accept && (note == null || note.isBlank())) throw new ApiException(400, "MISSING_FIELD", "Say why you reject this rule.", "workflow.comments");
        int chosen = limit == null ? s.limitValue() : limit;
        RuleOptions.Limit option = s.options().stream().filter(o -> o.limit() == chosen).findFirst()
                .orElseThrow(() -> new ApiException(400, "BAD_LIMIT", "Choose one of the limits that were checked.", "Suggestion.limit"));
        List<String> where = areas == null ? List.of() : areas.stream().distinct().sorted().toList();
        if (where.isEmpty() && Boolean.FALSE.equals(option.allAreas())) {
            throw new ApiException(400, "BAD_AREA", "This limit would hide confirmed problems in some areas. Choose the areas to use it in.", "Suggestion.inAreas");
        }
        for (String area : where) {
            String problem = areaProblem(s, chosen, area);
            if (problem != null) throw new ApiException(400, "BAD_AREA", problem, "Suggestion.inAreas");
        }
        if (!learning.decide(s, accept, chosen, where, viewer, note)) {
            throw new ApiException(409, "CHANGED", "This suggestion was already decided. Reload the page.");
        }
        return find(id);
    }

    /** Null when the area may have the limit as its own. */
    private String areaProblem(Suggestion s, int limit, String area) {
        if (s.evidence() == null || !learning.mayHaveAreaLimits(s.ruleId())) return "This rule is the same in every area.";
        RuleOptions.AreaFacts facts = s.evidence().areas().stream().filter(a -> a.area().equals(area)).findFirst().orElse(null);
        if (facts == null) return "No flags of this rule were decided in " + area + ".";
        if (!facts.enough()) return area + " has too few answers, or too few supervisors, for a limit of its own.";
        boolean usable = facts.options().stream().anyMatch(o -> o.limit() == limit && o.usable());
        return usable ? null : "In " + area + " a limit of " + limit + " would hide a confirmed problem, or is too far from the state's limit.";
    }

    private Suggestion find(long id) {
        return learning.suggestions().stream().filter(s -> s.id() == id).findFirst()
                .orElseThrow(() -> new ApiException(404, "NOT_FOUND", "Suggestion not found."));
    }
}
