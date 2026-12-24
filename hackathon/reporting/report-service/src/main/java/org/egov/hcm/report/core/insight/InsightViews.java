package org.egov.hcm.report.core.insight;

import java.time.ZoneOffset;
import java.util.List;
import java.util.stream.IntStream;
import org.egov.hcm.report.model.ButtonAction;
import org.egov.hcm.report.model.ButtonActionCode;
import org.egov.hcm.report.model.InsightCard;
import org.egov.hcm.report.model.UsageInsight;
import org.egov.hcm.report.model.UsageInsight.RuleEnum;
import org.egov.hcm.report.model.UsageInsight.WindowEnum;
import org.egov.hcm.report.store.InsightRepository.Card;
import org.egov.hcm.report.store.RunRepository.Usage;

public final class InsightViews {

    private InsightViews() {
    }

    public static List<InsightCard> cards(List<Card> cards, int offset) {
        return IntStream.range(0, cards.size()).mapToObj(i -> card(cards.get(i), offset + i + 1)).toList();
    }

    static UsageInsight usage(RuleEnum rule, WindowEnum window, Usage u) {
        String when = switch (window) {
            case LAST_6_HOURS -> "in the last 6 hours";
            case LAST_24_HOURS -> "in the last 24 hours";
            case CAMPAIGN -> "in this campaign";
        };
        String text = rule == RuleEnum.SAME_ROLE ? "People with your role created this report %d times %s.".formatted(u.runs(), when)
                : "Most requested for your areas %s, created %d times.".formatted(when, u.runs());
        return new UsageInsight(rule, u.templateCode(), window, u.runs(), text);
    }

    private static InsightCard card(Card c, int rank) {
        return new InsightCard(c.id(), c.rule(), rank, "HCM_INSIGHT_" + c.rule() + "_TITLE", c.text(),
                c.computedAt().atOffset(ZoneOffset.UTC), c.stale(), List.of(new ButtonAction(ButtonAction.KindEnum.BUTTON,
                        ButtonActionCode.GENERATE_REPORT, InsightService.ref(c.id())).labelCode("HCM_CHAT_ACTION_OPEN_GAP_REPORT")))
                .boundaryCode(c.boundaryCode()).values(c.figures()).acknowledged(c.acknowledged());
    }
}
