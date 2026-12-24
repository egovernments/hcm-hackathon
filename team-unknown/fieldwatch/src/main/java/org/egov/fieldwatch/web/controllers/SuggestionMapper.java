package org.egov.fieldwatch.web.controllers;

import java.time.Instant;
import org.egov.fieldwatch.ai.RuleMemory;
import org.egov.fieldwatch.ai.RuleOptions;
import org.egov.fieldwatch.ai.RuleSuggestions;
import org.egov.fieldwatch.checks.Condition;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.web.models.Suggestion;
import org.egov.fieldwatch.web.models.SuggestionBulkResponse.Duplicate;
import org.egov.fieldwatch.web.models.SuggestionBulkResponse.Learned;
import org.egov.fieldwatch.web.models.SuggestionBulkResponse.Run;

/** Learned rules with the names and times of the HCM services. */
final class SuggestionMapper {
    private SuggestionMapper() {}

    static Suggestion suggestion(RuleSuggestions.Suggestion s, AreaNames names) {
        Condition c = s.condition() < s.rule().when().size() ? s.rule().when().get(s.condition()) : null;
        return Suggestion.builder().id(s.id()).ruleId(s.ruleId()).kind(s.kind()).title(s.rule().title()).severity(s.rule().severity())
                .innocentReason(s.rule().innocentReason()).condition(s.condition()).metric(c == null ? null : c.metric()).op(c == null ? null : c.op())
                .limitNow(s.limitNow()).limit(s.limitValue())
                .options(s.options().stream().map(o -> Suggestion.Option.builder().limit(o.limit()).wouldFlag(o.wouldFlag())
                        .falseAlarmsAvoided(o.falseAlarmsAvoided()).confirmedKept(o.confirmedKept()).allAreas(o.allAreas()).build()).toList())
                .evidence(evidence(s.evidence(), names)).inAreas(s.inAreas())
                .reason(s.reason()).source(s.source()).learnedFrom(s.learnedFrom()).campaignType(s.campaignType())
                .status(s.status()).comments(s.note()).decidedBy(s.decidedBy()).decidedAt(ms(s.decidedAt())).build();
    }

    private static Suggestion.Evidence evidence(RuleOptions.Evidence e, AreaNames names) {
        if (e == null) return null;
        return Suggestion.Evidence.builder().confirmed(e.confirmed()).dismissed(e.dismissed()).unclear(e.unclear()).supervisors(e.supervisors())
                .areas(e.areas().stream().map(a -> Suggestion.Area.builder().area(a.area()).name(names.of(a.area())).confirmed(a.confirmed())
                        .dismissed(a.dismissed()).unclear(a.unclear()).supervisors(a.supervisors()).enough(a.enough())
                        .options(a.options().stream().map(o -> Suggestion.AreaOption.builder().limit(o.limit()).falseAlarmsAvoided(o.falseAlarmsAvoided())
                                .confirmedKept(o.confirmedKept()).usable(o.usable()).build()).toList()).build()).toList()).build();
    }

    static Run run(RuleSuggestions.Run r) {
        return Run.builder().status(r.status()).startedAt(ms(r.startedAt())).finishedAt(ms(r.finishedAt())).days(r.days()).workerDays(r.workerDays())
                .suggested(r.suggested()).duplicates(r.duplicates().stream().map(d -> new Duplicate(d.rule(), d.coveredBy())).toList())
                .source(r.source()).brief(r.brief()).problem(r.problem()).build();
    }

    static Learned learned(RuleMemory.Learned m) {
        return Learned.builder().campaignNumber(m.learnedFrom()).ruleId(m.rule().id()).title(m.rule().title()).limit(m.limitValue()).accepted(m.accepted())
                .decidedAt(ms(m.decidedAt())).build();
    }

    private static Long ms(Instant t) {
        return t == null ? null : t.toEpochMilli();
    }
}
