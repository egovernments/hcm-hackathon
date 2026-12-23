package org.egov.hcm.report.api;

import org.egov.hcm.report.core.run.ScheduleCreation;
import org.egov.hcm.report.model.ScheduleCreateRequest;
import org.egov.hcm.report.model.ScheduleResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SchedulesController implements SchedulesApi {

    private final ScheduleCreation creation;

    public SchedulesController(ScheduleCreation creation) {
        this.creation = creation;
    }

    @Override
    public ResponseEntity<ScheduleResponse> createSchedule(ScheduleCreateRequest request) {
        return ResponseEntity.ok(new ScheduleResponse(Responses.successful(request.getRequestInfo()),
                creation.create(request.getRequestInfo(), request.getIdempotencyKey(), request.getSchedule())));
    }
}
