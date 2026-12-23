package org.egov.hcm.report.api;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.egov.hcm.report.core.run.ScheduleDispatcher;
import org.egov.hcm.report.model.DispatchRequest;
import org.egov.hcm.report.model.DispatchResponse;
import org.egov.hcm.report.model.DispatchResponseDispatchedInner;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class InternalController implements InternalApi {

    private final ScheduleDispatcher dispatcher;

    public InternalController(ScheduleDispatcher dispatcher) {
        this.dispatcher = dispatcher;
    }

    @Override
    public ResponseEntity<DispatchResponse> dispatchSchedules(DispatchRequest request) {
        ScheduleDispatcher.Result result = dispatcher.dispatch(request.getDueBefore().toInstant(), request.getLimit());
        return ResponseEntity.ok(new DispatchResponse(Responses.successful(request.getRequestInfo()),
                result.dispatched().stream().map(d -> new DispatchResponseDispatchedInner(d.scheduleId(),
                        OffsetDateTime.ofInstant(d.dueAt(), ZoneOffset.UTC), d.runId(), d.tenantId(), d.created())).toList(),
                result.ended(), result.suspended()));
    }
}
