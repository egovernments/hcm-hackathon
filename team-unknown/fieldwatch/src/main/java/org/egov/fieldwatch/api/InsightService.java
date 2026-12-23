package org.egov.fieldwatch.api;

import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.Insights;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.stereotype.Service;

/** What a supervisor decides about an insight. */
@Service
@RequiredArgsConstructor
public class InsightService {
    public enum Status { OPEN, ACCEPTED, REJECTED }

    public enum Decision { ACCEPT, REJECT }

    public enum RejectReason { NOT_USEFUL, WRONG_CAUSE, ALREADY_KNOWN, NOT_A_PROBLEM, OTHER }

    private final Insights insights;

    public Insights.Insight decide(long id, Decision decision, RejectReason reason, String note, Viewer viewer) {
        insights.find(id, viewer).orElseThrow(InsightService::notFound);
        boolean accepted = decision == Decision.ACCEPT;
        if (!accepted && reason == null) throw new ApiException(422, "MISSING_FIELD", "Fill in the missing fields first.", "reason_code");
        if (!insights.decide(id, accepted, reason == null ? null : reason.name(), note, viewer)) {
            throw new ApiException(409, "CHANGED", "This insight was already decided or replaced. Reload the list.");
        }
        return insights.find(id, viewer).orElseThrow(InsightService::notFound);
    }

    private static ApiException notFound() {
        return new ApiException(404, "NOT_FOUND", "Insight not found.");
    }
}
