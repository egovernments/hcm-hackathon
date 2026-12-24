package org.egov.hcm.report.core.run;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.Idempotency;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.core.export.ReportWriters;
import org.egov.hcm.report.core.run.ReportPlanner.Plan;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Run.TriggerEnum;
import org.egov.hcm.report.model.RunCreateRequest;
import org.egov.hcm.report.model.RunSearchRequestCriteria;
import org.egov.hcm.report.model.RunStatus;
import org.egov.hcm.report.port.WorkflowPort;
import org.egov.hcm.report.port.WorkflowPort.State;
import org.egov.hcm.report.store.Page;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Inserted;
import org.egov.hcm.report.store.RunRepository.NewRun;
import org.egov.hcm.report.store.RunRepository.Query;
import org.egov.hcm.report.store.RunRepository.Run;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

@Service
@EnableConfigurationProperties(RunSettings.class)
public class RunService {

    private static final Logger log = LoggerFactory.getLogger(RunService.class);
    static final String WORKFLOW = "report-generate";

    public record Visible(Run run, ResolvedScope scope) {
    }

    public record Found(Page<Run> page, String scopeKey) {
    }

    private final ReportPlanner planner;
    private final ScopeResolver scopes;
    private final RunSettings settings;
    private final ReportWriters writers;
    private final RunRepository runs;
    private final WorkflowPort workflow;
    private final Audit audit;
    private final JsonMapper json;
    private final Idempotency idempotency;
    private final RunAccess access;
    private final RunNotifier notifier;

    public RunService(ReportPlanner planner, ReportWriters writers, RunRepository runs, WorkflowPort workflow, Audit audit,
            JsonMapper json, Idempotency idempotency, ScopeResolver scopes, RunSettings settings, RunAccess access,
            RunNotifier notifier) {
        this.access = access;
        this.notifier = notifier;
        this.scopes = scopes;
        this.settings = settings;
        this.planner = planner;
        this.writers = writers;
        this.runs = runs;
        this.workflow = workflow;
        this.audit = audit;
        this.json = json;
        this.idempotency = idempotency;
    }

    public Run create(Identity identity, RunCreateRequest request) {
        String hash = idempotency.hash(request.getSpec(), Boolean.TRUE.equals(request.getAcknowledgeLarge()),
                Boolean.TRUE.equals(request.getPrivate()));
        Optional<Run> first = runs.findByKey(identity.tenantId(), UUID.fromString(identity.uuid()), request.getIdempotencyKey());
        if (first.isPresent()) {
            return replayed(first.get(), hash);
        }
        Plan plan = planner.plan(identity, request.getSpec());
        String format = plan.spec().format().getValue();
        if (plan.overFormatLimit()) {
            throw new ReportException(ErrorCode.FORMAT_LIMIT_EXCEEDED, "The report is too large for this format.",
                    "Choose another format, or narrow the filters.", Map.of("format", format,
                    "limit", String.valueOf(plan.formatLimit()), "estimatedRows", String.valueOf(plan.rows())));
        }
        writers.get(format);
        boolean acknowledged = plan.large() && Boolean.TRUE.equals(request.getAcknowledgeLarge());
        if (plan.large() && !acknowledged) {
            throw new ReportException(ErrorCode.LARGE_REPORT_NOT_ACKNOWLEDGED, "This report is large. Confirm to continue.",
                    "Send acknowledgeLarge true, or pick a suggestion from the preview.", Map.of(
                    "warnRows", String.valueOf(plan.warnRows()), "estimatedRows", String.valueOf(plan.rows())));
        }
        ResolvedScope scope = plan.spec().scope();
        Inserted inserted = runs.insertOrGetExisting(new NewRun(scope.tenantId(), scope.contextId(), scope.scopeKey(),
                UUID.fromString(identity.uuid()), scope.role().role(), plan.spec().templateCode(), plan.spec().templateVersion(),
                json.valueToTree(plan.spec().toSpec()), TriggerEnum.USER.getValue(), null, null, format,
                plan.spec().locale(), plan.spec().timezone().getId(), Boolean.TRUE.equals(request.getPrivate()), acknowledged,
                plan.rows(), json.valueToTree(plan.files()), request.getIdempotencyKey(), hash, Instant.now()));
        Run run = inserted.run();
        if (!inserted.created()) {
            return replayed(run, hash);
        }
        record(scope, AuditAction.REPORT_CREATED, run, Map.of("format", format, "estimatedRows", plan.rows()));
        if (acknowledged) {
            record(scope, AuditAction.LARGE_REPORT_ACKNOWLEDGED, run, Map.of("estimatedRows", plan.rows()));
        }
        trigger(run);
        return run;
    }

    private Run replayed(Run run, String hash) {
        if (!hash.equals(run.requestHash())) {
            throw Idempotency.conflict(run.idempotencyKey());
        }
        if (RunStatus.QUEUED.getValue().equals(run.status())) {
            trigger(run);
        }
        return run;
    }

