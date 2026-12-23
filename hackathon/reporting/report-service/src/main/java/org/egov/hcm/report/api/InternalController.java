package org.egov.hcm.report.api;

import org.egov.hcm.report.core.run.RunExecutor;
import org.egov.hcm.report.core.run.RunMapper;
import org.egov.hcm.report.model.ExecuteRunRequest;
import org.egov.hcm.report.model.RunResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class InternalController implements InternalApi {

    private final RunExecutor executor;
    private final RunMapper mapper;

    public InternalController(RunExecutor executor, RunMapper mapper) {
        this.executor = executor;
        this.mapper = mapper;
    }

    @Override
    public ResponseEntity<RunResponse> executeRun(ExecuteRunRequest request) {
        return ResponseEntity.ok(new RunResponse(Responses.ok(request.getRequestInfo()),
                mapper.run(executor.execute(request.getTenantId(), request.getRunId(), request.getWorkflowRunId()))));
    }
}
