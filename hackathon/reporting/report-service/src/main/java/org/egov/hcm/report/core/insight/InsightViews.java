package org.egov.hcm.report.core.insight;

import java.time.ZoneOffset;
import java.util.List;
import java.util.stream.IntStream;
import org.egov.hcm.report.model.ButtonAction;
import org.egov.hcm.report.model.ButtonActionCode;
import org.egov.hcm.report.model.InsightCard;
import org.egov.hcm.report.store.InsightRepository.Card;

public final class InsightViews {

    private InsightViews() {
    }

    public static List<InsightCard> cards(List<Card> cards, int offset) {
        return IntStream.range(0, cards.size()).mapToObj(i -> card(cards.get(i), offset + i + 1)).toList();
    }

    private static InsightCard card(Card c, int rank) {
        return new InsightCard(c.id(), c.rule(), rank, "HCM_INSIGHT_" + c.rule() + "_TITLE", c.text(),
                c.computedAt().atOffset(ZoneOffset.UTC), c.stale(), List.of(new ButtonAction(ButtonAction.KindEnum.BUTTON,
                        ButtonActionCode.GENERATE_REPORT, InsightService.ref(c.id())).labelCode("HCM_CHAT_ACTION_OPEN_GAP_REPORT")))
                .boundaryCode(c.boundaryCode()).values(c.figures()).acknowledged(c.acknowledged());
    }
}
