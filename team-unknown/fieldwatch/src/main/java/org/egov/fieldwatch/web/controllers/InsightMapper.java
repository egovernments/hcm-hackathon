package org.egov.fieldwatch.web.controllers;

import java.time.Instant;
import org.egov.fieldwatch.ai.Insights;
import org.egov.fieldwatch.api.MetricsService;
import org.egov.fieldwatch.web.models.Insight;
import org.egov.fieldwatch.web.models.InsightBulkResponse.Run;
import org.egov.fieldwatch.web.models.MetricsResponse.AreaRow;
import org.egov.fieldwatch.web.models.MetricsResponse.Metrics;
import org.egov.fieldwatch.web.models.MetricsResponse.RuleRow;
import org.egov.fieldwatch.web.models.MetricsResponse.Total;

/** The scoreboard and the insights with the names and times of the HCM services. */
final class InsightMapper {
    private InsightMapper() {}

    static Metrics metrics(MetricsService.Metrics m) {
        MetricsService.Total t = m.current();
        return Metrics.builder().asOf(ms(m.asOf())).current(Total.builder().flagsRaised(t.flagsRaised()).open(t.open()).confirmed(t.confirmed())
                        .closed(t.closed()).dismissed(t.dismissed()).escalated(t.escalated()).dismissalRate(t.dismissalRate())
                        .medianEventToFlagMin(t.medianEventToFlagMin()).medianFlagToReviewMin(t.medianFlagToReviewMin())
                        .medianFlagToCloseMin(t.medianFlagToCloseMin()).build())
                .byRule(m.byRule().stream().map(InsightMapper::row).toList()).byArea(m.byArea().stream().map(InsightMapper::row).toList()).build();
    }

    private static RuleRow row(MetricsService.RuleRow r) {
        return RuleRow.builder().ruleId(r.ruleId()).title(r.title()).severity(r.severity()).flags(r.flags()).open(r.open()).confirmed(r.confirmed())
                .closed(r.closed()).dismissed(r.dismissed()).dismissalRate(r.dismissalRate()).medianFlagToReviewMin(r.medianFlagToReviewMin())
                .medianFlagToCloseMin(r.medianFlagToCloseMin()).build();
    }

    private static AreaRow row(MetricsService.AreaRow a) {
        return AreaRow.builder().areaPath(a.areaPath()).open(a.open()).confirmed(a.confirmed()).closed(a.closed()).dismissed(a.dismissed())
                .escalated(a.escalated()).dismissalRate(a.dismissalRate()).coverageGaps(a.coverageGaps())
                .medianFlagToCloseMin(a.medianFlagToCloseMin()).build();
    }

    static Insight insight(Insights.Insight i) {
        return Insight.builder().id(i.id()).type(i.type()).priority(i.priority()).confidence(i.confidence()).title(i.title()).summary(i.summary())
                .likelyCause(i.likelyCause()).suggestedAction(i.suggestedAction()).coaching(i.coaching()).areaPath(i.areaPath()).flagIds(i.flagIds())
                .aboutUser(i.aboutUser()).source(i.source()).status(i.status()).reasonCode(i.reasonCode()).comments(i.note())
                .decidedBy(i.decidedBy()).decidedAt(ms(i.decidedAt())).createdAt(ms(i.createdAt())).build();
    }

    static Run run(Insights.Run r) {
        return Run.builder().status(r.status()).source(r.source()).problem(r.problem()).startedAt(ms(r.startedAt())).finishedAt(ms(r.finishedAt())).build();
    }

    private static Long ms(Instant t) {
        return t == null ? null : t.toEpochMilli();
    }
}
