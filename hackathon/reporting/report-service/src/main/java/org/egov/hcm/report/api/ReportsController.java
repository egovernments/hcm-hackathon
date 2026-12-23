package org.egov.hcm.report.api;

import org.egov.hcm.report.core.run.PreviewService;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.model.PreviewRequest;
import org.egov.hcm.report.model.PreviewResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ReportsController implements ReportsApi {

    private final PreviewService previews;

    public ReportsController(PreviewService previews) {
        this.previews = previews;
    }

    @Override
    public ResponseEntity<PreviewResponse> previewReport(PreviewRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getSpec().getTenantId());
        return ResponseEntity.ok(new PreviewResponse(Responses.ok(request.getRequestInfo()),
                previews.preview(identity, request.getSpec(), request.getSheetKey())));
    }
}
