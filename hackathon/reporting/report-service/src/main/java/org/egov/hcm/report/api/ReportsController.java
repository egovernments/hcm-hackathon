package org.egov.hcm.report.api;

import java.math.BigDecimal;
import java.time.ZoneOffset;
import org.egov.hcm.report.core.run.Downloads;
import org.egov.hcm.report.core.run.PreviewService;
import org.egov.hcm.report.core.run.RunMapper;
import org.egov.hcm.report.core.run.RunService;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.model.DownloadRequest;
import org.egov.hcm.report.model.DownloadResponse;
import org.egov.hcm.report.model.FileLink;
import org.egov.hcm.report.model.IdRequest;
import org.egov.hcm.report.model.PreviewRequest;
import org.egov.hcm.report.model.PreviewResponse;
import org.egov.hcm.report.model.RunCreateRequest;
import org.egov.hcm.report.model.RunResponse;
import org.egov.hcm.report.model.RunSearchRequest;
import org.egov.hcm.report.model.RunSearchResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ReportsController implements ReportsApi {

    private final PreviewService previews;

    private final RunService runs;
    private final RunMapper mapper;
    private final Downloads downloads;
    private final String basePath;

    public ReportsController(PreviewService previews, RunService runs, RunMapper mapper, Downloads downloads,
            @Value("${report.api.base-path}") String basePath) {
        this.previews = previews;
        this.runs = runs;
        this.mapper = mapper;
        this.downloads = downloads;
        this.basePath = basePath;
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
        RunService.Found found = runs.search(identity, request.getCriteria(),
                request.getLimit() == null ? 20 : request.getLimit(), request.getOffset() == null ? 0 : request.getOffset());
        return ResponseEntity.ok(new RunSearchResponse(Responses.ok(request.getRequestInfo()),
                found.page().items().stream().map(run -> mapper.run(run, found.scopeKey())).toList(),
                Math.toIntExact(found.page().totalCount())));
    }

    @Override
    public ResponseEntity<RunResponse> getReport(IdRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        RunService.Visible found = runs.get(identity, request.getId());
        return ResponseEntity.ok(new RunResponse(Responses.ok(request.getRequestInfo()),
                mapper.run(found.run(), found.scope().scopeKey())));
    }

    @Override
    public ResponseEntity<RunResponse> cancelReport(IdRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        return ResponseEntity.ok(new RunResponse(Responses.ok(request.getRequestInfo()),
                mapper.run(runs.cancel(identity, request.getId()))));
    }

    @Override
    public ResponseEntity<DownloadResponse> downloadReport(DownloadRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        return ResponseEntity.ok(new DownloadResponse(Responses.ok(request.getRequestInfo()), request.getId(),
                downloads.links(identity, request.getId(), request.getPart()).stream()
                        .map(link -> new FileLink(link.file().part(), link.file().fileName(), link.file().contentType(),
                                basePath + FilesController.PATH + link.token(), link.expiresAt().atOffset(ZoneOffset.UTC))
                                .sizeMb(link.file().sizeMb() == null ? null : BigDecimal.valueOf(link.file().sizeMb())))
                        .toList()));
    }
}
