package org.egov.fieldwatch.ai;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/** How supervisors of this state decided about similar flags. It counts in our own database, with or without an AI. */
@Component
public class CaseHistory {
    public enum Past { OFTEN_CONFIRMED, OFTEN_DISMISSED, UNCLEAR }

    /** Looks up one flag after another in the decisions as they were when it was made. */
    public static final class Lookup {
        private final List<MaskedFlags.Decided> decided;
        private final Map<List<Object>, Past> known = new HashMap<>();

        private Lookup(List<MaskedFlags.Decided> decided) {
            this.decided = decided;
        }

        public Past of(String rule, BigDecimal measured) {
            return known.computeIfAbsent(List.of(rule, measured), k -> switch (MaskedFlags.history(rule, measured, decided)) {
                case OFTEN_CONFIRMED -> Past.OFTEN_CONFIRMED;
                case OFTEN_DISMISSED -> Past.OFTEN_DISMISSED;
                default -> Past.UNCLEAR;
            });
        }
    }

    private final FlagOrder order;

    CaseHistory(FlagOrder order) {
        this.order = order;
    }

    public Lookup now() {
        return new Lookup(order.decided());
    }
}
