package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.api.MetricsService;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.web.models.MetricsResponse;
import org.egov.fieldwatch.web.models.MetricsSearchRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequiredArgsConstructor
@RequestMapping("/fieldwatch/metrics")
@Tag(name = "DIGIT 3. Metrics")
class MetricsApiController {
    private final MetricsService service;

    @PostMapping("/v1/_search")
    @Operation(summary = "The scoreboard: in total, per rule and per area. Never per worker")
    ResponseEntity<MetricsResponse> search(@RequestBody MetricsSearchRequest request,
                                           @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        MetricsSearchRequest.Period period = request.getMetrics() == null ? new MetricsSearchRequest.Period() : request.getMetrics();
        return ResponseEntity.ok(MetricsResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .metrics(InsightMapper.metrics(service.metrics(period.getFromDay(), period.getToDay(), viewer))).build());
    }
}