    public Found search(Identity identity, RunSearchRequestCriteria criteria, int limit, int offset) {
        ResolvedScope scope = criteria.getContextId() == null ? null : scopes.resolve(identity, criteria.getContextId());
        String scopeKey = scope == null ? null : scope.scopeKey();
        UUID caller = UUID.fromString(identity.uuid());
        List<UUID> shared = scope == null || !Boolean.TRUE.equals(criteria.getIncludeShared()) ? List.of()
                : runs.sharedWith(scope.tenantId(), scope.contextId(), caller).stream()
                        .filter(run -> access.covers(scope, run)).map(Run::id).toList();
        return new Found(runs.search(new Query(identity.tenantId(), criteria.getContextId(), caller,
                scopeKey,
                scope == null ? HistoryVisibility.OWN : scope.role().historyVisibility(), criteria.getIds(),
                criteria.getStatus() == null ? null : criteria.getStatus().stream().map(RunStatus::getValue).toList(),
                criteria.getTemplateCode(), criteria.getScheduleId(), Boolean.TRUE.equals(criteria.getMine()),
                criteria.getCreatedFrom() == null ? null : criteria.getCreatedFrom().toInstant(),
                criteria.getCreatedTo() == null ? null : criteria.getCreatedTo().toInstant(), limit, offset, shared)), scopeKey);
    }

    public Visible get(Identity identity, UUID id) {
        Visible found = visible(identity, id);
        return new Visible(refreshed(found.run()), found.scope());
    }

    public Run cancel(Identity identity, UUID id) {
        Visible found = visible(identity, id);
        Run run = found.run();
        if (!run.owner().toString().equals(identity.uuid())) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "You cannot cancel this report.",
                    "Only the owner can cancel a report run.", Map.of());
        }
        if (RunStatus.CANCELLED.getValue().equals(run.status())) {
            return run;
        }
        boolean applied = runs.requestCancel(id, run.tenantId(), Instant.now());
        Run now = runs.findForExecution(id, run.tenantId()).orElseThrow();
        if (applied && !run.cancelRequested()) {
            record(found.scope(), AuditAction.REPORT_CANCELLED, run, Map.of("status", run.status()));
        }
        if (!applied && !RunStatus.CANCELLED.getValue().equals(now.status())) {
            throw new ReportException(ErrorCode.RUN_NOT_CANCELLABLE, "The run has already finished.",
                    "Only QUEUED or RUNNING runs can be cancelled.", Map.of("status", now.status()));
        }
        return now;
    }

    public Visible visible(Identity identity, UUID id) {
        return runs.findForExecution(id, identity.tenantId()).flatMap(run -> {
            ResolvedScope scope;
            try {
                scope = scopes.resolve(identity, run.contextId());
            } catch (ReportException e) {
                if (e.code() == ErrorCode.SCOPE_DENIED) {
                    return Optional.empty();
                }
                throw e;
            }
            return access.find(id, scope).map(seen -> new Visible(seen.run(), scope));
        }).orElseThrow(() -> new ReportException(ErrorCode.NOT_FOUND, "Not found.",
                "No report run with this id is visible to you.", Map.of("id", id.toString())));
    }

    private Run refreshed(Run run) {
        boolean queued = RunStatus.QUEUED.getValue().equals(run.status());
        boolean stuck = queued ? runs.takeQueuedCheck(run.id(), run.tenantId(), settings.queuedCheckAfter().toSeconds())
                : RunStatus.RUNNING.getValue().equals(run.status())
                        && run.updatedAt().isBefore(Instant.now().minus(settings.lease()));
        if (!stuck) {
            return run;
        }
        if (run.cancelRequested()) {
            runs.markCancelled(run.id(), run.tenantId(), run.attempt(), Instant.now());
        } else {
            readBack(run, queued);
        }
        return runs.findForExecution(run.id(), run.tenantId()).orElseThrow();
    }

    public void handOverWaiting(int limit) {
        long after = settings.queuedCheckAfter().toSeconds();
        try {
            for (Run run : runs.findQueuedLongerThan(after, limit)) {
                if (runs.takeQueuedCheck(run.id(), run.tenantId(), after) && !readBack(run, true)) {
                    return;
                }
            }
        } catch (RuntimeException e) {
            log.error("waiting runs not handed over cause={}", e.getClass().getSimpleName());
        }
    }

    private boolean readBack(Run run, boolean queued) {
        State state;
        try {
            state = workflow.state(WORKFLOW, workflowKey(run));
        } catch (ReportException e) {
            log.warn("run={} workflow state unknown code={}", run.id(), e.code());
            return false;
        }
        if (state == State.QUEUED || state == State.RUNNING) {
            return true;
        }
        if (queued && state == State.UNKNOWN) {
            return trigger(run);
        }
        ErrorCode code = queued ? ErrorCode.WORKFLOW_UNAVAILABLE : ErrorCode.EXPORT_FAILED;
        runs.fail(run.id(), run.tenantId(), run.attempt(), code.getValue(), "The report stopped before it was finished.", true, Instant.now());
        notifier.finished(run.tenantId(), run.id());
        log.warn("run={} failed after its workflow ended state={}", run.id(), state);
        return true;
    }

    private void record(ResolvedScope scope, AuditAction action, Run run, Map<String, ?> detail) {
        audit.record(scope, action, ObjectTypeEnum.REPORT_RUN, run.id().toString(), OutcomeEnum.SUCCESS, null, List.of(), detail);
    }

    private boolean trigger(Run run) {
        try {
            workflow.trigger(WORKFLOW, workflowKey(run), Map.of("runId", run.id().toString(), "tenantId", run.tenantId()));
            return true;
        } catch (ReportException e) {
            log.warn("run={} stays QUEUED code={}", run.id(), e.code());
            return false;
        }
    }

    // The key schedule_dispatcher falls back to, so a run is never started twice under two names.
    static String workflowKey(Run run) {
        return "report__" + run.id();
    }
}
