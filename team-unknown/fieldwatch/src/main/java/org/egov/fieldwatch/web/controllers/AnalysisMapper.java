package org.egov.fieldwatch.web.controllers;

import java.time.Instant;
import java.util.List;
import org.egov.common.contract.models.AuditDetails;
import org.egov.fieldwatch.api.AnalysisService;
import org.egov.fieldwatch.store.AnalysisStore;
import org.egov.fieldwatch.store.AnalysisStore.RuleStatus;
import org.egov.fieldwatch.web.models.Analysis;
import org.egov.fieldwatch.web.models.AnalysisBulkResponse.Current;
import org.egov.fieldwatch.web.models.AnalysisBulkResponse.Mode;

/** Our analysis in the shape of the API. */
final class AnalysisMapper {
    private AnalysisMapper() {}

    /** @param withCounts whether the user may see numbers of the whole campaign */
    static Analysis analysis(AnalysisStore.Analysis a, String tenant, String campaign, boolean withCounts) {
        List<AnalysisStore.RuleResult> rules = a.byRule();
        boolean ended = a.finishedAt() != null;
        Analysis.Found found = !withCounts || a.newRecords() == null ? null : Analysis.Found.builder().newRecords(a.newRecords()).workers(a.workers())
                .flagsRaised(rules.stream().mapToInt(AnalysisStore.RuleResult::flagsRaised).sum())
                .flagsUpdated(rules.stream().mapToInt(AnalysisStore.RuleResult::flagsUpdated).sum()).build();
        return Analysis.builder().id(a.id()).tenantId(tenant).campaignNumber(campaign).scope(a.scope()).status(a.status()).fromDay(a.fromDay())
                .dataFrom(ms(a.dataFrom())).dataUntil(ms(a.dataUntil())).startedAt(ms(a.startedAt())).finishedAt(ms(a.finishedAt()))
                .progress(Analysis.Progress.builder().rulesDone((int) rules.stream().filter(r -> r.status() != RuleStatus.PENDING).count())
                        .rulesTotal(rules.size()).daysDone(a.daysDone()).daysTotal(a.daysTotal()).build())
                .found(found).byRule(withCounts ? rules.stream().map(r -> Analysis.RuleResult.builder().ruleId(r.ruleId()).title(r.title()).status(r.status())
                        .flagsRaised(r.flagsRaised()).flagsUpdated(r.flagsUpdated()).build()).toList() : null)
                .problem(a.problem() == null ? null : Analysis.Problem.builder().code(a.problem().code()).message(a.problem().message()).build())
                .auditDetails(AuditDetails.builder().createdBy(a.createdBy()).createdTime(ms(a.createdAt()))
                        .lastModifiedBy(ended || a.startedAt() != null ? "engine" : a.createdBy()).lastModifiedTime(ms(a.changedAt())).build()).build();
    }

    static Current current(AnalysisService.Current c) {
        return Current.builder().mode(c.onDemand() ? Mode.ON_DEMAND : Mode.AUTOMATIC).mayStart(c.mayStart()).runningId(c.runningId())
                .analysedUntil(ms(c.analysedUntil())).build();
    }

    private static Long ms(Instant t) {
        return t == null ? null : t.toEpochMilli();
    }
}
