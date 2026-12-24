package org.egov.hcm.report.api;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.egov.hcm.report.core.alert.AlertChecker;
import org.egov.hcm.report.core.insight.InsightRefresher;
import org.egov.hcm.report.core.run.RunExecutor;
import org.egov.hcm.report.core.run.RunMapper;
import org.egov.hcm.report.core.run.RunNotifier;
import org.egov.hcm.report.core.run.RunService;
import org.egov.hcm.report.core.run.ScheduleDispatcher;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.DispatchRequest;
import org.egov.hcm.report.model.DispatchResponse;
import org.egov.hcm.report.model.DispatchResponseDispatchedInner;
import org.egov.hcm.report.model.ExecuteRunRequest;
import org.egov.hcm.report.model.InsightRefreshRequest;
import org.egov.hcm.report.model.InsightRefreshResponse;
import org.egov.hcm.report.model.RunResponse;
import org.egov.hcm.report.store.RunRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class InternalController implements InternalApi {

    private static final Logger log = LoggerFactory.getLogger(InternalController.class);

    private final RunExecutor executor;
    private final RunService runs;
    private final RunMapper mapper;
    private final ScheduleDispatcher dispatcher;
    private final RunNotifier notifier;
    private final InsightRefresher insights;
    private final AlertChecker alerts;
    private final boolean demonstration;
    private final Clock clock;
    private final RunRepository runRepository;

    public InternalController(RunExecutor executor, RunService runs, RunMapper mapper, ScheduleDispatcher dispatcher, RunNotifier notifier,
            InsightRefresher insights, AlertChecker alerts, Clock clock, RunRepository runRepository,
            @Value("${report.clock.start:}") String clockStart) {
        this.runRepository = runRepository;
        this.demonstration = !clockStart.isBlank();
        this.alerts = alerts;
        this.insights = insights;
        this.clock = clock;
        this.notifier = notifier;
        this.executor = executor;
        this.runs = runs;
        this.mapper = mapper;
        this.dispatcher = dispatcher;
    }

    @Override
    public ResponseEntity<RunResponse> executeRun(ExecuteRunRequest request) {
        return ResponseEntity.ok(new RunResponse(Responses.ok(request.getRequestInfo()),
                mapper.run(executor.execute(request.getTenantId(), request.getRunId(), request.getWorkflowRunId()))));
    }

    @Override
    public ResponseEntity<DispatchResponse> dispatchSchedules(DispatchRequest request) {
        Instant due = request.getDueBefore().toInstant();
        // A service on a demonstration clock is behind its caller, and it is the service that knows the time.
        if (demonstration && due.isAfter(clock.instant())) {
            due = clock.instant();
        }
        ScheduleDispatcher.Result result = dispatcher.dispatch(due, request.getLimit());
        result.suspended().forEach(s -> notifier.suspended(s.tenantId(), s.id(), s.owner()));
        // Not awaited: the caller's timeout is short, and it must get the due runs even when the workflow engine is slow.
        Thread.startVirtualThread(() -> runs.handOverWaiting(request.getLimit()));
        return ResponseEntity.ok(new DispatchResponse(Responses.ok(request.getRequestInfo()),
                result.dispatched().stream().map(d -> new DispatchResponseDispatchedInner(d.scheduleId(),
                        OffsetDateTime.ofInstant(d.dueAt(), ZoneOffset.UTC), d.runId(), d.tenantId(), d.created())).toList(),
                result.ended(), result.suspended().stream().map(ScheduleDispatcher.Suspended::id).toList()));
    }

    @Override
    public ResponseEntity<InsightRefreshResponse> refreshInsights(InsightRefreshRequest request) {
        InsightRefresher.Result result = request.getTenantId() == null ? refreshReported(request.getBoundaryCode())
                : refresh(request.getTenantId(), request.getContextId(), request.getBoundaryCode());
        return ResponseEntity.ok(new InsightRefreshResponse(Responses.ok(request.getRequestInfo()), result.computed(), result.stale(),
                clock.instant().atOffset(ZoneOffset.UTC)));
    }

    private InsightRefresher.Result refresh(String tenantId, String contextId, String boundaryCode) {
        alerts.check(tenantId, contextId);
        return insights.refresh(tenantId, contextId, boundaryCode);
    }

    private InsightRefresher.Result refreshReported(String boundaryCode) {
        int computed = 0;
        int stale = 0;
        RuntimeException failed = null;
        for (RunRepository.Campaign campaign : runRepository.reportedCampaigns()) {
            try {
                InsightRefresher.Result result = refresh(campaign.tenantId(), campaign.contextId(), boundaryCode);
                computed += result.computed();
                stale += result.stale();
            } catch (RuntimeException e) {
                log.warn("insights context={} not refreshed cause={}", campaign.contextId(),
                        e instanceof ReportException known ? known.code() : e.getClass().getSimpleName());
                failed = failed == null ? e : failed;
            }
        }
        if (failed != null && computed == 0) {
            throw failed;
        }
        return new InsightRefresher.Result(computed, stale);
    }
}
