package org.egov.fieldwatch.api;

import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.RuleLearning;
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

    /** @param limit one of the options, when the manager prefers another one than the suggested. Null: the suggested one */
    public Suggestion decide(long id, Decision decision, Integer limit, String note, Viewer viewer) {
        Suggestion s = find(id);
        boolean accept = decision == Decision.ACCEPT;
        if (!accept && (note == null || note.isBlank())) throw new ApiException(400, "MISSING_FIELD", "Say why you reject this rule.", "workflow.comments");
        int chosen = limit == null ? s.limitValue() : limit;
        if (s.options().stream().noneMatch(o -> o.limit() == chosen)) {
            throw new ApiException(400, "BAD_LIMIT", "Choose one of the limits that were checked.", "Suggestion.limit");
        }
        if (!learning.decide(s, accept, chosen, viewer, note)) {
            throw new ApiException(409, "CHANGED", "This suggestion was already decided. Reload the page.");
        }
        return find(id);
    }

    private Suggestion find(long id) {
        return learning.suggestions().stream().filter(s -> s.id() == id).findFirst()
                .orElseThrow(() -> new ApiException(404, "NOT_FOUND", "Suggestion not found."));
    }
}
