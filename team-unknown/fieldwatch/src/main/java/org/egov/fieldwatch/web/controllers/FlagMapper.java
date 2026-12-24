package org.egov.fieldwatch.web.controllers;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.util.List;
import org.egov.common.contract.models.AuditDetails;
import org.egov.fieldwatch.api.Dto;
import org.egov.fieldwatch.api.FlagChanges;
import org.egov.fieldwatch.web.models.ActivityResponse;
import org.egov.fieldwatch.web.models.ActivityResponse.Activity;
import org.egov.fieldwatch.web.models.Flag;
import org.egov.fieldwatch.web.models.FlagChange;
import org.egov.fieldwatch.web.models.Penalty;
import org.egov.fieldwatch.web.models.SummaryResponse.Area;
import org.egov.fieldwatch.web.models.SummaryResponse.Summary;

/** Turns what FlagService returns into the names and times of the HCM services. */
final class FlagMapper {
    private FlagMapper() {}

    static Flag row(Dto.FlagItem f) {
        return Flag.builder().id(f.id()).tenantId(f.tenant()).rowVersion(f.rowVersion()).campaignNumber(f.campaign()).ruleId(f.ruleId()).title(f.title())
                .severity(f.severity()).status(f.status()).level(f.level()).workerRef(f.workerRef()).workerName(f.workerName())
                .areaPath(f.areaPath()).areaName(f.areaName())
                .eventAt(ms(f.eventAt())).ackDueAt(ms(f.ackDueAt())).priority(f.priority()).because(f.because())
                .analysisId(f.analysisId()).build();
    }

    static Flag full(Dto.Flag f) {
        List<Flag.TrailEntry> trail = f.trail().stream().map(t -> Flag.TrailEntry.builder().at(ms(t.at())).actor(t.actor()).action(t.action())
                .fromStatus(t.fromStatus()).toStatus(t.toStatus()).reasonCode(t.reasonCode()).comments(t.note()).caseId(t.caseId()).build()).toList();
        // A penalty has no status, because it does not change the flag.
        String changedBy = f.trail().stream().filter(t -> t.toStatus() != null).reduce((first, next) -> next).map(Dto.TrailItem::actor).orElse("engine");
        return Flag.builder().id(f.id()).tenantId(f.tenant()).rowVersion(f.rowVersion()).campaignNumber(f.campaign()).ruleId(f.rule().id())
                .title(f.title()).severity(f.severity()).status(f.status()).level(f.level()).workerRef(f.workerRef()).workerName(f.workerName())
                .areaPath(f.areaPath()).areaName(f.areaName())
                .eventAt(ms(f.eventAt())).ackDueAt(ms(f.ackDueAt())).day(f.day()).ruleVersion(f.rule().version())
                .explanation(f.explanation()).innocentReason(f.innocentReason()).measured(f.measured()).threshold(f.threshold())
                .evidence(f.evidence()).context((ObjectNode) f.context()).detectedAt(ms(f.detectedAt())).closeDueAt(ms(f.closeDueAt()))
                .analysisId(f.analysisId()).allowedActions(f.allowedActions()).trail(trail).penalty(f.penalty() == null ? null : penalty(f.penalty(), f.tenant()))
                .auditDetails(AuditDetails.builder().createdBy("engine").createdTime(ms(f.createdAt()))
                        .lastModifiedBy(changedBy).lastModifiedTime(ms(f.changedAt())).build()).build();
    }

    /** We have no names of supervisors, so their id is shown. */
    static Penalty penalty(Dto.Penalty p, String tenant) {
        return Penalty.builder().flagId(p.flagId()).tenantId(tenant).supervisorId(p.supervisor()).supervisorName(p.supervisor())
                .givenBy(p.givenBy()).givenByName(p.givenBy()).givenAt(ms(p.givenAt())).comments(p.comments()).build();
    }

    static Summary summary(Dto.Summary s) {
        return Summary.builder().open(s.open()).high(s.high()).escalated(s.escalated())
                .areas(s.areas().stream().map(a -> Area.builder().areaPath(a.areaPath()).areaName(a.areaName()).open(a.open()).high(a.high()).build()).toList()).build();
    }

    static Activity activity(Dto.Activity a) {
        return Activity.builder().workerRef(a.workerRef()).areaPath(a.areaPath()).day(a.date()).hours(a.hours()).usualHours(a.usualHours())
                .lastSyncAt(ms(a.lastSyncAt())).otherFlagIds(a.otherFlags()).otherFlags(a.workerFlags().stream().map(f -> ActivityResponse.OtherFlag.builder()
                        .id(f.id()).title(f.title()).status(f.status()).reasonCode(f.reasonCode()).eventAt(ms(f.eventAt())).build()).toList()).build();
    }

    static FlagChange change(FlagChanges.Message m) {
        return FlagChange.builder().id(m.id()).change(m.change()).status(m.status()).rowVersion(m.rowVersion()).build();
    }

    private static Long ms(Instant t) {
        return t == null ? null : t.toEpochMilli();
    }
}
