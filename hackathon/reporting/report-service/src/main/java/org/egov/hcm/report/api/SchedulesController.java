package org.egov.hcm.report.api;

import org.egov.hcm.report.core.run.ScheduleCreation;
import org.egov.hcm.report.core.run.ScheduleSearch;
import org.egov.hcm.report.model.ScheduleCreateRequest;
import org.egov.hcm.report.model.ScheduleResponse;
import org.egov.hcm.report.model.ScheduleSearchRequest;
import org.egov.hcm.report.model.ScheduleSearchResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SchedulesController implements SchedulesApi {

    private final ScheduleCreation creation;
    private final ScheduleSearch search;

    public SchedulesController(ScheduleCreation creation, ScheduleSearch search) {
        this.creation = creation;
        this.search = search;
    }

    @Override
    public ResponseEntity<ScheduleResponse> createSchedule(ScheduleCreateRequest request) {
        return ResponseEntity.ok(new ScheduleResponse(Responses.successful(request.getRequestInfo()),
                creation.create(request.getRequestInfo(), request.getIdempotencyKey(), request.getSchedule())));
    }

    @Override
    public ResponseEntity<ScheduleSearchResponse> searchSchedules(ScheduleSearchRequest request) {
        ScheduleSearch.Found found = search.search(request.getRequestInfo(), request.getCriteria(),
                request.getLimit(), request.getOffset());
        return ResponseEntity.ok(new ScheduleSearchResponse(Responses.successful(request.getRequestInfo()),
                found.schedules(), Math.toIntExact(found.totalCount())));
    }

}
