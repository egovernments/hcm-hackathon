package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.egov.common.models.core.URLParams;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.api.AnalysisService;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.store.AnalysisStore;
import org.egov.fieldwatch.web.models.Analysis;
import org.egov.fieldwatch.web.models.AnalysisBulkResponse;
import org.egov.fieldwatch.web.models.AnalysisRequest;
import org.egov.fieldwatch.web.models.AnalysisResponse;
import org.egov.fieldwatch.web.models.AnalysisSearchRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/analysis")
@RequiredArgsConstructor
@Tag(name = "DIGIT 5. Analysis")
class AnalysisApiController {
    private final AnalysisService service;
    private final FieldWatchProperties properties;

    @PostMapping("/v1/_create")
    @Operation(summary = "Analyse the campaign now", description = "Answers at once: the search tells how far it is. Checks only what HCM received since the "
            + "last completed analysis. One at a time. Only when the engine does not run by itself.")
    ResponseEntity<AnalysisResponse> create(@Valid @RequestBody AnalysisRequest request,
                                            @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Analysis asked = request.getAnalysis();
        Instant until = asked.getDataUntil() == null ? null : Instant.ofEpochMilli(asked.getDataUntil());
        AnalysisStore.Analysis started = service.start(asked.getTenantId(), asked.getCampaignNumber(), asked.getScope(), asked.getFromDay(), until, viewer);
        return ResponseEntity.accepted().body(AnalysisResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .analysis(AnalysisMapper.analysis(started, properties.tenant(), properties.campaign(), true)).build());
    }

    @PostMapping("/v1/_search")
    @Operation(summary = "How far an analysis is, what it found, and the ones before it", description = "While one is QUEUED or RUNNING, ask every few seconds.")
    ResponseEntity<AnalysisBulkResponse> search(@Valid @RequestBody AnalysisSearchRequest request, @Valid @ModelAttribute URLParams url,
                                                @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Set<Long> ids = request.getAnalysis().getId() == null ? Set.of() : request.getAnalysis().getId();
        List<Analysis> found = service.list(request.getAnalysis().getCampaignNumber(), ids, url.getLimit(), url.getOffset()).stream()
                .map(a -> AnalysisMapper.analysis(a, properties.tenant(), properties.campaign(), service.seesCounts(viewer))).toList();
        return ResponseEntity.ok(AnalysisBulkResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .current(AnalysisMapper.current(service.current(viewer))).totalCount(service.count(ids)).analyses(found).build());
    }
}
