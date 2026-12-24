package org.egov.hcm.report.core.run;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.egov.hcm.report.core.run.ScheduleTiming.EffectiveEnd;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ApiExceptionHandler;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.RunnableSpec;
import org.egov.hcm.report.model.ScheduleParameters;
import org.egov.hcm.report.model.ScheduleType;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.store.AuditRepository;
import org.egov.hcm.report.store.AuditRepository.NewEvent;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.NewRun;
import org.egov.hcm.report.store.ScheduleRepository;
import org.egov.hcm.report.store.ScheduleRepository.Schedule;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@Component
public class ScheduleDispatcher {

    public record Dispatched(UUID scheduleId, Instant dueAt, UUID runId, String tenantId, boolean created) {
    }

    public record Result(List<Dispatched> dispatched, List<UUID> ended, List<Suspended> suspended) {
    }

    public sealed interface Outcome permits Ran, Ended, Suspended {
    }

    private record Ran(Dispatched run) implements Outcome {
    }

    private record Ended(UUID id) implements Outcome {
    }

    public record Suspended(UUID id, String tenantId, UUID owner) implements Outcome {
    }

    private static final Logger LOG = LoggerFactory.getLogger(ScheduleDispatcher.class);
    private static final Set<ErrorCode> REFUSED = Set.of(ErrorCode.SCOPE_DENIED, ErrorCode.OUT_OF_SCOPE, ErrorCode.FEATURE_NOT_ALLOWED);
    private static final Set<ErrorCode> NO_LONGER_VALID = Set.of(ErrorCode.INVALID_SPEC, ErrorCode.INVALID_REQUEST);

    private final ScheduleRepository schedules;
    private final RunRepository runs;
    private final AuditRepository audit;
    private final ScopeResolver resolver;
    private final SpecResolver specs;
    private final ScheduleTiming timing;
    private final UserDirectoryPort directory;
    private final JsonMapper json;
    private final Clock clock;
    private final TransactionTemplate savepoint;

    public ScheduleDispatcher(ScheduleRepository schedules, RunRepository runs, AuditRepository audit, ScopeResolver resolver,
            SpecResolver specs, ScheduleTiming timing, UserDirectoryPort directory, JsonMapper json, Clock clock,
            PlatformTransactionManager transactions) {
        this.schedules = schedules;
        this.runs = runs;
        this.audit = audit;
        this.resolver = resolver;
        this.specs = specs;
        this.timing = timing;
        this.directory = directory;
        this.json = json;
        this.clock = clock;
        this.savepoint = new TransactionTemplate(transactions);
        this.savepoint.setPropagationBehavior(TransactionDefinition.PROPAGATION_NESTED);
    }

    @Transactional
    public Result dispatch(Instant dueBefore, int limit) {
        List<Dispatched> dispatched = new ArrayList<>();
        List<UUID> ended = new ArrayList<>();
        List<Suspended> suspended = new ArrayList<>();
        for (Schedule schedule : schedules.findDue(dueBefore, limit)) {
            Outcome outcome;
            try {
                outcome = savepoint.execute(status -> dispatch(schedule, dueBefore));
            } catch (ReportException e) {
                LOG.warn("Schedule {} not dispatched: {}", schedule.id(), e.code().getValue());
                continue;
            } catch (RuntimeException e) {
                LOG.error("Schedule {} not dispatched: {}", schedule.id(), e.getClass().getSimpleName());
                continue;
            }
            switch (outcome) {
                case Ran r -> dispatched.add(r.run());
                case Ended e -> ended.add(e.id());
                case Suspended s -> suspended.add(s);
            }
        }
        return new Result(dispatched, ended, suspended);
    }

