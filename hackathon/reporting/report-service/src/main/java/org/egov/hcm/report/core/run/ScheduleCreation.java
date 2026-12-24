package org.egov.hcm.report.core.run;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.config.TemplateCatalog.Defaults;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.run.ScheduleTiming.EffectiveEnd;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.RunnableSpec;
import org.egov.hcm.report.model.Schedule;
import org.egov.hcm.report.model.ScheduleInput;
import org.egov.hcm.report.model.ScheduleType;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.ScheduleRepository;
import org.egov.hcm.report.store.ScheduleRepository.Inserted;
import org.egov.hcm.report.store.ScheduleRepository.NewSchedule;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

@Component
public class ScheduleCreation {

    private final ScopeService scopes;
    private final SpecResolver specs;
    private final ScheduleTiming timing;
    private final ScheduleRepository schedules;
    private final ScheduleViews views;
    private final ConfigPort config;
    private final Audit audit;
    private final JsonMapper json;
    private final Clock clock;
    private final Duration idempotencyWindow;
    private final int afterEndDays;

    public ScheduleCreation(ScopeService scopes, SpecResolver specs, ScheduleTiming timing, ScheduleRepository schedules,
            ScheduleViews views, ConfigPort config, Audit audit, JsonMapper json, Clock clock,
            @Value("${report.idempotency.window}") Duration idempotencyWindow,
            @Value("${report.schedule.after-end-days}") int afterEndDays) {
        this.scopes = scopes;
        this.specs = specs;
        this.timing = timing;
        this.schedules = schedules;
        this.views = views;
        this.config = config;
        this.audit = audit;
        this.json = json;
        this.clock = clock;
        this.idempotencyWindow = idempotencyWindow;
        this.afterEndDays = afterEndDays;
    }

    @Transactional
    public Schedule create(RequestInfo info, String idempotencyKey, ScheduleInput input) {
        RunnableSpec spec = input.getSpec();
        Identity identity = Identity.of(info, spec.getTenantId());
        UUID owner = UUID.fromString(identity.uuid());
        Instant now = clock.instant();
        String hash = RequestHash.of(json, input);
        Optional<ScheduleRepository.Schedule> replay = schedules.findByKey(identity.tenantId(), owner, idempotencyKey,
                now.minus(idempotencyWindow));
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().requestHash())) {
                throw conflict(idempotencyKey);
            }
            return views.toModel(replay.get());
        }
        ResolvedScope scope = scopes.resolve(identity, spec.getContextId(), spec.getBoundaryCodes(), ObjectTypeEnum.SCHEDULE, null);
        ScheduleViews.requireScheduleFeature(scope);
        ResolvedSpec resolved = specs.resolve(spec, scope);
        checkOffered(resolved.templateCode(), input);

        ScheduleType type = input.getType();
        timing.validate(type, input.getParameters(), input.getTimezone(), now);
        ZoneId zone = timing.zone(input.getTimezone());
        Optional<EffectiveEnd> end = Optional.empty();
        if (ScheduleViews.REPEATING.contains(type)) {
            LocalDate campaignEnd = scope.campaign() == null ? null : scope.campaign().endDate();
            LocalDate today = LocalDate.ofInstant(now, zone);
            ScheduleTiming.checkUserEndDate(input.getEndDate(), campaignEnd, today, afterEndDays);
            end = ScheduleTiming.effectiveEnd(input.getEndDate(), campaignEnd, today);
        }
        Instant first = timing.first(type, input.getParameters(), zone, now).orElseThrow();
        if (end.isPresent() && ScheduleTiming.pastEnd(first, end.get(), zone)) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.",
                    "No run falls on or before the end date.", Map.of("field", "schedule.endDate"));
        }

        schedules.releaseKey(scope.tenantId(), owner, idempotencyKey, now.minus(idempotencyWindow));
        List<UUID> recipients = List.copyOf(input.getRecipients());
        Inserted inserted = schedules.insertOrGetExisting(new NewSchedule(scope.tenantId(), scope.contextId(), owner,
                scope.role().role(), scope.scopeKey(), resolved.templateCode(), json.valueToTree(spec.getSpecRef() == null ? spec : resolved.toSpec()), type.getValue(),
                json.valueToTree(input.getParameters()), input.getTimezone(), input.getEndDate(), recipients,
                input.getChannels().stream().map(Channel::getValue).toList(), first, idempotencyKey,
                hash, now));
        if (!inserted.sameBody()) {
            throw conflict(idempotencyKey);
        }
        ScheduleRepository.Schedule stored = inserted.schedule();
        if (!inserted.created()) {
            return views.toModel(stored);
        }
        end.ifPresent(e -> schedules.setEffectiveEnd(stored.id(), stored.tenantId(), e.date(), e.reason().getValue()));
        audit.record(scope, AuditAction.SCHEDULE_CREATED, ObjectTypeEnum.SCHEDULE, stored.id().toString(),
                OutcomeEnum.SUCCESS, null, recipients, Map.of("type", type.getValue()));
        return views.toModel(schedules.find(stored.id(), stored.tenantId()).orElseThrow());
    }

    private static ReportException conflict(String idempotencyKey) {
        return new ReportException(ErrorCode.IDEMPOTENCY_KEY_CONFLICT, "This key was already used for another request.",
                "The same idempotencyKey came with a different schedule.", Map.of("idempotencyKey", idempotencyKey));
    }

    private void checkOffered(String templateCode, ScheduleInput input) {
        Defaults defaults = config.settings().defaults();
        Optional<Template> template = Optional.ofNullable(templateCode).flatMap(config::template);
        List<String> types = template.map(t -> t.schedule().types()).orElse(defaults.schedule().types());
        List<String> channels = template.map(t -> t.delivery().channels()).orElse(defaults.delivery().channels());
        List<String> formats = template.map(t -> t.output().formats()).orElse(defaults.output().formats());
        if (!formats.contains(input.getSpec().getFormat().getValue())) {
            throw ReportException.invalidSpec("The report is not offered in this format.", Map.of("field", "format"));
        }
        if (!types.contains(input.getType().getValue())) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "The request is not valid.",
                    "This report cannot be scheduled with this type.", Map.of("field", "schedule.type"));
        }
        for (Channel channel : input.getChannels()) {
            if (!channels.contains(channel.getValue())) {
                throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "This channel is not allowed.",
                        "This report cannot be delivered on this channel.", Map.of("channel", channel.getValue()));
            }
        }
    }
}
