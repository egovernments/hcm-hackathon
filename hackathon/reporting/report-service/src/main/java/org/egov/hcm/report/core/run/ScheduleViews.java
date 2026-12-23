package org.egov.hcm.report.core.run;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Feature;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.Schedule;
import org.egov.hcm.report.model.ScheduleParameters;
import org.egov.hcm.report.model.ScheduleStatus;
import org.egov.hcm.report.model.ScheduleType;
import org.egov.hcm.report.model.SheetSpec;
import org.egov.hcm.report.store.ScheduleRepository;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class ScheduleViews {

    static final Set<ScheduleType> REPEATING = Set.of(ScheduleType.DAILY, ScheduleType.WEEKLY, ScheduleType.MONTHLY);

    private final JsonMapper json;

    public ScheduleViews(JsonMapper json) {
        this.json = json;
    }

    public Schedule toModel(ScheduleRepository.Schedule s) {
        Schedule out = new Schedule(s.id(), s.tenantId(), s.contextId(), s.owner(), ScheduleType.fromValue(s.type()),
                json.treeToValue(s.parameters(), ScheduleParameters.class), s.timezone(), s.recipients(),
                s.channels().stream().map(Channel::fromValue).toList(), ScheduleStatus.fromValue(s.status()),
                utc(s.createdAt()))
                .templateCode(s.templateCode())
                .spec(s.spec() == null ? null : json.treeToValue(s.spec(), ReportSpec.class))
                .scopeKey(s.scopeKey())
                .endDate(s.endDate())
                .nextRunAt(utc(s.nextRunAt()))
                .lastRunId(s.lastRunId())
                .lastRunAt(utc(s.lastRunAt()));
        if (REPEATING.contains(out.getType())) {
            out.effectiveEndDate(s.effectiveEndDate())
                    .endReason(s.endReason() == null ? null : Schedule.EndReasonEnum.fromValue(s.endReason()));
        }
        if (ScheduleStatus.SUSPENDED.getValue().equals(s.status()) && s.statusReason() != null) {
            out.suspendedReason(ErrorCode.fromValue(s.statusReason()));
        }
        return out;
    }

    static void requireScheduleFeature(ResolvedScope scope) {
        if (!scope.role().features().contains(Feature.SCHEDULE)) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role cannot use this feature.",
                    "Scheduling is not enabled for your role.", Map.of("feature", Feature.SCHEDULE.getValue()));
        }
    }

    static ReportException notFound() {
        return new ReportException(ErrorCode.NOT_FOUND, "Not found.", "No schedule with this id.", Map.of());
    }

    static ReportSpec withoutPersonalData(ResolvedSpec resolved) {
        ReportSpec spec = resolved.toSpec();
        List<SheetSpec> kept = new ArrayList<>();
        for (SheetSpec sheet : spec.getSheets()) {
            Set<String> personal = resolved.sheet(sheet.getKey()).map(ResolvedSheet::columns).orElse(List.of()).stream()
                    .filter(SpecColumn::personal).map(SpecColumn::key).collect(Collectors.toSet());
            sheet.getColumns().removeAll(personal);
            if (sheet.getColumns().isEmpty()) {
                continue;
            }
            if (sheet.getSort() != null) {
                sheet.setSort(sheet.getSort().stream().filter(k -> !personal.contains(k.getKey())).toList());
            }
            if (personal.contains(sheet.getSplitBy())) {
                sheet.setSplitBy(null);
            }
            kept.add(sheet);
        }
        if (kept.isEmpty()) {
            throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "This report needs personal data.",
                    "Scheduled runs leave out personal data until the owner's roles can be read again.", Map.of());
        }
        spec.setSheets(kept);
        return spec;
    }

    private static OffsetDateTime utc(Instant at) {
        return at == null ? null : OffsetDateTime.ofInstant(at, ZoneOffset.UTC);
    }
}
