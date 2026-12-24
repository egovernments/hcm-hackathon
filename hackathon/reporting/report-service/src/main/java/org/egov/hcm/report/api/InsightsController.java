package org.egov.hcm.report.api;

import java.util.List;
import org.egov.hcm.report.core.insight.InsightService;
import org.egov.hcm.report.core.insight.InsightViews;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.model.InsightAcknowledgeRequest;
import org.egov.hcm.report.model.InsightAcknowledgeResponse;
import org.egov.hcm.report.model.InsightSearchRequest;
import org.egov.hcm.report.model.InsightSearchRequestCriteria;
import org.egov.hcm.report.model.InsightSearchResponse;
import org.egov.hcm.report.store.InsightRepository.Card;
import org.egov.hcm.report.store.Page;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class InsightsController implements InsightsApi {

    private final InsightService insights;

    public InsightsController(InsightService insights) {
        this.insights = insights;
    }

    @Override
    public ResponseEntity<InsightSearchResponse> searchInsights(InsightSearchRequest request) {
        InsightSearchRequestCriteria criteria = request.getCriteria();
        int offset = request.getOffset() == null ? 0 : request.getOffset();
        Identity identity = Identity.of(request.getRequestInfo(), criteria.getTenantId());
        Page<Card> page = insights.search(identity, criteria.getContextId(),
                criteria.getBoundaryCode(), criteria.getRules(), Boolean.TRUE.equals(criteria.getIncludeAcknowledged()),
                Boolean.TRUE.equals(criteria.getIncludeStale()), request.getLimit() == null ? 20 : request.getLimit(), offset);
        return ResponseEntity.ok(new InsightSearchResponse(Responses.ok(request.getRequestInfo()),
                InsightViews.cards(page.items(), offset), Math.toIntExact(page.totalCount()))
                .usage(insights.usage(identity, criteria.getContextId())));
    }

    @Override
    public ResponseEntity<InsightAcknowledgeResponse> acknowledgeInsights(InsightAcknowledgeRequest request) {
        return ResponseEntity.ok(new InsightAcknowledgeResponse(Responses.ok(request.getRequestInfo()), InsightViews.cards(
                insights.acknowledge(Identity.of(request.getRequestInfo(), request.getTenantId()), List.copyOf(request.getIds()),
                        Boolean.TRUE.equals(request.getMute())), 0)));
    }
}
