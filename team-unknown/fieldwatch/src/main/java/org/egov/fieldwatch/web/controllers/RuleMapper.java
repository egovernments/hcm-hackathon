package org.egov.fieldwatch.web.controllers;

import java.time.Instant;
import java.util.List;
import org.egov.common.contract.models.AuditDetails;
import org.egov.fieldwatch.api.RuleService;
import org.egov.fieldwatch.checks.Condition;
import org.egov.fieldwatch.checks.RuleVersion;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.web.models.Rule;
import org.egov.fieldwatch.web.models.RulePreviewResponse.Preview;
import org.egov.fieldwatch.web.models.SignalResponse.Metric;
import org.egov.fieldwatch.web.models.SignalResponse.Param;
import org.egov.fieldwatch.web.models.SignalResponse.Signal;
import org.egov.fieldwatch.web.models.SignalResponse.Type;

/** From our own rule classes to the ones of the HCM style, and back. */
final class RuleMapper {
    private RuleMapper() {}

    static Rule rule(RuleVersion v, String tenant) {
        org.egov.fieldwatch.checks.Rule r = v.rule();
        return Rule.builder().id(r.id()).version(r.version()).tenantId(tenant).status(v.status()).signal(r.signal()).params(r.params()).when(r.when())
                .skipWhen(r.skipWhen()).areaLimits(r.areaLimits().isEmpty() ? null : r.areaLimits())
                .severity(r.severity()).title(r.title()).explanation(r.explanation()).innocentReason(r.innocentReason())
                .proposedBy(v.proposedBy()).reason(v.reason()).basedOnVersion(v.basedOn()).decisionComments(v.decisionNote())
                .auditDetails(AuditDetails.builder().createdBy(v.createdBy()).createdTime(ms(v.createdAt()))
                        .lastModifiedBy(v.decidedBy() == null ? v.createdBy() : v.decidedBy())
                        .lastModifiedTime(ms(v.decidedAt() == null ? v.createdAt() : v.decidedAt())).build()).build();
    }

    /** Only the content. Version, status and who suggested it come from the engine. */
    static org.egov.fieldwatch.checks.Rule content(Rule r) {
        return org.egov.fieldwatch.checks.Rule.builder().id(r.getId()).signal(r.getSignal()).params(r.getParams()).when(r.getWhen())
                .skipWhen(r.getSkipWhen()).areaLimits(r.getAreaLimits()).severity(r.getSeverity()).title(r.getTitle()).explanation(r.getExplanation())
                .innocentReason(r.getInnocentReason()).enabled(true).build();
    }

    static Preview preview(RuleService.Preview p) {
        return Preview.builder().flagsNow(p.flagsNow()).flagsWithThisRule(p.flagsWithThisRule()).noLongerFlagged(p.noLongerFlagged())
                .newlyFlagged(p.newlyFlagged()).confirmedThatWouldBeLost(p.confirmedThatWouldBeLost()).dismissedThatWouldGo(p.dismissedThatWouldGo()).build();
    }

    static Signal signal(SignalInfo s) {
        return Signal.builder().code(s.code()).description(s.description()).subject(s.subject())
                .params(s.params().stream().map(RuleMapper::param).toList())
                .metrics(s.metrics().stream().map(m -> Metric.builder().name(m.name()).unit(m.unit()).ops(List.of(Condition.Op.values()))
                        .min(m.min()).max(m.max()).build()).toList()).build();
    }

    private static Param param(SignalInfo.Param p) {
        return Param.builder().name(p.name()).description(p.description()).type(p.isFlag() ? Type.BOOLEAN : Type.INTEGER)
                .min(p.isFlag() ? null : (Integer) p.min()).max(p.isFlag() ? null : (Integer) p.max()).defaultValue(p.defaultValue()).build();
    }

    private static long ms(Instant at) {
        return at.toEpochMilli();
    }
}
