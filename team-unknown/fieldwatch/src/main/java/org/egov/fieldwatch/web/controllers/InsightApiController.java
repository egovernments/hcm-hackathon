package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.ai.Insights;
import org.egov.fieldwatch.api.InsightService;
import org.egov.fieldwatch.api.InsightService.Status;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.web.models.Insight;
import org.egov.fieldwatch.web.models.InsightBulkResponse;
import org.egov.fieldwatch.web.models.InsightRequest;
import org.egov.fieldwatch.web.models.InsightResponse;
import org.egov.fieldwatch.web.models.InsightSearchRequest;
import org.egov.fieldwatch.web.models.InsightStartResponse;
import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** AI insights in the style of the HCM services. An insight never changes a flag by itself. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/fieldwatch/insight")
@Tag(name = "DIGIT 4. AI insights")
class InsightApiController {
    private final Insights insights;
    private final InsightService service;

    @PostMapping("/v1/_search")
    @Operation(summary = "Insights in the user's areas, most important first",
            description = "SUPPORT_NEEDED is shown only to district supervisors and campaign managers, and never to the supervisor it is about.")
    ResponseEntity<InsightBulkResponse> search(@RequestBody InsightSearchRequest request,
                                               @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Status status = request.getInsight() == null || request.getInsight().getStatus() == null ? Status.OPEN : request.getInsight().getStatus();
        List<Insight> found = insights.list(viewer, status.name()).stream().map(InsightMapper::insight).toList();
        return ResponseEntity.ok(InsightBulkResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .totalCount((long) found.size()).aiOn(insights.usesClaude()).mayRun(insights.mayRun(viewer))
                .lastRun(insights.lastRun(viewer).map(InsightMapper::run).orElse(null)).insights(found).build());
    }

    @PostMapping("/v1/_create")
    @Operation(summary = "Analyse the user's districts now", description = "Answers at once: lastRun in the search tells when it is done. "
            + "Nothing runs when no flag has changed.")
    ResponseEntity<InsightStartResponse> create(@RequestBody RequestInfoWrapper request,
                                                @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return ResponseEntity.accepted().body(InsightStartResponse.builder()
                .responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true)).started(insights.run(viewer)).build());
    }

    @PostMapping("/v1/_update")
    @Operation(summary = "Accept or reject an insight. The next run learns from it", description = "REJECT needs a reasonCode.")
    ResponseEntity<InsightResponse> update(@Valid @RequestBody InsightRequest request,
                                           @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        InsightRequest.Step step = request.getWorkflow();
        Insights.Insight decided = service.decide(request.getInsight().getId(), step.getAction(), step.getReasonCode(), step.getComments(), viewer);
        return ResponseEntity.accepted().body(InsightResponse.builder()
                .responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true)).insight(InsightMapper.insight(decided)).build());
    }
}
