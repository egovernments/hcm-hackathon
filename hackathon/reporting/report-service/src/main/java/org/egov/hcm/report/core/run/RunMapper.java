package org.egov.hcm.report.core.run;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.Run;
import org.egov.hcm.report.model.RunFile;
import org.egov.hcm.report.model.RunRowCounts;
import org.egov.hcm.report.model.RunStage;
import org.egov.hcm.report.model.RunStatus;
import org.egov.hcm.report.model.RunSummary;
import org.egov.hcm.report.store.RunRepository;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class RunMapper {

    private final JsonMapper json;

    public RunMapper(JsonMapper json) {
        this.json = json;
    }

    public Run run(RunRepository.Run r) {
        return run(r, null);
    }

    public Run run(RunRepository.Run r, String callerScopeKey) {
        boolean sameScope = callerScopeKey != null && callerScopeKey.equals(r.scopeKey());
        return new Run(r.id(), r.tenantId(), r.contextId(), json.treeToValue(r.spec(), ReportSpec.class), r.owner(),
                Run.TriggerEnum.fromValue(r.trigger()), ReportFormat.fromValue(r.format()), RunStatus.fromValue(r.status()),
                time(r.createdAt()))
                .templateCode(r.templateCode()).templateVersion(r.templateVersion()).scopeKey(r.scopeKey())
                ._private(r.isPrivate()).scheduleId(r.scheduleId()).locale(r.locale()).timezone(r.timezone())
                .stage(r.stage() == null ? null : RunStage.fromValue(r.stage())).workflowRunId(r.workflowRunId())
                .acknowledgedLarge(r.acknowledgedLarge()).cancelRequested(r.cancelRequested())
                .rowCounts(new RunRowCounts().estimated(count(r.estimatedRows())).written(count(r.writtenRows())))
                .files(r.files().isEmpty() ? null : r.files().stream().map(RunMapper::file).toList())
                .summary(!sameScope || r.summary() == null ? null : json.treeToValue(r.summary(), RunSummary.class))
                .failureCode(r.failureCode() == null ? null : ErrorCode.fromValue(r.failureCode()))
                .failureReason(r.failureReason()).retryable(r.retryable())
                .startedAt(time(r.startedAt())).completedAt(time(r.finishedAt()));
    }

    private static RunFile file(RunRepository.StoredFile f) {
        return new RunFile(f.part(), f.fileName(), f.contentType()).rows(count(f.rows())).sheets(f.sheets())
                .sizeMb(f.sizeMb() == null ? null : BigDecimal.valueOf(f.sizeMb()));
    }

    private static Integer count(Long rows) {
        return rows == null ? null : PreviewService.count(rows);
    }

    private static OffsetDateTime time(Instant at) {
        return at == null ? null : at.atOffset(ZoneOffset.UTC);
    }
}
