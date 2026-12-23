package org.egov.hcm.report.api;

import org.egov.hcm.report.core.run.PreviewService;
import org.egov.hcm.report.core.run.RunMapper;
import org.egov.hcm.report.core.run.RunService;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.model.IdRequest;
import org.egov.hcm.report.model.PreviewRequest;
import org.egov.hcm.report.model.PreviewResponse;
import org.egov.hcm.report.model.RunCreateRequest;
import org.egov.hcm.report.model.RunResponse;
import org.egov.hcm.report.model.RunSearchRequest;
import org.egov.hcm.report.model.RunSearchResponse;
import org.egov.hcm.report.store.Page;
import org.egov.hcm.report.store.RunRepository;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ReportsController implements ReportsApi {

    private final PreviewService previews;

    private final RunService runs;
    private final RunMapper mapper;

    public ReportsController(PreviewService previews, RunService runs, RunMapper mapper) {
        this.previews = previews;
        this.runs = runs;
        this.mapper = mapper;
    }

    @Override
    public ResponseEntity<PreviewResponse> previewReport(PreviewRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getSpec().getTenantId());
        return ResponseEntity.ok(new PreviewResponse(Responses.ok(request.getRequestInfo()),
                previews.preview(identity, request.getSpec(), request.getSheetKey())));
    }

    @Override
    public ResponseEntity<RunResponse> createReport(RunCreateRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getSpec().getTenantId());
        return ResponseEntity.ok(new RunResponse(Responses.ok(request.getRequestInfo()), mapper.run(runs.create(identity, request))));
    }

    @Override
    public ResponseEntity<RunSearchResponse> searchReports(RunSearchRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getCriteria().getTenantId());
        Page<RunRepository.Run> page = runs.search(identity, request.getCriteria(),
                request.getLimit() == null ? 20 : request.getLimit(), request.getOffset() == null ? 0 : request.getOffset());
        return ResponseEntity.ok(new RunSearchResponse(Responses.ok(request.getRequestInfo()),
                page.items().stream().map(mapper::run).toList(), Math.toIntExact(page.totalCount())));
    }

    @Override
    public ResponseEntity<RunResponse> getReport(IdRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        return ResponseEntity.ok(new RunResponse(Responses.ok(request.getRequestInfo()),
                mapper.run(runs.get(identity, request.getId()))));
    }

    @Override
    public ResponseEntity<RunResponse> cancelReport(IdRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        return ResponseEntity.ok(new RunResponse(Responses.ok(request.getRequestInfo()),
                mapper.run(runs.cancel(identity, request.getId()))));
    }
}