    private Outcome dispatch(Schedule s, Instant dueBefore) {
        ScheduleType type = ScheduleType.fromValue(s.type());
        ScheduleParameters parameters = json.treeToValue(s.parameters(), ScheduleParameters.class);
        ZoneId zone = timing.zone(s.timezone());
        Instant dueAt = s.nextRunAt();
        int skipped = 0;
        for (Optional<Instant> later = timing.next(type, parameters, zone, dueAt);
                later.isPresent() && later.get().isBefore(dueBefore);
                later = timing.next(type, parameters, zone, dueAt)) {
            dueAt = later.get();
            skipped++;
        }
        if (skipped > 0) {
            LOG.info("Schedule {} missed {} due times; one run is made for the latest", s.id(), skipped);
        }

        ResolvedScope scope;
        ResolvedSpec resolved;
        ReportSpec spec;
        try {
            List<String> roles = directory.roles(s.tenantId(), s.owner().toString());
            if (roles.isEmpty()) {
                return suspend(s, ErrorCode.SCOPE_DENIED);
            }
            scope = resolver.resolve(new Identity(s.owner().toString(), s.tenantId(), roles), s.contextId());
            ScheduleViews.requireScheduleFeature(scope);
            resolved = specs.resolve(json.treeToValue(s.spec(), RunnableSpec.class), scope);
            spec = resolved.toSpec();
        } catch (ReportException e) {
            if (REFUSED.contains(e.code()) || NO_LONGER_VALID.contains(e.code())) {
                return suspend(s, e.code());
            }
            throw e;
        }

        boolean repeating = ScheduleViews.REPEATING.contains(type);
        if (repeating) {
            LocalDate campaignEnd = scope.campaign() == null ? null : scope.campaign().endDate();
            Optional<EffectiveEnd> end = ScheduleTiming.effectiveEnd(s.endDate(), campaignEnd, LocalDate.ofInstant(s.createdAt(), zone));
            LocalDate endDate = end.map(EffectiveEnd::date).orElse(null);
            String endReason = end.map(e -> e.reason().getValue()).orElse(null);
            if (!Objects.equals(endDate, s.effectiveEndDate()) || !Objects.equals(endReason, s.endReason())) {
                schedules.setEffectiveEnd(s.id(), s.tenantId(), endDate, endReason);
            }
            if (end.isPresent() && ScheduleTiming.pastEnd(dueAt, end.get(), zone)) {
                schedules.end(s.id(), s.tenantId(), endReason);
                LOG.info("Schedule {} ended: {}", s.id(), endReason);
                return new Ended(s.id());
            }
        }

        Instant now = clock.instant();
        RunRepository.Inserted run = runs.insertOrGetExisting(new NewRun(s.tenantId(), s.contextId(), scope.scopeKey(),
                s.owner(), scope.role().role(), resolved.templateCode(), resolved.templateVersion(), json.valueToTree(spec),
                "SCHEDULE", s.id(), dueAt, resolved.format().getValue(), resolved.locale(), resolved.timezone().getId(),
                false, false, null, null, null, null, now));
        UUID runId = run.run().id();
        Instant next = repeating ? timing.next(type, parameters, zone, dueAt).orElse(null) : null;
        if (!schedules.advance(s.id(), s.tenantId(), s.nextRunAt(), next, runId, now)) {
            throw new IllegalStateException("The due schedule changed while it was locked");
        }
        if (!repeating) {
            schedules.end(s.id(), s.tenantId(), null);
        }
        return new Ran(new Dispatched(s.id(), dueAt, runId, s.tenantId(), run.created()));
    }

    private Suspended suspend(Schedule s, ErrorCode reason) {
        schedules.suspend(s.id(), s.tenantId(), reason.getValue());
        if (REFUSED.contains(reason)) {
            audit.append(new NewEvent(clock.instant(), s.tenantId(), s.contextId(), s.owner(), s.roleCode(),
                    AuditAction.SCOPE_REFUSED.getValue(), ObjectTypeEnum.SCHEDULE.getValue(), s.id().toString(),
                    s.scopeKey(), OutcomeEnum.REFUSED.getValue(), reason.getValue(), List.of(),
                    json.valueToTree(Map.of("suspended", true)), ApiExceptionHandler.correlationId()));
        }
        LOG.info("Schedule {} suspended: {}", s.id(), reason.getValue());
        return new Suspended(s.id(), s.tenantId(), s.owner());
    }
}
