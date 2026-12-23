package org.egov.hcm.report.core.run;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.export.ReportWriters;
import org.egov.hcm.report.core.run.ReportPlanner.Plan;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Run.TriggerEnum;
import org.egov.hcm.report.model.RunCreateRequest;
import org.egov.hcm.report.port.WorkflowPort;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Inserted;
import org.egov.hcm.report.store.RunRepository.NewRun;
import org.egov.hcm.report.store.RunRepository.Run;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Service;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

@Service
@EnableConfigurationProperties(RunSettings.class)
public class RunService {

    private static final Logger log = LoggerFactory.getLogger(RunService.class);
    static final String WORKFLOW = "report-generate";

    private final ReportPlanner planner;
    private final ReportWriters writers;
    private final RunRepository runs;
    private final WorkflowPort workflow;
    private final Audit audit;
    private final JsonMapper json;
    private final JsonMapper canonical;

    public RunService(ReportPlanner planner, ReportWriters writers, RunRepository runs, WorkflowPort workflow, Audit audit,
            JsonMapper json) {
        this.planner = planner;
        this.writers = writers;
        this.runs = runs;
        this.workflow = workflow;
        this.audit = audit;
        this.json = json;
        this.canonical = json.rebuild().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).build();
    }

    public Run create(Identity identity, RunCreateRequest request) {
        String hash = hash(request);
        Optional<Run> first = runs.findByKey(identity.tenantId(), UUID.fromString(identity.uuid()), request.getIdempotencyKey());
        if (first.isPresent()) {
            return same(first.get(), hash);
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
        if (inserted.created()) {
            record(scope, AuditAction.REPORT_CREATED, run, Map.of("format", format, "estimatedRows", plan.rows()));
            if (acknowledged) {
                record(scope, AuditAction.LARGE_REPORT_ACKNOWLEDGED, run, Map.of("estimatedRows", plan.rows()));
            }
            trigger(run);
        }
        return same(run, hash);
    }

    private static Run same(Run run, String hash) {
        if (!hash.equals(run.requestHash())) {
            throw new ReportException(ErrorCode.IDEMPOTENCY_KEY_CONFLICT,
                    "This request key was already used for a different request.",
                    "Use a new idempotencyKey for a new request.", Map.of("idempotencyKey", run.idempotencyKey()));
        }
        return run;
    }

    private void record(ResolvedScope scope, AuditAction action, Run run, Map<String, ?> detail) {
        audit.record(scope, action, ObjectTypeEnum.REPORT_RUN, run.id().toString(), OutcomeEnum.SUCCESS, null, List.of(), detail);
    }

    private void trigger(Run run) {
        try {
            workflow.trigger(WORKFLOW, workflowKey(run), Map.of("runId", run.id().toString(), "tenantId", run.tenantId()));
        } catch (ReportException e) {
            log.warn("run={} stays QUEUED code={}", run.id(), e.code());
        }
    }

    // The key schedule_dispatcher falls back to, so a run is never started twice under two names.
    static String workflowKey(Run run) {
        return "report__" + run.id();
    }

    private String hash(RunCreateRequest request) {
        byte[] body = canonical.writeValueAsString(List.of(request.getSpec(), Boolean.TRUE.equals(request.getAcknowledgeLarge()),
                Boolean.TRUE.equals(request.getPrivate()))).getBytes(StandardCharsets.UTF_8);
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
